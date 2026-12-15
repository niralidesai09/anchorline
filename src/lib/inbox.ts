import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { env, KARTHIK_EMAIL } from "./env";
import { currentConfig, kvGet, kvSet, sql } from "./db";
import { normalizeConfig, PilotConfigSchema, type PilotConfig } from "./config";
import { verifySender } from "./authCheck";
import { parseRuleChange } from "./llm";
import { sendEmail } from "./email";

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
    const lastUid = (await kvGet<number>("imap_last_uid")) || 0;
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
        await kvSet("imap_last_uid", uid);
        continue;
      }
      const fromHeader = parsed.headers.get("from") ? String((parsed.from?.value?.[0]?.address) || "") : "";
      const fromRaw = (headerBlock.match(/^from:(.*(?:\r?\n[ \t].*)*)/im) || [])[1] || fromHeader;
      const subject = parsed.subject || "(no subject)";
      const body = (parsed.text || "").split(/\r?\nOn .+wrote:\r?\n/)[0].trim(); // drop quoted reply history
      const verdict = verifySender(headerBlock, fromRaw, KARTHIK_EMAIL);
      const base = { message_id: messageId, from: fromHeader, subject, received_at: parsed.date || new Date(), excerpt: body.slice(0, 1500) };
      const record = async (classification: string, action: string) =>
        sql()`insert into emails (message_id, from_addr, subject, received_at, authenticated, auth_detail, classification, action_taken, body_excerpt)
          values (${base.message_id}, ${base.from}, ${base.subject}, ${base.received_at}, ${verdict.authenticated}, ${verdict.detail}, ${classification}, ${action}, ${base.excerpt})
          on conflict (message_id) do nothing`;

      if (!verdict.authenticated) {
        // Information only. Never instructions, never a reply that could leak anything.
        await record("ignored_untrusted", `Not acted on: ${verdict.detail}`);
        log.push(`email ignored (not authenticated Karthik): "${subject.slice(0, 60)}" — ${verdict.detail}`);
        await kvSet("imap_last_uid", uid);
        continue;
      }

      const { version, config } = await currentConfig();
      const proposal = await parseRuleChange(subject, body, JSON.stringify(config, null, 2));
      const replySubject = subject.toLowerCase().startsWith("re:") ? subject : `Re: ${subject}`;
      if (!proposal || !proposal.is_rule_change) {
        await record("no_change", "Read; no rule change found");
        await sendEmail({ to: KARTHIK_EMAIL, subject: replySubject, inReplyTo: messageId, text: `Received, thank you. I did not find a change to the pilot's rules in this message, so the rules stay as they are (version ${version}).\n\nIf you meant to change a rule, please say which rule and the new value.\n\n— Anchorline pilot system` });
        log.push(`email from Karthik: no rule change`);
      } else if (proposal.ambiguous) {
        const paused = applyChanges(config, [{ key: "trading_paused", value_json: "true" }]).config;
        const v = await saveConfig(paused, "system", `Paused new buys: unclear instruction from Karthik ("${subject}")`, messageId);
        await kvSet("paused_for_clarification", { messageId, version: v });
        await record("ambiguous", `Paused new buys (v${v}) and asked for clarification`);
        await sendEmail({ to: KARTHIK_EMAIL, subject: replySubject, inReplyTo: messageId, text: `I want to follow your instruction exactly, but I am not sure what you mean:\n\n${proposal.clarifying_question}\n\nUntil you reply, I have paused NEW buys (rules version ${v}). Open positions are still managed as normal: stop-losses, targets and the 3-day exit all still apply.\n\n— Anchorline pilot system` });
        log.push(`email from Karthik ambiguous: paused new buys, asked "${proposal.clarifying_question}"`);
      } else {
        const res = applyChanges(config, proposal.changes);
        let cfg = res.config;
        const notes = [...res.applied];
        if (proposal.new_custom_instructions.length) {
          cfg = normalizeConfig({ ...cfg, custom_instructions: [...cfg.custom_instructions, ...proposal.new_custom_instructions] });
          notes.push(...proposal.new_custom_instructions.map((s) => `new standing instruction: "${s}"`));
        }
        const pausedFor = await kvGet<{ messageId: string }>("paused_for_clarification");
        if (pausedFor && !proposal.changes.some((c) => c.key === "trading_paused")) {
          cfg = normalizeConfig({ ...cfg, trading_paused: false });
          notes.push("new buys resumed (your reply cleared up the earlier question)");
          await kvSet("paused_for_clarification", null);
        }
        if (!notes.length && (res.rejected.length || proposal.out_of_bounds_requests.length)) {
          await record("rejected", `Nothing applied: ${[...res.rejected, ...proposal.out_of_bounds_requests].join("; ")}`);
          await sendEmail({ to: KARTHIK_EMAIL, subject: replySubject, inReplyTo: messageId, text: `I could not apply this change:\n- ${[...res.rejected, ...proposal.out_of_bounds_requests].join("\n- ")}\n\nThe rules are unchanged (version ${version}). Paper trading only, no margin, no shorting and no options or crypto are fixed for this pilot.\n\n— Anchorline pilot system` });
        } else {
          const v = await saveConfig(cfg, KARTHIK_EMAIL, proposal.plain_summary, messageId);
          await record("rule_change", `Applied as rules version ${v}: ${notes.join("; ")}`);
          const refused = [...res.rejected, ...proposal.out_of_bounds_requests];
          await sendEmail({
            to: KARTHIK_EMAIL, subject: replySubject, inReplyTo: messageId,
            text: `Done. From now on the pilot follows rules version ${v}.\n\nWhat changed:\n- ${notes.join("\n- ")}\n\nIn short: ${proposal.plain_summary}` +
              (refused.length ? `\n\nNot applied (outside what this pilot allows):\n- ${refused.join("\n- ")}` : "") +
              `\n\nOpen positions keep being managed under the new rules from the next check (within a minute).\n\n— Anchorline pilot system`,
          });
          log.push(`RULE CHANGE v${v}: ${notes.join("; ")}`);
        }
      }
      await kvSet("imap_last_uid", uid);
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
}
