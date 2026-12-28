// The app's server. The browser never sees the Supabase secret key or the Shopify keys.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fingerprint, openOrders, ordersById, ordersByNumber, Problem } from "@/lib/shopify";
import { couriersAllowed, FETCH_FUL, FETCH_PAY, manualReason, MAX_FILE, plain, problems, type Address, type Courier, type Found, type Label, type Order, type Skipped } from "@/lib/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let client: SupabaseClient | null = null;
function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Problem("The Supabase values are missing in Vercel. Add them and redeploy.", 500);
  return (client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Me = { id: string; role: string };

async function activeCouriers(): Promise<Courier[]> {
  const { data, error } = await db().from("couriers").select("id,name").eq("active", true).order("id");
  if (error) throw error;
  return data as Courier[];
}
// ---- Courier for a pin code (paid orders only) ----
// WAITING FOR THE PIN CODE MASTER. Until then every order comes back with no courier and the user chooses it.
async function couriersFor(_pins: string[]): Promise<Record<string, number>> { void _pins; return {}; }

async function printedBefore(ids: string[]) {
  const out: Record<string, { by: string; at: string }> = {};
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db().from("printed_orders").select("shopify_order_id, print_batches(created_at, staff(name))").eq("is_reprint", false).in("shopify_order_id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const r of data as Any[]) out[r.shopify_order_id] = { by: r.print_batches.staff.name, at: r.print_batches.created_at };
  }
  return out;
}
// Orders marked as booked by hand. Works as an empty list until 4-manual-bookings.sql is run.
const noTable = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";
async function bookedByHand(ids: string[]) {
  const out: Record<string, { by: string; at: string }> = {};
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db().from("manual_bookings").select("shopify_order_id, created_at, staff(name)").in("shopify_order_id", ids.slice(i, i + 100));
    if (noTable(error)) return out;
    if (error) throw error;
    for (const r of data as Any[]) out[r.shopify_order_id] = { by: r.staff.name, at: r.created_at };
  }
  return out;
}
async function present(orders: Order[], booked: Record<string, { by: string; at: string }>, step: (n: number) => void): Promise<Found[]> {
  step(3);
  const all = await activeCouriers(), map = await couriersFor([...new Set(orders.filter((o) => o.pay === "paid").map((o) => o.address.zip))]);
  step(4);
  return orders.map(({ id, no, pay, ful, due, address }) => ({ id, no, pay, ful, due, address, courier_id: (pay === "paid" ? map[address.zip] : couriersAllowed(pay, all)[0]?.id) ?? null, booked: booked[id] ?? null, manual: manualReason({ pay, address }), seen: fingerprint({ id, no, pay, ful, due, address }) }));
}

type Step = (step: number, count?: number) => void;
const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

async function start(b: Any, step: Step) {
  const pay = FETCH_PAY.filter((x) => strings(b.pay).includes(x)) as string[], ful = FETCH_FUL.filter((x) => strings(b.ful).includes(x)) as string[];
  step(0);
  const all = await openOrders((n) => step(0, n));
  step(1);
  const match = all.filter((o) => pay.includes(o.pay) && ful.includes(o.ful));
  step(2);
  const printed = await printedBefore(match.map((o) => o.id));
  const booked = await bookedByHand(match.map((o) => o.id)), left = match.filter((o) => !printed[o.id] && !booked[o.id]);
  return { orders: await present(left, {}, step), printed: [], missing: [], refused: [] };
}
async function find(b: Any, step: Step) {
  const ids = [...new Set(strings(b.ids).map((x) => x.trim().replace(/^#/, "")).filter(Boolean))];
  if (!ids.length) throw new Problem("Enter at least one order ID.");
  if (ids.length > MAX_FILE) throw new Problem(`Only ${MAX_FILE} order IDs are allowed at a time.`);
  const odd = ids.filter((x) => !/^[\w-]{1,30}$/.test(x));
  if (odd.length) throw new Problem("These are not order IDs: " + odd.slice(0, 5).join(", ").slice(0, 100));
  step(0);
  const f = await ordersByNumber(ids);
  step(1); step(2);
  const printed = await printedBefore(f.orders.map((o) => o.id)), left = f.orders.filter((o) => !printed[o.id]);
  return { orders: await present(left, await bookedByHand(left.map((o) => o.id)), step), printed: f.orders.filter((o) => printed[o.id]).map((o) => o.no), missing: f.missing, refused: f.refused };
}
// Checks the chosen orders against Shopify again, just before labels are made or printed.
async function check(b: Any) {
  const asked = new Map<string, Any>((Array.isArray(b.orders) ? b.orders : []).map((o: Any) => [String(o.id), o]));
  if (!asked.size) throw new Problem("Select at least one order.");
  if (asked.size > 500) throw new Problem("Print at most 500 labels at a time.");
  const live = await ordersById([...asked.keys()]), couriers = await activeCouriers();
  const ready: (Order & Label & { override: boolean })[] = [], skipped: Skipped[] = [];
  for (const [id, r] of asked) {
    const o = live.get(id);
    if (!o) { skipped.push({ no: plain(r.no).slice(0, 30), why: "Now cancelled or refunded in Shopify" }); continue; }
    if (fingerprint(o) !== r.seen) { skipped.push({ no: o.no, why: "Changed in Shopify after you loaded it. Start booking again" }); continue; }
    const address = Object.fromEntries(Object.keys(o.address).map((k) => [k, plain(r.address?.[k]).slice(0, 200)])) as Address;
    const hand = manualReason(o) || manualReason({ pay: o.pay, address });
    if (hand) { skipped.push({ no: o.no, why: `Book manually. ${hand}` }); continue; }
    const courier_id = couriersAllowed(o.pay, couriers).find((c) => c.id === Number(r.courier_id))?.id ?? null, bad = problems(address, courier_id);
    if (bad.length || !courier_id) skipped.push({ no: o.no, why: bad.join(". ") });
    else ready.push({ id: o.id, no: o.no, pay: o.pay, ful: o.ful, due: o.due, address, courier_id, override: r.override === true });
  }
  return { ready, skipped };
}
const label = ({ id, no, courier_id, address }: Label): Label => ({ id, no, courier_id, address });

const actions: Record<string, (b: Any, me: Me) => Promise<unknown>> = {
  async approve(b) {
    const { ready, skipped } = await check(b), done = await printedBefore(ready.map((o) => o.id));
    const ok = ready.filter((o) => !done[o.id]);
    for (const o of ready) if (!ok.includes(o)) skipped.push({ no: o.no, why: `Already printed by ${done[o.id].by}`, gone: o.id });
    return { labels: ok.map(label), skipped };
  },
  async print(b, me) {
    const { ready, skipped } = await check(b);
    if (!ready.length) return { labels: [], skipped };
    const { data, error } = await db().rpc("save_print", { p_staff: me.id, p_orders: ready });
    if (error) throw error;
    for (const o of ready) if (data.already_printed.includes(o.id)) skipped.push({ no: o.no, why: "Already printed by someone else", gone: o.id });
    return { labels: ready.filter((o) => data.printed.includes(o.id)).map(label), skipped };
  },
  // Remembers orders that were booked by hand: { ids }
  async mark_manual(b, me) {
    const ids = strings(b.ids).slice(0, 500);
    if (!ids.length) throw new Problem("Select at least one order.");
    const live = [...(await ordersById(ids)).values()].filter((o) => manualReason(o));
    const { error } = await db().from("manual_bookings").upsert(live.map((o) => ({ shopify_order_id: o.id, order_no: o.no, staff_id: me.id })), { onConflict: "shopify_order_id", ignoreDuplicates: true });
    if (noTable(error)) throw new Problem("Run 4-manual-bookings.sql in Supabase first, then try again.");
    if (error) throw error;
    return { done: live.map((o) => o.id) };
  },
  async undo_manual(b, me) {
    let q = db().from("manual_bookings").delete().eq("shopify_order_id", String(b.id));
    if (me.role !== "admin") q = q.eq("staff_id", me.id);
    const { data, error } = await q.select("shopify_order_id");
    if (error) throw error;
    if (!data.length) throw new Problem("Only the person who marked it, or an admin, can undo this.", 403);
    return { ok: true };
  },
  // Prints a saved label again: { id } is the row in printed_orders. With { look: true } it only shows the label.
  async reprint(b, me) {
    const { data: p, error } = await db().from("printed_orders").select("*, print_batches(staff_id)").eq("id", Number(b.id) || 0).maybeSingle();
    if (error) throw error;
    if (!p || (me.role !== "admin" && (p as Any).print_batches.staff_id !== me.id)) throw new Problem("That label was not found.", 404);
    if (!p.address) p.address = (await ordersById([p.shopify_order_id])).get(p.shopify_order_id)?.address;   // cleared after 30 days, so read it from Shopify
    if (!p.address) throw new Problem("This order is cancelled or refunded in Shopify, so it can't be printed again.");
    const o = { id: p.shopify_order_id, no: p.order_no, pay: p.payment, ful: p.order_status, courier_id: p.courier_id, address: p.address, reprint: true, override: p.is_override === true };
    if (b.look === true) return { labels: [label(o)], skipped: [] };
    const { error: e2 } = await db().rpc("save_print", { p_staff: me.id, p_orders: [o] });
    if (e2) throw e2;
    return { labels: [label(o)], skipped: [] };
  },
};
const adminActions: typeof actions = {
  async users() {
    const { data, error } = await db().from("staff").select("id,name,email,role,active").order("name");
    if (error) throw error;
    const { data: a, error: e2 } = await db().auth.admin.listUsers({ perPage: 1000 });
    if (e2) throw e2;
    const seen = new Set(a.users.filter((u) => u.last_sign_in_at).map((u) => u.id));
    return { users: data.map((u: Any) => ({ ...u, waiting: !seen.has(u.id) })) };
  },
  async create_user(b) {
    const name = plain(b.name), email = String(b.email ?? "").trim().toLowerCase();
    if (!name || name.length > 80 || !/^\S+@\S+\.\S+$/.test(email)) throw new Problem("Enter a name and a correct email.");
    const { data, error } = await db().auth.admin.generateLink({ type: "invite", email });
    if (error) throw new Problem(/already/i.test(error.message) ? "This email already has a login." : error.message);
    const { error: e2 } = await db().from("staff").insert({ id: data.user.id, name, email, role: b.role === "admin" ? "admin" : "staff" });
    if (e2) { await db().auth.admin.deleteUser(data.user.id); throw e2; }
    return { token: data.properties.hashed_token, type: "invite" };
  },
  async password_link(b) {
    const { data: u } = await db().from("staff").select("email").eq("id", String(b.id)).maybeSingle();
    if (!u) throw new Problem("That user was not found.", 404);
    const { data, error } = await db().auth.admin.generateLink({ type: "recovery", email: u.email });
    if (error) throw new Problem(error.message);
    return { token: data.properties.hashed_token, type: "recovery" };
  },
  async set_active(b, me) {
    if (b.id === me.id) throw new Problem("You can't switch off your own login.");
    const { error } = await db().from("staff").update({ active: b.active === true }).eq("id", String(b.id));
    if (error) throw error;
    return { ok: true };
  },
};
const readable = (e: unknown) => {
  if (e instanceof Problem) return { error: e.message, status: e.status };
  console.error(e);
  return { error: "Something went wrong. Please try again.", status: 500 };
};

export async function POST(req: Request) {
  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const { data } = jwt ? await db().auth.getUser(jwt) : { data: null };
    if (!data?.user) throw new Problem("Please log in again.", 401);
    const { data: me, error } = await db().from("staff").select("id, role").eq("id", data.user.id).eq("active", true).maybeSingle();
    if (error) throw error;
    if (!me) throw new Problem("This login is switched off.", 403);
    const b: Any = await req.json().catch(() => ({})), name = String(b?.action);
    if (name === "start" || name === "find") {
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        async start(c) {
          const send = (x: object) => { try { c.enqueue(enc.encode(JSON.stringify(x) + "\n")); } catch { /* the user left the page */ } };
          try { send({ result: await (name === "start" ? start : find)(b, (step, count) => send({ step, count })) }); }
          catch (e) { send({ error: readable(e).error }); }
          try { c.close(); } catch { /* already closed */ }
        },
      }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform" } });
    }
    if (Object.hasOwn(actions, name)) return Response.json(await actions[name](b, me as Me));
    if (Object.hasOwn(adminActions, name)) {
      if (me.role !== "admin") throw new Problem("Only an admin can do this.", 403);
      return Response.json(await adminActions[name](b, me as Me));
    }
    throw new Problem("Unknown action.");
  } catch (e) { const { error, status } = readable(e); return Response.json({ error }, { status }); }
}
