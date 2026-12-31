// Talks to Shopify. It only reads orders and never changes anything there. Runs on the server only.
import { createHash } from "node:crypto";
import { plain, type Ful, type Order, type Pay } from "./orders";

const VERSION = "2026-10";
export class Problem extends Error { constructor(message: string, public status = 400) { super(message); } }

const store = () => {
  const s = (process.env.SHOPIFY_STORE ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s)) throw new Problem("SHOPIFY_STORE in Vercel must look like yourstore.myshopify.com.", 500);
  return s;
};
let token = { value: "", until: 0 };
async function getToken(fresh: boolean) {
  if (!fresh && token.until > Date.now()) return token.value;
  const r = await fetch(`https://${store()}/admin/oauth/access_token`, { method: "POST", cache: "no-store",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: process.env.SHOPIFY_CLIENT_ID ?? "", client_secret: process.env.SHOPIFY_CLIENT_SECRET ?? "" }) });
  if (!r.ok) throw new Problem("Shopify refused the sign-in. Check the three SHOPIFY values in Vercel, and that the app is installed on your store.", 502);
  const j = await r.json();
  token = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 86399) - 300) * 1000 };
  return token.value;
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function gql(query: string, variables: Record<string, unknown>): Promise<any> {
  let renewed = false, fresh = false;
  for (let i = 0; i < 6; i++) {
    const t = await getToken(fresh); fresh = false;
    const r = await fetch(`https://${store()}/admin/api/${VERSION}/graphql.json`, { method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": t }, body: JSON.stringify({ query, variables }) });
    if (r.status === 401 && !renewed) { renewed = fresh = true; continue; }
    if (r.status === 429 || r.status >= 500) { await wait(400 * 2 ** i); continue; }
    if (!r.ok) throw new Problem(`Shopify refused the request (${r.status}). Check that the app has the read_orders scope.`, 502);
    const j = await r.json();
    if (j.errors) {
      if (Array.isArray(j.errors) && j.errors.some((e: { extensions?: { code?: string } }) => e.extensions?.code === "THROTTLED")) { await wait(2000); continue; }
      throw new Problem("Shopify said: " + String(j.errors[0]?.message ?? j.errors).slice(0, 300), 502);
    }
    return j.data;
  }
  throw new Problem("Shopify is busy. Please try again in a minute.", 502);
}

const FIELDS = `id name createdAt cancelledAt closedAt displayFinancialStatus displayFulfillmentStatus paymentGatewayNames phone
 totalOutstandingSet{shopMoney{amount}} shippingAddress{name address1 address2 city provinceCode zip country phone}`;

function payType(status: string, gateways: string[]): Pay | null {
  if (status === "PAID" || status === "PARTIALLY_REFUNDED") return "paid";
  if (status === "PARTIALLY_PAID") return "partial";
  if (status === "REFUNDED" || status === "VOIDED") return null;               // never printed
  const g = gateways.join(" ").toLowerCase().replace(/[_-]/g, " ");
  return g.includes("cash on delivery") || /\bcod\b/.test(g) ? "cod" : "pending";
}
const FUL: Record<string, Ful> = { UNFULFILLED: "unfulfilled", ON_HOLD: "on_hold", PARTIALLY_FULFILLED: "partly", SCHEDULED: "scheduled", FULFILLED: "fulfilled" };
function phone(v: string) {
  let d = v.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : plain(v);
}
// One Shopify order in simple form, or null when it is cancelled or refunded.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function simple(n: any): (Order & { closed: boolean }) | null {
  const pay = payType(n.displayFinancialStatus, n.paymentGatewayNames ?? []);
  if (n.cancelledAt || !pay || n.displayFulfillmentStatus === "RESTOCKED") return null;
  const a = n.shippingAddress ?? {};
  return { id: n.id, no: String(n.name).replace(/^#/, ""), pay, ful: FUL[n.displayFulfillmentStatus] ?? "in_process", due: Number(n.totalOutstandingSet.shopMoney.amount), created: String(n.createdAt ?? ""), closed: !!n.closedAt,
    address: { name: plain(a.name).replace(/(\s+[-.]+)+$/, ""), address1: plain(a.address1), address2: plain(a.address2), city: plain(a.city), state: plain(a.provinceCode), zip: plain(a.zip).replace(/\s/g, ""), country: plain(a.country), phone: phone(a.phone || n.phone || "") } };
}
// A short fingerprint, to notice when an order changed in Shopify after the user saw it.
export const fingerprint = (o: Order) => createHash("sha256").update(JSON.stringify([o.id, o.no, o.pay, o.ful, o.due, o.address])).digest("hex").slice(0, 24);

const IST = 5.5 * 36e5, istDay = (iso: string) => new Date(Date.parse(iso) + IST).toISOString().slice(0, 10);
// from and to are days in Indian time (2026-12-28), or "" for any date. Both days are included.
export async function openOrders(onPage: (count: number) => void, from = "", to = "") {
  const at = (day: string, add: number) => new Date(Date.parse(day + "T00:00:00Z") + add * 864e5 - IST).toISOString().slice(0, 19) + "Z";
  const q = "status:open AND NOT fulfillment_status:fulfilled" + (from ? ` AND created_at:>='${at(from, 0)}'` : "") + (to ? ` AND created_at:<'${at(to, 1)}'` : "");
  const out: Order[] = [], dropped: { no: string; why: string }[] = [], inside = (iso: string) => (!from || istDay(iso) >= from) && (!to || istDay(iso) <= to);
  for (let after: string | null = null, more = true; more;) {
    const d = (await gql(`query($c:String,$q:String){orders(first:100,after:$c,query:$q,sortKey:CREATED_AT){pageInfo{hasNextPage endCursor} nodes{${FIELDS}}}}`,
      { c: after, q })).orders as { nodes: { name: string; createdAt: string }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
    for (const n of d.nodes) {
      if (!inside(n.createdAt)) continue;
      const o = simple(n);
      if (o && !o.closed && o.ful !== "fulfilled") out.push(o);
      else dropped.push({ no: n.name.replace(/^#/, ""), why: !o ? "Cancelled, refunded or restocked" : o.closed ? "Archived in Shopify" : "Already fulfilled" });
    }
    onPage(out.length);
    more = d.pageInfo.hasNextPage; after = d.pageInfo.endCursor;
  }
  return { orders: out, dropped };
}
export async function ordersByNumber(numbers: string[]) {
  const orders: Order[] = [], missing: string[] = [], refused: string[] = [];
  for (let i = 0; i < numbers.length; i += 25) {
    const part = numbers.slice(i, i + 25);
    const d = await gql(`query($q:String){orders(first:100,query:$q){nodes{${FIELDS}}}}`, { q: part.map((n) => `name:${n}`).join(" OR ") });
    for (const no of part) {
      const n = d.orders.nodes.find((x: { name: string }) => x.name.replace(/^#/, "").toLowerCase() === no.toLowerCase());
      if (!n) { missing.push(no); continue; }
      const o = simple(n);
      if (o) orders.push(o); else refused.push(no);
    }
  }
  return { orders, missing, refused };
}
export async function ordersById(ids: string[]) {
  const out = new Map<string, Order>();
  for (let i = 0; i < ids.length; i += 50) {
    const d = await gql(`query($i:[ID!]!){nodes(ids:$i){... on Order{${FIELDS}}}}`, { i: ids.slice(i, i + 50) });
    for (const n of d.nodes) { const o = n?.id ? simple(n) : null; if (o) out.set(o.id, o); }
  }
  return out;
}

// ---- Timeline comments: what the team writes on an order in Shopify ----
export type TimelineComment = { id: string; order_id: string; no: string; author: string; message: string; edited: boolean; at: string };
let names = true;   // Shopify shares staff names only with some stores and apps. When it refuses, comments are read without them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function events(ids: string[], after: string | null): Promise<any[]> {
  const ask = (who: boolean) => gql(`query($i:[ID!]!,$c:String){nodes(ids:$i){... on Order{id name events(first:50,after:$c){pageInfo{hasNextPage endCursor} nodes{__typename ... on CommentEvent{id createdAt edited rawMessage ${who ? "author{name}" : ""}}}}}}}`, { i: ids, c: after });
  if (names) { try { return (await ask(true)).nodes; } catch (e) { const all = (await ask(false)).nodes; names = false; console.error("No staff names from Shopify:", e instanceof Error ? e.message : e); return all; } }
  return (await ask(false)).nodes;
}
export async function timelineComments(ids: string[]) {
  const some: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const d = await gql("query($i:[ID!]!){nodes(ids:$i){... on Order{id hasTimelineComment}}}", { i: ids.slice(i, i + 100) });
    for (const n of d.nodes) if (n?.hasTimelineComment) some.push(n.id);
  }
  return commentsOf(some);
}
// The comments of orders that are known to have one. Five orders in one request, three requests at a time.
async function commentsOf(some: string[]) {
  const out: TimelineComment[] = [], groups = Array.from({ length: Math.ceil(some.length / 5) }, (_, i) => some.slice(i * 5, i * 5 + 5));
  const work = async () => { for (let g = groups.shift(); g; g = groups.shift()) {
    let left: [string[], string | null][] = [[g, null]];
    while (left.length) {
      const next: typeof left = [];
      for (const [part, after] of left) for (const o of await events(part, after)) {
        if (!o?.id) continue;
        for (const e of o.events.nodes) if (e.__typename === "CommentEvent") out.push({ id: e.id, order_id: o.id, no: String(o.name).replace(/^#/, ""), author: e.author?.name ?? "", message: String(e.rawMessage ?? "").replace(/\u0000/g, ""), edited: !!e.edited, at: e.createdAt });
        if (o.events.pageInfo.hasNextPage) next.push([[o.id], o.events.pageInfo.endCursor]);
      }
      left = next;
    }
  } };
  await Promise.all([work(), work(), work()]);
  return out;
}
// One page of all orders from a day until now, newest first, also the fulfilled and archived ones. Gives back the orders that have a comment.
export async function oldOrders(from: string, after: string | null) {
  const q = `created_at:>='${new Date(Date.parse(from + "T00:00:00Z") - IST).toISOString().slice(0, 19)}Z'`;
  const d = (await gql("query($c:String,$q:String){orders(first:50,after:$c,query:$q,sortKey:CREATED_AT,reverse:true){pageInfo{hasNextPage endCursor} nodes{id name createdAt phone hasTimelineComment shippingAddress{phone}}}}", { c: after, q })).orders;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inside = (d.nodes as any[]).filter((n) => istDay(n.createdAt) >= from), some = inside.filter((n) => n.hasTimelineComment);
  return { read: inside.length, day: inside.length ? istDay(inside[inside.length - 1].createdAt) : "", next: d.pageInfo.hasNextPage && inside.length ? (d.pageInfo.endCursor as string) : null,
    orders: some.map((n) => ({ id: n.id as string, no: String(n.name).replace(/^#/, ""), phone: String(n.shippingAddress?.phone || n.phone || ""), on: istDay(n.createdAt) })), comments: await commentsOf(some.map((n) => n.id)) };
}
