"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/supabase";
import type { Product, ShortName, Unknown } from "@/lib/samples";
import { Pick } from "./Pick";
import { dmy, errorText, many, Msg, useAsk, useBusy, type Notice } from "./ui";

type Match = { products: Product[]; saved: ShortName[]; orders: number; found: number; samples: [string, number][]; couriers: number; notes: number; more: number; unknown: Unknown[] };
type Page = { read: number; orders: number; comments: number; day: string; next: string | null };
const SKIP = "-";   // "not a sample" in the dropdown
export default function OldSamples() {
  const [m, setM] = useState<Match | null>(null), [notice, setNotice] = useState<Notice>(null), [done, setDone] = useState<{ read: number; orders: number; comments: number; day: string } | null>(null), [pick, setPick] = useState<Record<string, string>>({}), next = useRef<string | null>(null), [paused, setPaused] = useState(false);
  const { busy, run } = useBusy(), [ask, askBox] = useAsk(), alive = useRef(true);
  const bad = (e: unknown) => setNotice({ text: errorText(e), kind: "bad" });
  const match = async () => { const r = await api<Match>({ action: "old_match" }); setM(r); setPick({}); return r; };
  useEffect(() => { alive.current = true; api<Match>({ action: "old_match" }).then((r) => alive.current && setM(r), (e) => alive.current && setNotice({ text: errorText(e), kind: "bad" })); return () => { alive.current = false; }; }, []);
  useEffect(() => { if (!busy || !done) return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", stay); return () => removeEventListener("beforeunload", stay); }, [busy, done]);

  const read = (go: boolean) => run(async () => {
    setNotice(null); setPaused(false);
    let sum = go && done ? done : { read: 0, orders: 0, comments: 0, day: "" };
    if (!go) next.current = null;
    setDone(sum);
    try {
      do {
        const p: Page = await api<Page>({ action: "old_read", after: next.current });
        sum = { read: sum.read + p.read, orders: sum.orders + p.orders, comments: sum.comments + p.comments, day: p.day || sum.day }; next.current = p.next;
        if (!alive.current) return;
        setDone(sum);
      } while (next.current);
      const r = await match();
      setNotice({ text: `Finished. ${many(sum.read, "order")} read, ${many(sum.comments, "comment")} saved. Samples were found in ${many(r.found, "order")}.` });
      setDone(null);
    } catch (e) { setPaused(!!next.current); if (!next.current) setDone(null); bad(e); }
  });
  const chosen = m ? m.unknown.filter((u) => pick[u.short]) : [];
  const save = () => run(async () => {
    setNotice(null);
    try {
      await api({ action: "old_names", list: chosen.map((u) => ({ short: u.short, label: u.label, code: pick[u.short] === SKIP ? null : pick[u.short] })) });
      const n = chosen.length, r = await match(); setNotice({ text: `${many(n, "short name")} saved. Samples are now found in ${many(r.found, "order")}.` });
    } catch (e) { bad(e); }
  });
  const forget = async (s: ShortName) => { if (!(await ask({ title: `Forget "${s.label}"?`, text: "It goes back to the list of short names to choose.", buttons: [["", "Cancel"], ["yes", "Forget"]] }))) return; await run(async () => { try { await api({ action: "old_forget", short: s.short }); await match(); } catch (e) { bad(e); } }); };
  const name = (code: string) => m?.products.find((p) => p.code === code)?.name ?? code;
  const options = (u: Unknown) => { const g = u.guess.map((c) => ({ value: c, label: `${name(c)} (${c})` })); return [{ value: "", label: "Choose a product" }, ...g, { value: SKIP, label: "Not a sample" }, ...m!.products.filter((p) => !u.guess.includes(p.code)).map((p) => ({ value: p.code, label: `${p.name} (${p.code})` }))]; };
  return <><h1>Old samples</h1><Msg n={notice} close={() => setNotice(null)} />
    <section className="card"><div><h2>Read the last 60 days from Shopify</h2><p className="soft">This reads the timeline comments of every order, also fulfilled ones, and saves the samples written there. Nothing changes in Shopify. Mobile numbers are saved only as a code.</p></div>
      {done && <p role="status"><strong>{many(done.read, "order")} read</strong>{done.day && `, back to ${dmy(done.day)}`}. {many(done.comments, "comment")} saved.{busy && " Keep this page open."}</p>}
      <div className="row"><button className="btn main" disabled={busy} onClick={() => read(paused)}>{busy && done ? "Reading…" : paused ? "Continue" : m?.orders ? "Read again" : "Read 60 days"}</button></div></section>
    {m && m.orders > 0 && <><section className="card"><div><h2>Samples found in {m.found} of {many(m.orders, "order")} with a comment</h2><p className="soft">{many(m.couriers, "order")} also {m.couriers === 1 ? "names" : "name"} a courier.{m.notes > 0 && ` ${many(m.notes, "long note")} left out.`}</p></div>
      <ul className="count">{m.samples.map(([c, n]) => <li key={c}><span className="tag">{name(c)} <b>{n}</b></span></li>)}</ul></section>
    <section className="card"><div className="row between"><div><h2>{m.unknown.length ? `${many(m.unknown.length + m.more, "short name")} to check` : "Every short name is known"}</h2><p className="soft">{m.unknown.length ? "Choose the product for each one. You do this only once for each name." : "Nothing left to choose."}</p></div>{m.unknown.length > 0 && <button className="btn main" disabled={busy || !chosen.length} onClick={save}>Save {chosen.length || ""}</button>}</div>
      {m.unknown.length > 0 && <ul className="names">{m.unknown.map((u) => <li key={u.short}><div><strong>{u.label}</strong><small className="soft">Such as order {u.order}</small></div><div className="pickcell"><Pick label={`Product for ${u.label}`} value={pick[u.short] ?? ""} onChange={(v) => setPick({ ...pick, [u.short]: v })} options={options(u)} /></div><span className="soft">{many(u.count, "time")}</span></li>)}</ul>}</section>
    {m.saved.length > 0 && <section className="card"><h2>Short names you chose</h2><ul className="names">{m.saved.map((s) => <li key={s.short}><strong>{s.label}</strong><div className="pickcell">{s.code ? `${name(s.code)} (${s.code})` : "Not a sample"}</div><button className="link" disabled={busy} onClick={() => forget(s)}>Forget</button></li>)}</ul></section>}</>}
    {askBox}</>;
}
