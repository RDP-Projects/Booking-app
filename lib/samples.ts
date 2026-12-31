// Reads what the team wrote on the timeline, such as "KP,BHOONDI KARA,SWEET BOX..H", and finds the products in it.
// Only a name that fits exactly one product is used. Everything else is shown to the admin, who chooses the product once.
export type Product = { code: string; name: string };
export type ShortName = { short: string; label: string; code: string | null };
export type Unknown = { short: string; label: string; count: number; order: string; guess: string[] };
export type OldComment = { shopify_order_id: string; order_no: string; message: string; commented_at: string };

const word = (w: string) => { const x = w.replace(/([bcdgkpst])h/g, "$1").replace(/(.)\1+/g, "$1").replace(/s$/, ""); return x === "powder" || x === "powdr" || x === "pody" ? "podi" : x; };   // Bhoondi, Boondi and Bondi are the same word
const words = (s: string) => s.toLowerCase().replace(/\d+\s*(g|gm|gms|gram|grams|kg|ml)\b/g, " ").replace(/[^a-z]+/g, " ").trim().split(" ").filter(Boolean);
export const short = (s: string) => words(s).map(word).join("");
const EXTRA = /^\s*(free|given|gave|added|add|with)?\s*(samples?|smpl)?\s*(given|added|is|are)?\s*[:=-]?\s*/i;

const COURIERS: [RegExp, string][] = [[/\bdtdc\b/i, "DTDC"], [/\bblue\s*dart\b/i, "Blue Dart"], [/\bdelhi?very\b/i, "Delhivery"], [/\b(india|indian|speed)\s*post\b/i, "Indian Post"], [/\bgms\b/i, "GMS"], [/\bsmc\b/i, "SMC"], [/\bworld\s*first\b/i, "World First"]];
const NOT = /\b(not|no|don'?t|dont|never|except|avoid|instead)\b/i;
export function courierIn(text: string) {
  const l = COURIERS.filter(([r]) => r.test(text));
  return l.length === 1 && !NOT.test(text) ? l[0][1] : "";   // two couriers, or "not DTDC", is not clear enough to use
}
export const parts = (text: string) => text.split(/[,+/&;|\n]|\.{2,}|\s-\s|\band\b/i).map((p) => p.replace(EXTRA, "").replace(/^[\s.:*-]+|[\s.:*-]+$/g, "")).filter(Boolean);

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
export function reader(products: Product[], saved: ShortName[]) {
  // "Karam / Hot Gavvalu" is also Karam Gavvalu, and "Jonna/Jowar Laddu" is also Jonna Laddu
  const forms = (n: string) => { const l = n.split(/[/|()~]|\s[-–]\s|\bor\b/).filter((x) => words(x).length); return [n, ...l, ...l.slice(0, -1).filter((x, i) => words(x).length === 1 && words(l[i + 1]).length > 1).map((x) => `${x} ${words(l[l.indexOf(x) + 1]).at(-1)}`)]; };
  const names = products.map((p) => ({ code: p.code, l: forms(p.name).map((n) => ({ s: short(n), one: words(n).length === 1, i: words(n).map((w) => w[0]).join("") })).filter((n) => n.s.length > 2) }));
  // A single word is used only when no other product has that word: "Murukku" could be many products, "Janthikalu" is one.
  const uses = new Map<string, number>();
  for (const p of products) for (const w of new Set(words(p.name).map(word))) uses.set(w, (uses.get(w) ?? 0) + 1);
  const exact = new Map<string, Set<string>>();
  for (const n of names) for (const a of n.l) { const l = (exact.get(a.s) ?? new Set<string>()).add(n.code); if (a.one && uses.get(a.s) !== 1) l.add("?"); exact.set(a.s, l); }   // "?": not clear, so ask
  const own = new Map(saved.map((s) => [s.short, s.code]));
  const guess = (s: string, label: string) => {
    const raw = label.toLowerCase().replace(/[^a-z]/g, "");
    return names.map((n) => ({ code: n.code, d: Math.min(...n.l.map((a) => (a.s === s ? 0 : raw.length <= 4 && a.i === raw ? 1 : s.length > 3 && (a.s.startsWith(s) || a.s.includes(s)) ? 2 : s.length > 5 && distance(a.s, s) <= 2 ? 3 : 9))) }))
      .filter((x) => x.d < 9).sort((a, b) => a.d - b.d).slice(0, 4).map((x) => x.code);
  };
  return {
    // The products in one comment, and the parts that are not known
    read(text: string) {
      const codes: string[] = [], unknown: { short: string; label: string }[] = [];
      let long = 0;
      for (const p of parts(text)) {
        const s = short(p);
        if (s.length < 2 || COURIERS.some(([r]) => r.test(p))) continue;      // one letter, such as the H at the end, is not a product
        if (own.has(s)) { const c = own.get(s); if (c && !codes.includes(c)) codes.push(c); continue; }
        const e = exact.get(s);
        if (e?.size === 1) { const c = [...e][0]; if (!codes.includes(c)) codes.push(c); }
        else if (words(p).length > 5) long++;                                 // a sentence, not a product name
        else unknown.push({ short: s, label: p });
      }
      return { codes, unknown, long };
    },
    guess,
  };
}
export function readAll(comments: OldComment[], products: Product[], saved: ShortName[]) {
  const r = reader(products, saved), orders = new Map<string, { id: string; samples: string[]; courier: string }>(), unknown = new Map<string, Unknown>();
  let notes = 0;
  for (const c of [...comments].sort((a, b) => a.commented_at.localeCompare(b.commented_at))) {
    const o = orders.get(c.shopify_order_id) ?? { id: c.shopify_order_id, samples: [], courier: "" }, x = r.read(c.message);
    for (const code of x.codes) if (!o.samples.includes(code)) o.samples.push(code);
    o.courier = courierIn(c.message) || o.courier;                             // the newest comment that names a courier
    notes += x.long;
    for (const u of x.unknown) { const k = unknown.get(u.short); if (k) k.count++; else unknown.set(u.short, { ...u, count: 1, order: c.order_no, guess: [] }); }
    orders.set(c.shopify_order_id, o);
  }
  const list = [...unknown.values()].sort((a, b) => b.count - a.count);
  for (const u of list.slice(0, 200)) u.guess = r.guess(u.short, u.label);
  return { orders: [...orders.values()], unknown: list, notes };
}
