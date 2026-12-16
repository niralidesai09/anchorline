import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { env, KARTHIK_EMAIL } from "./env";
import { currentConfig, kvGet, kvSet, sql } from "./db";
import { normalizeConfig, PilotConfigSchema, rulesList, type PilotConfig } from "./config";
import { verifySender } from "./authCheck";
import { parseRuleChange } from "./llm";
import { sendEmail } from "./email";

/** Plain-English list of the rules, used to answer Karthik's questions by email. Same list as every dashboard view. */
export function rulesInForce(c: PilotConfig): string {
  return rulesList(c).map((r) => `- ${r.rule}${r.detail ? `. ${r.detail}` : ""}`).join("\n");
}

/** True for a mail-server bounce that names the given address (Gmail's "Delivery Status Notification", Outlook's "Undeliverable", ...). */
export function isBounceFor(from: string, subject: string, body: string, address: string): boolean {
  const daemon = /^(mailer-daemon|postmaster)@/i.test(from.trim());
  const bouncy = /delivery status notification|undeliverable|undelivered|delivery has failed|delivery failure|message blocked|wasn't delivered|was not delivered|returned mail/i.test(subject);
  return (daemon || bouncy) && body.toLowerCase().includes(address.toLowerCase());
}

/** Apply validated key changes to a config. Unknown keys or bad values are reported, not applied. */
export function applyChanges(base: PilotConfig, changes: { key: string; value_json: string }[]) {
  const next: Record<string, unknown> = { ...base };
  const applied: string[] = [];
  const rejected: string[] = [];
  const keys = Object.keys(PilotConfigSchema.shape);
  for (const c of changes) {
    if (!keys.includes(c.key)) {
      rejected.push(`${c.key} is not a setting`);
      continue;
    }
    let v: unknown;
    try {
      v = JSON.parse(c.value_json);
    } catch {
      rejected.push(`${c.key}: value "${c.value_json}" is not readable`);
      continue;
    }
    const field = PilotConfigSchema.shape[c.key as keyof typeof PilotConfigSchema.shape];
    const ok = field.safeParse(v);
    if (!ok.success) {
      rejected.push(`${c.key}=${c.value_json} is outside the allowed range`);
      continue;
    }
    next[c.key] = ok.data;
    applied.push(`${c.key}: ${JSON.stringify((base as Record<string, unknown>)[c.key])} → ${JSON.stringify(ok.data)}`);
  }
  return { config: normalizeConfig(next), applied, rejected };
}

async function saveConfig(cfg: PilotConfig, by: string, summary: string, msgId: string | null) {
  const [r] = await sql()`insert into config_versions (config, changed_by, change_summary, source_message_id)
    values (${sql().json(cfg as never)}, ${by}, ${summary}, ${msgId}) returning version`;
  return r.version as number;
}

export async function processInbox(log: string[]) {
  const client = new ImapFlow({
    host: "imap.gmail.com", port: 993, secure: true,
    auth: { user: env.gmailUser(), pass: env.gmailAppPassword() }, logger: false,
  });
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    // Positions in a mailbox only mean something for that mailbox: keep them per address, so moving the
    // system to a new inbox starts cleanly instead of skipping its first messages.
    const box = createHash("sha256").update(env.gmailUser().toLowerCase()).digest("hex").slice(0, 12);
    const UID_KEY = `imap_last_uid:${box}`;
    const START_KEY = `inbox_started_at:${box}`;
    let lastUid = await kvGet<number>(UID_KEY);
    let startedAt = await kvGet<number>(START_KEY);
    if (lastUid === null && !(await kvGet<string>("imap_mailbox"))) {
      // First run after this change: the old unscoped keys belong to the mailbox in use today.
      lastUid = (await kvGet<number>("imap_last_uid")) || 0;
      startedAt = startedAt ?? (await kvGet<number>("inbox_started_at"));
      await kvSet("imap_mailbox", box);
    }
    lastUid = lastUid || 0;
    // Never act on mail from before the inbox guard first ran (e.g. after a database reset), nor on anything older than 2 days.
    if (!startedAt) startedAt = Date.now();
    await kvSet(START_KEY, startedAt);
    const notBefore = Math.max(startedAt, Date.now() - 2 * 86400_000);
    const since = new Date(Date.now() - 4 * 86400_000);
    const uids = ((await client.search({ since }, { uid: true })) || []).filter((u: number) => u > lastUid).sort((a: number, b: number) => a - b);
    for (const uid of uids.slice(0, 20)) {
      const msg = await client.fetchOne(String(uid), { source: true, uid: true }, { uid: true });
      if (!msg || !msg.source) continue;
      const raw = msg.source.toString("utf8");
      const headerBlock = raw.split(/\r?\n\r?\n/)[0];
      const parsed = await simpleParser(msg.source);
      const messageId = parsed.messageId || `uid-${uid}`;
      const seen = await sql()`select 1 from emails where message_id = ${messageId}`;
      if (seen.length) {
        await kvSet(UID_KEY, uid);
        continue;
      }
      const fromHeader = parsed.headers.get("from") ? String((parsed.from?.value?.[0]?.address) || "") : "";
      const fromRaw = (headerBlock.match(/^from:(.*(?:\r?\n[ \t].*)*)/im) || [])[1] || fromHeader;
      const subject = parsed.subject || "(no subject)";
      // Drop quoted reply history (the "On <date>, <name> wrote:" line often wraps onto two lines) and ">" quotes.
      const body = (parsed.text || "").split(/\r?\nOn [\s\S]{0,300}?wrote:\s*\r?\n/)[0].split(/\r?\n/).filter((l) => !l.startsWith(">")).join("\n").trim();
      const verdict = verifySender(headerBlock, fromRaw, KARTHIK_EMAIL);
      const base = { message_id: messageId, from: fromHeader, subject, received_at: parsed.date || new Date(), excerpt: body.slice(0, 1500) };
      type Extra = { understood?: string; before?: number; after?: number; diff?: string[] };
      const record = async (classification: string, action: string, x: Extra = {}) =>
        sql()`insert into emails (message_id, from_addr, subject, received_at, authenticated, auth_detail, classification, action_taken, body_excerpt, understood, rules_before, rules_after, diff)
          values (${base.message_id}, ${base.from}, ${base.subject}, ${base.received_at}, ${verdict.authenticated}, ${verdict.detail}, ${classification}, ${action}, ${base.excerpt},
            ${x.understood ?? null}, ${x.before ?? null}, ${x.after ?? null}, ${x.diff ? sql().json(x.diff as never) : null})
          on conflict (message_id) do nothing`;

      if ((parsed.date?.getTime() ?? 0) < notBefore) {
        await record("stale", "Not acted on: sent before the inbox guard started (or more than 2 days ago)");
        log.push(`email skipped as stale: "${subject.slice(0, 60)}"`);
        await kvSet(UID_KEY, uid);
        continue;
      }

      if (!verdict.authenticated) {
        // A bounce notice about Karthik's address means a report or reply did not arrive. It is information
        // only: it can mark the latest report as returned (and raise an alert), never change a rule.
        if (isBounceFor(fromHeader, subject, parsed.text || "", KARTHIK_EMAIL)) {
          await sql()`update reports set last_error = ${`Returned: a bounce notice arrived ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC ("${subject.slice(0, 100)}")`}
            where report_date = (select report_date from reports where sent_at is not null order by sent_at desc limit 1)`;
          log.push(`BOUNCE: mail to Karthik was returned ("${subject.slice(0, 80)}")`);
        }
        // Information only. Never instructions, never a reply that could leak anything.
        await record("ignored_untrusted", `Not acted on: ${verdict.detail}`);
        log.push(`email ignored (not authenticated Karthik): "${subject.slice(0, 60)}" — ${verdict.detail}`);
        await kvSet(UID_KEY, uid);
        continue;
      }

      const { version, config } = await currentConfig();
      const replySubject = subject.toLowerCase().startsWith("re:") ? subject : `Re: ${subject}`;
      // A reply must never be lost silently: if sending fails it is logged (and the run alerts).
      const reply = async (text: string) => {
        let sent = false;
        try {
          await sendEmail({ to: KARTHIK_EMAIL, subject: replySubject, inReplyTo: messageId, text });
          sent = true;
        } catch (e) {
          log.push(`reply not sent to Karthik for "${subject.slice(0, 60)}": ${String((e as Error)?.message || e).slice(0, 120)}`);
        }
        await sql()`update emails set reply_text = ${text}, reply_sent = ${sent} where message_id = ${messageId}`.catch(() => {});
      };
      // Is this a reply to the question we asked when we paused? Then give the model the original email too.
      const pausedFor = await kvGet<{ messageId: string; subject?: string; body?: string }>("paused_for_clarification");
      const thread = [parsed.inReplyTo, ...(Array.isArray(parsed.references) ? parsed.references : [parsed.references])].filter(Boolean).join(" ");
      const answersPause = !!pausedFor && (thread.includes(pausedFor.messageId) || (!!pausedFor.subject && subject.replace(/^(re:\s*)+/i, "") === pausedFor.subject.replace(/^(re:\s*)+/i, "")));
      const parseBody = answersPause && pausedFor?.body ? `${body}\n\n(This answers my question about your earlier email: "${pausedFor.body.slice(0, 1500)}")` : body;
      let proposal: Awaited<ReturnType<typeof parseRuleChange>> = null;
      let parseError = "";
      try {
        proposal = await parseRuleChange(subject, parseBody, JSON.stringify(config, null, 2));
      } catch (e) {
        parseError = String((e as Error)?.message || e).slice(0, 200);
      }
      if (!proposal) {
        // The AI could not read it (blocked, cut off, invalid or budget reached). Treat it like an unclear
        // instruction: change no rule, pause NEW buys to be safe, keep managing exits, and ask.
        const paused = applyChanges(config, [{ key: "trading_paused", value_json: "true" }]).config;
        const v = await saveConfig(paused, "system", `Paused new buys: could not read an email from Karthik ("${subject}")`, messageId);
        await kvSet("paused_for_clarification", { messageId, version: v, subject, body: body.slice(0, 1500) });
        await record("unreadable", `Could not be read reliably${parseError ? ` (${parseError})` : ""}; paused new buys (v${v}) and asked to resend`,
          { understood: "Could not be read reliably", before: version, after: v, diff: ["New buys: allowed → paused until Karthik resends"] });
        await reply(`I received your message but could not read it reliably, so I have not changed any rule. To be safe I have paused NEW buys (rules version ${v}); open positions are still managed as normal.\n\nPlease reply with the rule and the new value, for example: "Set the stop-loss to 2%", or "Resume buying".\n\n— Anchorline pilot system`);
        log.push(`email from Karthik could not be parsed${parseError ? ` (${parseError})` : ""}: paused new buys, asked to resend`);
      } else if (!proposal.is_rule_change && proposal.out_of_bounds_requests.length) {
        await record("rejected", `Nothing applied: ${proposal.out_of_bounds_requests.join("; ")}`, { understood: `Asked for: ${proposal.out_of_bounds_requests.join("; ")}`, before: version, after: version });
        await reply(`I cannot do this:\n- ${proposal.out_of_bounds_requests.join("\n- ")}\n\nThe system never shares keys or passwords by email, never switches to live money, and every order still goes through the same risk checks. The rules are unchanged (version ${version}).\n\n— Anchorline pilot system`);
        log.push(`email from Karthik refused: ${proposal.out_of_bounds_requests.join("; ")}`);
      } else if (!proposal.is_rule_change) {
        await record("no_change", "Read; no rule change found", { understood: proposal.plain_summary || "A question or note, not a rule change", before: version, after: version });
        // A question ("what is the stop-loss now?") is not a change: answer it with the rules in force.
        await reply(`Received, thank you. Nothing in this message changes the rules, so they stay as they are (version ${version}).\n\nThe rules in force right now:\n${rulesInForce(config)}\n\nTo change one, reply with the rule and the new value, for example "Set the stop-loss to 2%".${env.publicUrl() ? `\n\nEvery trade and its reason: ${env.publicUrl()}/karthik` : ""}\n\n— Anchorline pilot system`);
        log.push(`email from Karthik: no rule change`);
      } else if (proposal.ambiguous) {
        const paused = applyChanges(config, [{ key: "trading_paused", value_json: "true" }]).config;
        const v = await saveConfig(paused, "system", `Paused new buys: unclear instruction from Karthik ("${subject}")`, messageId);
        await kvSet("paused_for_clarification", { messageId, version: v, subject, body: body.slice(0, 1500) });
        await record("ambiguous", `Paused new buys (v${v}) and asked for clarification`,
          { understood: `Unclear. Asked: ${proposal.clarifying_question}`, before: version, after: v, diff: ["New buys: allowed → paused until Karthik answers"] });
        await reply(`I want to follow your instruction exactly, but I am not sure what you mean:\n\n${proposal.clarifying_question}\n\nUntil you reply, I have paused NEW buys (rules version ${v}). Open positions are still managed as normal: stop-losses, targets and the 3-day exit all still apply.\n\n— Anchorline pilot system`);
        log.push(`email from Karthik ambiguous: paused new buys, asked "${proposal.clarifying_question}"`);
      } else {
        const res = applyChanges(config, proposal.changes);
        let cfg = res.config;
        const notes = [...res.applied];
        if (proposal.new_custom_instructions.length) {
          cfg = normalizeConfig({ ...cfg, custom_instructions: [...cfg.custom_instructions, ...proposal.new_custom_instructions] });
          notes.push(...proposal.new_custom_instructions.map((s) => `new standing instruction: "${s}"`));
        }
        // Only a reply to our question lifts the pause it caused; an unrelated change ("ban TSLA") does not.
        if (answersPause && !proposal.changes.some((c) => c.key === "trading_paused")) {
          cfg = normalizeConfig({ ...cfg, trading_paused: false });
          notes.push("new buys resumed (your reply cleared up the earlier question)");
          await kvSet("paused_for_clarification", null);
        }
        const sameAsBefore = JSON.stringify(cfg) === JSON.stringify(config);
        if (sameAsBefore && !res.rejected.length && !proposal.out_of_bounds_requests.length) {
          // Asked for what is already in force ("resume" when not paused, "10%" when it is 10%): no new version.
          await record("no_change", "Requested values were already in force", { understood: proposal.plain_summary, before: version, after: version });
          await reply(`Received, thank you. What you asked for is already in force, so nothing changed (rules version ${version}).\n\nThe rules in force right now:\n${rulesInForce(config)}\n\n— Anchorline pilot system`);
          log.push(`email from Karthik: already in force, no new version`);
        } else if ((!notes.length || sameAsBefore) && (res.rejected.length || proposal.out_of_bounds_requests.length)) {
          await record("rejected", `Nothing applied: ${[...res.rejected, ...proposal.out_of_bounds_requests].join("; ")}`, { understood: proposal.plain_summary, before: version, after: version });
          await reply(`I could not apply this change:\n- ${[...res.rejected, ...proposal.out_of_bounds_requests].join("\n- ")}\n\nThe rules are unchanged (version ${version}). Paper trading only, no margin, no shorting and no options or crypto are fixed for this pilot.\n\n— Anchorline pilot system`);
        } else {
          const v = await saveConfig(cfg, KARTHIK_EMAIL, proposal.plain_summary, messageId);
          await record("rule_change", `Applied as rules version ${v}: ${notes.join("; ")}`, { understood: proposal.plain_summary, before: version, after: v, diff: notes });
          const refused = [...res.rejected, ...proposal.out_of_bounds_requests];
          await reply(
            `Done. From now on the pilot follows rules version ${v}.\n\nWhat changed:\n- ${notes.join("\n- ")}\n\nIn short: ${proposal.plain_summary}` +
              (refused.length ? `\n\nNot applied (outside what this pilot allows):\n- ${refused.join("\n- ")}` : "") +
              `\n\nOpen positions keep being managed under the new rules from the next check (within a minute).\n\n— Anchorline pilot system`,
          );
          log.push(`RULE CHANGE v${v}: ${notes.join("; ")}`);
        }
      }
      await kvSet(UID_KEY, uid);
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}
