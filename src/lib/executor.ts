/**
 * The ONLY module that creates, cancels or closes orders. It accepts buy decisions that the
 * risk gate approved and exit actions the risk gate planned. Orders are idempotent: the
 * client_order_id is derived from the news event, so a restart can never buy twice.
 */
import { createHash } from "node:crypto";
import { alpaca, AlpacaError, type AlpacaOrder } from "./alpaca";
import { safeSellQty, type BuyDecision, type BuyProposal, type ExitAction } from "./riskGate";
import { sql } from "./db";

export function clientOrderIdFor(eventId: string, symbol: string) {
  return `anc-${createHash("sha256").update(`${eventId}|${symbol}`).digest("hex").slice(0, 20)}`;
}

export interface TradeMeta {
  headline: string;
  url: string;
  sourceKey: string;
  newsPublishedAt: string;
  reason: string;
  evidenceQuote: string;
  catalystType: string;
  newsSnapshot: string;
  bull: string;
  bear: string;
  confidence: number;
  expectedMovePct: number;
  exitPlan: string;
  sector: string | null;
  sourceTrust?: number;
}

export async function placeBuy(p: BuyProposal, d: BuyDecision, meta: TradeMeta): Promise<{ placed: boolean; note: string }> {
  if (!d.ok || d.qty < 1) return { placed: false, note: "gate did not approve" };
  const cid = clientOrderIdFor(p.eventId, p.symbol);

  // Record intent first. The unique key on client_order_id makes a second attempt a no-op.
  const inserted = await sql()`insert into trades (id, event_id, symbol, client_order_id, status, headline, url, source_key, news_published_at,
      reason, evidence_quote, catalyst_type, news_snapshot, bull_case, bear_case, confidence, expected_move_pct, exit_plan, sector, qty, stop_price, take_profit_price, gate_checks, source_trust_at_entry)
    values (${cid}, ${p.eventId}, ${p.symbol}, ${cid}, 'submitting', ${meta.headline}, ${meta.url}, ${meta.sourceKey}, ${meta.newsPublishedAt},
      ${meta.reason}, ${meta.evidenceQuote}, ${meta.catalystType}, ${meta.newsSnapshot}, ${meta.bull}, ${meta.bear}, ${meta.confidence}, ${meta.expectedMovePct}, ${meta.exitPlan}, ${meta.sector}, ${d.qty},
      ${d.stopPrice}, ${d.takeProfitPrice}, ${sql().json(d.checks as never)}, ${meta.sourceTrust ?? null})
    on conflict do nothing returning id`;
  if (!inserted.length) return { placed: false, note: "already submitted for this event (idempotent skip)" };

  let order: AlpacaOrder | null = null;
  try {
    order = await alpaca.orderByClientId(cid).catch(() => null);
    if (!order) {
      order = await alpaca.submitOrder({
        symbol: p.symbol,
        qty: String(d.qty),
        side: "buy",
        type: "market",
        time_in_force: "gtc",
        order_class: "bracket",
        take_profit: { limit_price: d.takeProfitPrice.toFixed(2) },
        stop_loss: { stop_price: d.stopPrice.toFixed(2) },
        client_order_id: cid,
      });
    }
    await sql()`update trades set status = 'submitted', alpaca_order_id = ${order.id} where id = ${cid}`;
    return { placed: true, note: `order ${order.id} for ${d.qty} ${p.symbol}` };
  } catch (e) {
    const msg = e instanceof AlpacaError ? e.message : String(e);
    // A retried submit can fail even though the first attempt reached the broker. Ask the broker
    // before calling it failed, so a real position is never treated as unexplained and sold.
    const landed = await alpaca.orderByClientId(cid).catch(() => null);
    if (landed) {
      await sql()`update trades set status = 'submitted', alpaca_order_id = ${landed.id} where id = ${cid}`;
      return { placed: true, note: `order ${landed.id} for ${d.qty} ${p.symbol} (confirmed after a retry error)` };
    }
    await sql()`update trades set status = 'failed', exit_reason = ${msg.slice(0, 500)} where id = ${cid}`;
    return { placed: false, note: msg };
  }
}

async function cancelOpenOrdersFor(symbol: string) {
  const open = await alpaca.openOrders();
  const ids: string[] = [];
  for (const o of open) {
    if (o.symbol === symbol) ids.push(o.id);
    for (const leg of o.legs || []) if (leg.symbol === symbol && ["new", "accepted", "held", "partially_filled", "pending_new"].includes(leg.status)) ids.push(leg.id);
  }
  for (const id of ids) await alpaca.cancelOrder(id).catch(() => null);
  return ids.length;
}

export async function executeExit(a: ExitAction, heldQty: number): Promise<string> {
  await sql()`insert into kv (k, v) values (${`exit_reason:${a.symbol}`}, ${sql().json({ reason: a.reason, at: new Date().toISOString() } as never)})
    on conflict (k) do update set v = excluded.v, updated_at = now()`;
  const cancelled = await cancelOpenOrdersFor(a.symbol);
  if (cancelled) await new Promise((r) => setTimeout(r, 1500));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (a.kind === "close") {
        await alpaca.closePosition(a.symbol);
        return `closed ${a.symbol}: ${a.reason}`;
      }
      const qty = safeSellQty(a.qty, heldQty);
      if (qty < 1) return `nothing to trim for ${a.symbol}`;
      await alpaca.closePosition(a.symbol, qty);
      return `trimmed ${qty} ${a.symbol}: ${a.reason}`;
    } catch (e) {
      if (e instanceof AlpacaError && e.status === 404) return `${a.symbol} already flat`;
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  return "unreachable";
}
