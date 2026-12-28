"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, supabase } from "@/lib/supabase";
import { PAY, type Address, type Courier, type Label, type Pay } from "@/lib/orders";
import { clock, dmy, errorText, Fold, GroupBy, isoDay, many, Msg, useBusy, type Notice } from "./ui";
import { Labels, printLabels } from "./Strip";

type P = { id: number; no: string; day: string; time: string; by: string; courier: number; pay: Pay; re: boolean; address: Address | null };
const RANGES = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["custom", "Custom dates"]] as const;
const ago = (n: number) => isoDay(new Date(Date.now() - n * 864e5));

async function load(from: string, to: string) {
  const out: P[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from("printed_orders").select("id,order_no,courier_id,payment,is_reprint,address,print_batches!inner(created_at,print_date,staff(name))").gte("print_batches.print_date", from).lte("print_batches.print_date", to).order("id", { ascending: false }).range(i, i + 999);
    if (error) throw new Error("The printed list could not be loaded. Please try again.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of data as any[]) out.push({ id: r.id, no: r.order_no, day: r.print_batches.print_date, time: clock(new Date(r.print_batches.created_at)), by: r.print_batches.staff?.name ?? "", courier: r.courier_id, pay: r.payment, re: r.is_reprint, address: r.address });
    if (data.length < 1000) return out;
  }
}
export default function Printed({ admin, couriers, version, notice, setNotice }: { admin: boolean; couriers: Courier[]; version: number; notice: Notice; setNotice: (n: Notice) => void }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>("today"), [from, setFrom] = useState(ago(0)), [to, setTo] = useState(ago(0));
  const [tf, setTf] = useState(""), [tt, setTt] = useState(""), [no, setNo] = useState(""), [cid, setCid] = useState(0), [by, setBy] = useState(""), [group, setGroup] = useState(false), [who, setWho] = useState(true);
  const [all, setAll] = useState<P[] | null>(null), [again, setAgain] = useState<{ p: P; label: Label[] } | null>(null), { busy, run } = useBusy();
  const name = useMemo(() => { const m = new Map(couriers.map((c) => [c.id, c.name])); return (id: number) => m.get(id) ?? ""; }, [couriers]);
  const [a, b] = range === "today" ? [ago(0), ago(0)] : range === "yesterday" ? [ago(1), ago(1)] : range === "week" ? [ago(6), ago(0)] : [from, to];
  const clear = useCallback(() => { setRange("today"); setTf(""); setTt(""); setNo(""); setCid(0); setBy(""); }, []);
  useEffect(() => { if (version) clear(); }, [version, clear]);
  useEffect(() => { let on = true; if (!a || !b) return; load(a, b).then((r) => { if (on) setAll(r); }, (e) => { if (on) { setAll([]); setNotice({ text: errorText(e), kind: "bad" }); } }); return () => { on = false; }; }, [a, b, version, setNotice]);

  const rows = (all ?? []).filter((p) => p.no.toLowerCase().includes(no.trim().toLowerCase()) && (!tf || p.time >= tf) && (!tt || p.time <= tt) && (!cid || p.courier === cid) && (!by || p.by === by));
  const re = rows.filter((p) => p.re).length, people = [...new Set((all ?? []).map((p) => p.by))].sort();
  const sums = new Map<string, { day: string; by: string; n: number; re: number }>();
  for (const p of rows) { const k = p.day + p.by, s = sums.get(k) ?? { day: p.day, by: p.by, n: 0, re: 0 }; if (p.re) s.re++; else s.n++; sums.set(k, s); }
  const groups: [string, P[]][] = group ? couriers.map((c): [string, P[]] => [c.name, rows.filter((p) => p.courier === c.id)]).filter((g) => g[1].length) : rows.length ? [["", rows]] : [];
  const download = () => {
    const q = (v: string) => `"${(/^[=+\-@]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
    const csv = [["Order ID", "Date", "Time", ...(admin ? ["Printed by"] : []), "Courier", "Payment", "Reprint"], ...rows.map((p) => [p.no, dmy(p.day), p.time, ...(admin ? [p.by] : []), name(p.courier), PAY[p.pay], p.re ? "Yes" : ""])].map((r) => r.map(q).join(",")).join("\r\n");
    Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })), download: `printed-orders-${a}-to-${b}.csv` }).click();
  };
  const reprint = () => run(async () => {
    try {
      const r = await api<{ labels: Label[] }>({ action: "reprint", id: again!.p.id }), link = await printLabels(r.labels, name);
      setNotice({ text: `Order ${again!.p.no} sent to print again.`, link }); setAgain(null); clear(); setAll(await load(ago(0), ago(0)));
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); }
  });

  if (again) return <><h1>Printed orders</h1><Msg n={notice} /><section className="card"><div className="row between"><div><h2 className="big">Reprint order {again.p.no}</h2><p className="soft">This is counted as a reprint.</p></div><div className="row"><button className="btn" disabled={busy} onClick={() => setAgain(null)}>Back to printed orders</button><button className="btn gold" disabled={busy} onClick={reprint}>{busy ? "Printing…" : "Print label"}</button></div></div><Labels labels={again.label} courier={name} /></section></>;
  return <>
    <div className="row between"><h1>Printed orders</h1><p><strong style={{ fontSize: 20, fontWeight: 600, color: "var(--maroon)" }}>{rows.length - re}</strong> {rows.length - re === 1 ? "order" : "orders"} printed{re > 0 && `, ${many(re, "reprint")}`}</p></div>
    <Msg n={notice} />
    <section className="card" aria-label="Filters"><div className="row">{RANGES.map(([k, l]) => <button key={k} className="chip" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}</div>
      <div className="row end">{range === "custom" && <><label className="lab">From date<input className="in" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label className="lab">To date<input className="in" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label></>}
        <label className="lab">Start time<input className="in" type="time" value={tf} onChange={(e) => setTf(e.target.value)} /></label><label className="lab">End time<input className="in" type="time" value={tt} onChange={(e) => setTt(e.target.value)} /></label>
        <label className="lab" style={{ width: 150 }}>Order ID<input className="in" value={no} placeholder="60281" onChange={(e) => setNo(e.target.value)} /></label>
        <label className="lab" style={{ width: 170 }}>Courier<select className="in" value={cid} onChange={(e) => setCid(Number(e.target.value))}><option value={0}>All couriers</option>{couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {admin && <label className="lab" style={{ width: 170 }}>Printed by<select className="in" value={by} onChange={(e) => setBy(e.target.value)}><option value="">Everyone</option>{[...new Set([...people, ...(by ? [by] : [])])].map((p) => <option key={p}>{p}</option>)}</select></label>}
        <button className="btn" onClick={clear}>Clear filters</button></div></section>
    {admin && <Fold title="Who printed, by date" open={who} onFlip={() => setWho(!who)}><div><table className="cards"><thead><tr><th>Date</th><th>Printed by</th><th className="num">Orders</th><th className="num">Reprints</th><th>Details</th></tr></thead><tbody>{[...sums.values()].sort((x, y) => y.day.localeCompare(x.day) || x.by.localeCompare(y.by)).map((s) => <tr key={s.day + s.by}><th scope="row">{dmy(s.day)}</th><td data-l="Printed by">{s.by}</td><td data-l="Orders" className="num"><strong>{s.n}</strong></td><td data-l="Reprints" className="num">{s.re}</td><td data-l="Details"><button className="link" aria-label={`See orders by ${s.by} on ${dmy(s.day)}`} onClick={() => { setFrom(s.day); setTo(s.day); setRange("custom"); setBy(s.by); }}>See orders</button></td></tr>)}</tbody></table>{!sums.size && <p className="soft" style={{ padding: 14 }}>Nothing printed for these filters.</p>}</div></Fold>}
    <section className="card"><div className="row between"><h2>Printed labels</h2><div className="row"><GroupBy on={group} set={setGroup} /><button className="btn" disabled={!rows.length} onClick={download}>Download list</button></div></div>
      <div className="box">{groups.map(([g, l]) => <div key={g}>{g && <h3 className="group">{g} <span>{many(l.length, "label")}</span></h3>}<table className="cards"><thead><tr><th style={{ width: 64 }}>Done</th><th>Order ID</th><th>Date</th><th>Time</th>{admin && <th>Printed by</th>}<th>Courier</th><th>Payment</th><th>Label</th></tr></thead><tbody>
        {l.map((p) => <tr key={p.id}><td className="pick" style={{ color: "var(--teal)", fontWeight: 600 }}>✓</td><th scope="row">{p.no}{p.re && " (reprint)"}</th><td data-l="Date" className="nw">{dmy(p.day)}</td><td data-l="Time">{p.time}</td>{admin && <td data-l="Printed by">{p.by}</td>}<td data-l="Courier">{name(p.courier)}</td><td data-l="Payment">{PAY[p.pay]}</td><td data-l="Label">{p.address ? <button className="link" aria-label={`Reprint order ${p.no}`} onClick={() => { setNotice(null); setAgain({ p, label: [{ id: String(p.id), no: p.no, courier_id: p.courier, address: p.address! }] }); }}>Reprint</button> : <span className="soft">Over 30 days old</span>}</td></tr>)}</tbody></table></div>)}
        {!groups.length && <p className="empty">{all ? "No labels printed for these filters." : "Loading…"}</p>}</div></section>
  </>;
}
