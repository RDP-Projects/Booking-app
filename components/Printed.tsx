"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, supabase } from "@/lib/supabase";
import { PAY, type Address, type Courier, type Label, type Pay } from "@/lib/orders";
import { active, matches, Table, Tabs, type Col, type Filters } from "./Table";
import { stateName } from "@/lib/states";
import { clock, dmy, errorText, GroupBy, isoDay, many, Msg, useBusy, type Notice } from "./ui";
import { Labels, printLabels } from "./Strip";

type P = { id: number; no: string; day: string; time: string; by: string; courier: number; pay: Pay; re: boolean; over: boolean; address: Address | null };
const RANGES = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["custom", "Custom dates"]] as const;
const ago = (n: number) => isoDay(new Date(Date.now() - n * 864e5));

async function load(from: string, to: string) {
  const out: P[] = [];
  for (let i = 0; ; i += 1000) {
    const read = (extra: string) => supabase.from("printed_orders").select("id,order_no,courier_id,payment,is_reprint,address," + extra + "print_batches!inner(created_at,print_date,staff(name))").gte("print_batches.print_date", from).lte("print_batches.print_date", to).order("id", { ascending: false }).range(i, i + 999);
    let { data, error } = await read("is_override,");
    if (error?.code === "42703") ({ data, error } = await read(""));   // until 5-override.sql is run
    if (error) throw new Error("The printed list could not be loaded. Please try again.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of data as any[]) out.push({ id: r.id, no: r.order_no, day: r.print_batches.print_date, time: clock(new Date(r.print_batches.created_at)), by: r.print_batches.staff?.name ?? "", courier: r.courier_id, pay: r.payment, re: r.is_reprint, over: !!r.is_override, address: r.address });
    if (data!.length < 1000) return out;
  }
}
export default function Printed({ admin, couriers, version, q, notice, setNotice }: { q: string; admin: boolean; couriers: Courier[]; version: number; notice: Notice; setNotice: (n: Notice) => void }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>("today"), [from, setFrom] = useState(ago(0)), [to, setTo] = useState(ago(0));
  const [tf, setTf] = useState(""), [tt, setTt] = useState(""), [f, setF] = useState<Filters>({}), [wf, setWf] = useState<Filters>({}), [group, setGroup] = useState(false), [tab, setTab] = useState("labels");
  const [all, setAll] = useState<P[] | null>(null), [again, setAgain] = useState<{ p: P; label: Label[] } | null>(null), { busy, run } = useBusy();
  const name = useMemo(() => { const m = new Map(couriers.map((c) => [c.id, c.name])); return (id: number) => m.get(id) ?? ""; }, [couriers]);
  const [a, b] = range === "today" ? [ago(0), ago(0)] : range === "yesterday" ? [ago(1), ago(1)] : range === "week" ? [ago(6), ago(0)] : [from, to];
  const clear = useCallback(() => { setRange("today"); setTf(""); setTt(""); setF({}); setWf({}); }, []);
  useEffect(() => { if (version) clear(); }, [version, clear]);
  useEffect(() => { let on = true; if (!a || !b) return; load(a, b).then((r) => { if (on) setAll(r); }, (e) => { if (on) { setAll([]); setNotice({ text: errorText(e), kind: "bad" }); } }); return () => { on = false; }; }, [a, b, version, setNotice]);

  const every = (all ?? []).filter((p) => (!tf || p.time >= tf) && (!tt || p.time <= tt));
  const look = (p: P) => run(async () => { try { const r = await api<{ labels: Label[] }>({ action: "reprint", id: p.id, look: true }); setNotice(null); setAgain({ p, label: r.labels }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); } });
  const reprintButton = (p: P) => <button className="link" disabled={busy} aria-label={`Reprint order ${p.no}`} onClick={() => look(p)}>Reprint</button>;
  const cols: Col<P>[] = [
    { key: "no", label: "Order ID", width: "11%", text: (p) => p.no + (p.over ? " (O)" : ""), cell: (p) => <>{p.no}{p.over && <span className="over" title="The courier was overridden"> (O)</span>}</> },
    { key: "name", label: "Name", width: "16%", text: (p) => p.address?.name ?? "Cleared" },
    { key: "state", label: "State", width: "13%", pick: true, text: (p) => (p.address && stateName(p.address)) || "Cleared" },
    { key: "day", label: "Date", width: "11%", pick: true, text: (p) => dmy(p.day) },
    { key: "time", label: "Time", width: "8%", text: (p) => p.time },
    ...(admin ? [{ key: "by", label: "Printed by", width: "12%", pick: true, text: (p: P) => p.by }] : []),
    { key: "courier", label: "Courier", width: "11%", pick: true, text: (p) => name(p.courier), cell: (p) => <span className="tag">{name(p.courier)}</span> },
    { key: "kind", label: "Type", width: "9%", pick: true, text: (p) => (p.re ? "Reprint" : "First print") },
    { key: "again", label: "Label", width: "9%", plain: true, text: () => "", cell: reprintButton },
  ];
  const rows = every.filter((p) => matches(cols, f, q, p)), re = rows.filter((p) => p.re).length, over = rows.filter((p) => p.over).length;
  const sums = new Map<string, { id: string; day: string; by: string; n: number; re: number }>();
  for (const p of every) { const k = p.day + p.by, s = sums.get(k) ?? { id: k, day: p.day, by: p.by, n: 0, re: 0 }; if (p.re) s.re++; else s.n++; sums.set(k, s); }
  type S = { id: string; day: string; by: string; n: number; re: number };
  const people = [...sums.values()].sort((x, y) => y.day.localeCompare(x.day) || x.by.localeCompare(y.by));
  const whoCols: Col<S>[] = [
    { key: "day", label: "Date", width: "24%", pick: true, text: (s) => dmy(s.day) }, { key: "by", label: "Printed by", width: "30%", pick: true, text: (s) => s.by },
    { key: "n", label: "Orders", width: "14%", num: true, plain: true, text: (s) => String(s.n) }, { key: "re", label: "Reprints", width: "14%", num: true, plain: true, text: (s) => String(s.re) },
    { key: "see", label: "Details", width: "18%", plain: true, text: () => "", cell: (s) => <button className="link" aria-label={`See orders by ${s.by} on ${dmy(s.day)}`} onClick={() => { setF({ day: dmy(s.day), by: s.by }); setTab("labels"); }}>See orders</button> },
  ];
  const whoShown = people.filter((s) => matches(whoCols, wf, q, s));
  const download = () => {
    const q = (v: string) => `"${(/^[=+\-@]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
    const csv = [["Order ID", "Date", "Time", ...(admin ? ["Printed by"] : []), "Courier", "Override", "Payment", "Reprint"], ...rows.map((p) => [p.no, dmy(p.day), p.time, ...(admin ? [p.by] : []), name(p.courier), p.over ? "Yes" : "", PAY[p.pay], p.re ? "Yes" : ""])].map((r) => r.map(q).join(",")).join("\r\n");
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
    <div className="row between"><h1>Printed orders</h1><p role="status"><strong>{active(f) || q.trim() ? `${rows.length} of ${every.length}` : every.length}</strong> labels: {many(rows.length - re, "order")}{re > 0 && `, ${many(re, "reprint")}`}{over > 0 && `, ${many(over, "override")} (O)`}</p></div>
    <Msg n={notice} close={() => setNotice(null)} />
    <div className="fill">
      <section className="tools" aria-label="Dates and times"><div className="row between"><div className="row">{RANGES.map(([k, l]) => <button key={k} className="chip" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}</div>
        <div className="row">{range === "custom" && <><label className="side">From<input className="in" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label className="side">To<input className="in" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label></>}
          <label className="side">Start time<input className="in" type="time" value={tf} onChange={(e) => setTf(e.target.value)} /></label><label className="side">End time<input className="in" type="time" value={tt} onChange={(e) => setTt(e.target.value)} /></label><button className="btn" onClick={clear}>Clear</button></div></div></section>
      <div className="row between">{admin ? <Tabs at={tab} set={setTab} list={[["labels", "Printed labels", every.length], ["who", "Who printed", people.length]]} /> : <h2>Printed labels</h2>}{tab === "labels" && <div className="row"><GroupBy on={group} set={setGroup} /><button className="btn" disabled={!rows.length} onClick={download}>Download list</button></div>}</div>
      {tab === "who" && admin ? <Table label="Who printed, by date" cols={whoCols} rows={people} shown={whoShown} f={wf} q={q} setF={setWf} empty={<p>Nothing printed for these dates.</p>} />
        : <Table label="Printed labels" cols={cols} rows={every} shown={rows} f={f} q={q} setF={setF} groupBy={group ? (p) => name(p.courier) : undefined} groups={couriers.map((c) => c.name)} empty={<p>{all ? (every.length ? "No labels match." : "No labels printed for these dates.") : "Loading…"}</p>} />}
    </div>
  </>;
}
