"use client";
import { useMemo, useRef, useState } from "react";
import { api, apiSteps } from "@/lib/supabase";
import { couriersAllowed, FIELDS, FUL, MAX_FILE, MAX_TYPED, PAY, problems, splitIds, type Address, type Courier, type Ful, type Found, type Label, type Pay, type Skipped } from "@/lib/orders";
import { Belt, errorText, Fold, GroupBy, many, Msg, Parcels, useBusy, clock, dmy, isoDay, type Notice } from "./ui";
import { printLabels, readyText, Strip } from "./Strip";

type Row = Found & { on: boolean };
type Result = { orders: Found[]; already: number; missing: string[]; refused: string[] };
const PAYS: [Pay, string][] = [["paid", "Full amount received"], ["partial", "Some amount still due"], ["cod", "Pay on delivery"], ["pending", "Payment not received"]];
const FULS: [Ful, string][] = [["unfulfilled", "Not sent yet"], ["on_hold", "Stopped in Shopify"], ["in_process", "Work has started"], ["partly", "Some items sent"], ["scheduled", "To be sent later"]];
const flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
const was = (r: Found) => (r.printed ? `Already printed by ${r.printed.by}, ${dmy(isoDay(new Date(r.printed.at)))} ${clock(new Date(r.printed.at))}` : r.ful === "fulfilled" ? "Already fulfilled in Shopify" : "");
const list = (s: Skipped[]) => s.map((x) => `${x.no}: ${x.why}`);

export default function Booking({ couriers, onPrinted }: { couriers: Courier[]; onPrinted: (n: Notice) => void }) {
  const [pay, setPay] = useState<Pay[]>(["paid"]), [ful, setFul] = useState<Ful[]>(["unfulfilled"]);
  const [openA, setOpenA] = useState(true), [openB, setOpenB] = useState(true);
  const [typed, setTyped] = useState(""), [file, setFile] = useState<{ name: string; ids: string[] } | null>(null);
  const [stage, setStage] = useState<"start" | "fetch" | "found" | "preview" | "ready">("start");
  const [step, setStep] = useState({ n: 0, count: 0, manual: false }), [rows, setRows] = useState<Row[]>([]), [info, setInfo] = useState("");
  const [search, setSearch] = useState(""), [group, setGroup] = useState(false), [labels, setLabels] = useState<Label[]>([]), [notice, setNotice] = useState<Notice>(null);
  const [edit, setEdit] = useState<{ id: string; a: Address } | null>(null), dialog = useRef<HTMLDialogElement>(null), { busy, run } = useBusy();
  const name = useMemo(() => { const m = new Map(couriers.map((c) => [c.id, c.name])); return (id: number) => m.get(id) ?? ""; }, [couriers]);

  const ids = file ? file.ids : splitIds(typed), limit = file ? MAX_FILE : MAX_TYPED, tooMany = ids.length > limit;
  const bad = (r: Row) => problems(r.address, r.courier_id);
  const good = rows.filter((r) => !bad(r).length), sel = good.filter((r) => r.on), noCourier = rows.filter((r) => !r.courier_id).length;
  const order = (l: Row[]) => (group ? couriers.flatMap((c) => l.filter((r) => r.courier_id === c.id)) : l);
  const change = (id: string, p: Partial<Row>) => setRows((l) => l.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const auto = (r: Found) => !r.printed && r.ful !== "fulfilled";           // these are never ticked for the user

  const fetchOrders = (body: object, manual: boolean) => run(async () => {
    setNotice(null); setStage("fetch"); setStep({ n: 0, count: 0, manual }); setOpenA(false); setOpenB(false); setSearch("");
    try {
      const r = await apiSteps<Result>(body, (n, count) => setStep((s) => ({ ...s, n, count: count ?? s.count })));
      setRows(r.orders.map((o) => ({ ...o, on: auto(o) })));
      setInfo(manual ? "Found using your order IDs." : r.already ? `${many(r.already, "order")} already printed and left out.` : "None of these were printed before.");
      const l = [...(r.missing.length ? [`Not found in Shopify: ${r.missing.join(", ")}`] : []), ...(r.refused.length ? [`Cancelled or refunded, so not shown: ${r.refused.join(", ")}`] : [])];
      if (l.length) setNotice({ text: "Some order IDs could not be used.", kind: "warn", list: l });
      setStage("found");
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); setStage("start"); setOpenA(!manual); setOpenB(manual); }
  });
  const pickFile = async (f?: File) => {
    if (!f) return;
    setNotice(null);
    try {
      let cells: unknown[];
      if (/\.csv$/i.test(f.name)) cells = (await f.text()).split(/\r?\n/).map((l) => l.split(/[,;\t]/)[0].replace(/^\ufeff|"/g, ""));
      else { const { readSheet } = await import("read-excel-file/browser"); cells = (await readSheet(f)).map((r) => r[0]); }
      const found = splitIds(cells.map((c) => String(c ?? "").trim().replace(/\s+/g, "-")).filter((c) => /\d/.test(c)).join(" "));
      if (!found.length) throw new Error("No order IDs were found in the first column.");
      setFile({ name: f.name, ids: found }); setTyped("");
    } catch (e) { setFile(null); setNotice({ text: e instanceof Error && e.message.startsWith("No order") ? e.message : "That file could not be read. Use .xlsx or .csv, or the sample file.", kind: "bad" }); }
  };
  const send = () => order(sel).map((r) => ({ id: r.id, no: r.no, seen: r.seen, courier_id: r.courier_id, address: r.address, reprint: !!r.printed }));
  const sorted = (l: Label[]) => { const at = new Map(order(sel).map((r, i) => [r.id, i])); return [...l].sort((a, b) => at.get(a.id)! - at.get(b.id)!); };
  const preview = () => { setLabels(order(sel).map((r) => ({ id: r.id, no: r.no, courier_id: r.courier_id!, address: r.address }))); setNotice(null); setStage("preview"); };
  const approve = () => run(async () => {
    try {
      const r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "approve", orders: send() });
      setNotice(r.skipped.length ? { text: "Some orders were left out:", kind: "warn", list: list(r.skipped) } : null);
      if (r.labels.length) { setLabels(sorted(r.labels)); setStage("ready"); } else setStage("found");
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); }
  });
  const print = () => run(async () => {
    try {
      const keep = new Set(labels.map((l) => l.id));
      const r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "print", orders: send().filter((o) => keep.has(o.id)) });
      if (!r.labels.length) { setNotice({ text: "Nothing was printed:", kind: "warn", list: list(r.skipped) }); setStage("found"); return; }
      let link: string | undefined;
      try { link = await printLabels(sorted(r.labels), name); } catch (e) { console.error(e); }
      onPrinted({ text: `${many(r.labels.length, "label")} sent to print and moved here.${link ? "" : " The print window did not open: use Reprint."}${r.skipped.length ? " Not printed:" : ""}`, kind: r.skipped.length || !link ? "warn" : undefined, list: list(r.skipped), link });
      setRows([]); setLabels([]); setNotice(null); setTyped(""); setFile(null); setStage("start"); setOpenA(true); setOpenB(true);
    } catch (e) { setNotice({ text: errorText(e) + " Before trying again, check Printed orders.", kind: "bad" }); }
  });

  const steps = [step.manual ? "Finding your order IDs in Shopify" : "Fetching orders from Shopify", "Reading order IDs and addresses", "Checking which orders are already printed", "Mapping pin codes to couriers", "Getting your list ready"];
  const shown = rows.filter((r) => r.no.toLowerCase().includes(search.trim().toLowerCase())), all = good.length > 0 && good.every((r) => r.on || !auto(r)) && sel.length > 0;
  const groups: [string, Row[]][] = group ? [["No courier yet", shown.filter((r) => !r.courier_id)] as [string, Row[]], ...couriers.map((c): [string, Row[]] => [c.name, shown.filter((r) => r.courier_id === c.id)])].filter((g) => g[1].length) : shown.length ? [["", shown]] : [];
  const top = stage === "start" || stage === "fetch" || stage === "found", off = busy || stage === "fetch";

  return <>
    <h1>Booking</h1>
    <Msg n={notice} />
    {top && <>
      <Fold title="Choose orders" line={openA ? "Paid and unfulfilled orders are ticked for you." : [...pay.map((p) => PAY[p]), ...ful.map((f) => FUL[f])].join(", ")} open={openA} onFlip={() => setOpenA(!openA)}>
        <div className="choose"><div>
          <fieldset><legend>Payment</legend><div className="tiles">{PAYS.map(([k, t]) => <label className="tile" key={k}><input type="checkbox" checked={pay.includes(k)} onChange={() => setPay(flip(pay, k))} /><span><strong>{PAY[k]}</strong><span className="soft">{t}</span></span></label>)}</div></fieldset>
          <fieldset><legend>Order status</legend><div className="tiles">{FULS.map(([k, t]) => <label className="tile" key={k}><input type="checkbox" checked={ful.includes(k)} onChange={() => setFul(flip(ful, k))} /><span><strong>{FUL[k]}</strong><span className="soft">{t}</span></span></label>)}</div></fieldset>
        </div><div className="go"><Parcels /><p>{pay.length && ful.length ? [...pay.map((p) => PAY[p]), ...ful.map((f) => FUL[f])].join(" + ") : "Tick a payment type and an order status"}</p><button className="btn main" disabled={off || !pay.length || !ful.length} onClick={() => fetchOrders({ action: "start", pay, ful }, false)}>Start booking</button></div></div>
      </Fold>
      <Fold title="Fetch orders manually" line="Upload an Excel file, or type the order IDs. Payment and order status are not used here." open={openB} onFlip={() => setOpenB(!openB)}>
        <div className="manual">
          <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickFile(e.dataTransfer.files[0]); }}>
            <strong style={{ fontSize: 16, fontWeight: 600 }}>{file ? file.name : "Upload Excel"}</strong><span className="soft">{file ? many(file.ids.length, "order ID") + " found" : `Order IDs in the first column, up to ${MAX_FILE}`}</span>
            <label className="btn" htmlFor="xl">Choose file</label><input id="xl" className="sr" type="file" accept=".xlsx,.csv" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} /><a href="/sample-order-ids.xlsx" download>Download sample file</a></div>
          <div className="lab"><label className="lab" htmlFor="ids">Order IDs, with spaces or commas</label><textarea id="ids" className="in" rows={3} placeholder="60281, 60285 60288" value={typed} onChange={(e) => { setTyped(e.target.value); setFile(null); }} />
            <div className="row between"><span role="status" className={tooMany ? "" : "soft"} style={tooMany ? { color: "#9c1f0c" } : undefined}>{tooMany ? `${ids.length} order IDs. Only ${limit} are allowed at a time.` : `${ids.length} of ${limit} order IDs`}</span><button className="btn main lg" disabled={off || !ids.length || tooMany} onClick={() => fetchOrders({ action: "find", ids }, true)}>Find orders</button></div></div>
        </div>
      </Fold></>}

    {stage === "fetch" && <section className="card" aria-live="polite">
      <div className="row" style={{ gap: 20 }}><span className="spin" aria-hidden="true" /><div><h2 className="big">{steps[step.n]}…</h2><p className="soft">{step.count ? many(step.count, "order") + " read so far." : "Please keep this page open."}</p></div></div>
      <div className="prog"><i style={{ width: `${(step.n + 1) * 20 - 8}%` }} /></div>
      <div className="row" style={{ gap: 28 }}><ol className="steps">{steps.map((t, i) => <li key={t} className={i < step.n ? "done" : i === step.n ? "now" : ""}><b aria-hidden="true">{i < step.n ? "✓" : i + 1}</b>{t}</li>)}</ol><Belt /></div></section>}

    {stage === "found" && <section className="card">
      <div className="row between"><div><h2 className="big">{many(rows.length, "order")} found</h2><p className="soft">{info}</p></div>
        <div className="row"><input className="in round" aria-label="Filter by order ID" placeholder="Filter by order ID" value={search} onChange={(e) => setSearch(e.target.value)} /><GroupBy on={group} set={setGroup} /><button className="btn" disabled={!good.length} onClick={() => setRows(rows.map((r) => (bad(r).length ? r : { ...r, on: !all && auto(r) })))}>{all ? "Clear all" : "Select all"}</button></div></div>
      {noCourier > 0 && <div className="msg warn row"><label htmlFor="bulk">{many(noCourier, "order")} without a courier. Set one for all of them:</label><select id="bulk" className="in" style={{ width: 180 }} value="" onChange={(e) => { const c = Number(e.target.value); setRows(rows.map((r) => (r.courier_id || !couriersAllowed(r.pay, couriers).some((x) => x.id === c) ? r : { ...r, courier_id: c }))); }}><option value="">Choose courier</option>{couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
      <div className="box tall" tabIndex={0} role="region" aria-label="Orders found">
        {groups.map(([g, l]) => <div key={g}>{g && <h3 className="group">{g} <span>{many(l.length, "order")}</span></h3>}
          <table style={{ minWidth: 1120 }}><thead><tr><th><span className="sr">Select</span></th><th>Order ID</th><th>Name</th><th>Pin code</th><th>Courier</th><th>Address</th><th>Payment</th><th>Check</th></tr></thead><tbody>
            {l.map((r) => { const p = bad(r), a = r.address; return <tr key={r.id} className={p.length ? "bad" : r.printed || r.ful === "fulfilled" ? "again" : ""}>
              <td><input type="checkbox" aria-label={`Select order ${r.no}`} checked={r.on && !p.length} disabled={!!p.length} onChange={(e) => change(r.id, { on: e.target.checked })} /></td><th scope="row">{r.no}</th><td>{a.name}</td><td>{a.zip}</td>
              <td><select aria-label={`Courier for order ${r.no}`} value={r.courier_id ?? ""} onChange={(e) => change(r.id, { courier_id: Number(e.target.value) || null })}><option value="">Choose…</option>{couriersAllowed(r.pay, couriers).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
              <td style={{ minWidth: 260 }}>{[a.address1, a.address2, a.city, a.state].filter(Boolean).join(", ")} <button className="link" aria-label={`Edit address for order ${r.no}`} onClick={() => { setEdit({ id: r.id, a: { ...a } }); dialog.current!.showModal(); }}>Edit</button></td>
              <td>{PAY[r.pay]}{r.pay !== "paid" && r.due > 0 && ` (₹${r.due.toLocaleString("en-IN")} due)`}</td>
              <td style={{ fontWeight: 500, color: p.length ? "#9c1f0c" : r.printed || r.ful === "fulfilled" ? "#6b4a00" : "var(--teal)" }}>{[was(r), ...(p.length ? p : r.printed || r.ful === "fulfilled" ? ["Tick to print again"] : [r.ful === "unfulfilled" ? "Ready" : `Ready. ${FUL[r.ful]}`])].filter(Boolean).join(". ")}</td></tr>; })}
          </tbody></table></div>)}
        {!groups.length && <p style={{ padding: "40px 20px", textAlign: "center" }}>{rows.length ? "No order matches this ID." : "No new orders to print. Change your ticks, or find orders by ID."}</p>}</div>
      <div className="foot"><strong>{many(sel.length, "order")} selected</strong><div className="row" style={{ flex: "1 1 240px" }}>{couriers.map((c) => [c, sel.filter((r) => r.courier_id === c.id).length] as const).filter((x) => x[1]).map(([c, n]) => <span key={c.id}>{c.name} <strong>{n}</strong></span>)}</div>
        <div className="row"><button className="btn lg" disabled={!sel.length || busy} onClick={preview}>View preview</button><button className="btn main lg" disabled={!sel.length || busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button></div></div></section>}

    {(stage === "preview" || stage === "ready") && <section className="card">
      <div className="row between"><div><h2 className="big">{stage === "ready" ? readyText(labels.length) : `Preview of ${many(labels.length, "label")}`}</h2><p className="soft">{stage === "ready" ? "4 × 6 inch thermal labels. They move to Printed orders after you press Print labels." : "Check the names, addresses and couriers before you approve."}</p></div>
        <div className="row"><button className="btn lg" disabled={busy} onClick={() => { setStage("found"); setNotice(null); }}>Back to orders</button>{stage === "preview" ? <button className="btn main lg" disabled={busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button> : <button className="btn gold lg" disabled={busy} onClick={print}>{busy ? "Printing…" : "Print labels"}</button>}</div></div>
      <Strip labels={labels} courier={name} /></section>}

    <dialog ref={dialog} onClose={() => setEdit(null)} aria-labelledby="edit-title">{edit && <form method="dialog" className="stack" onSubmit={() => change(edit.id, { address: Object.fromEntries(Object.entries(edit.a).map(([k, v]) => [k, v.trim().replace(/\s+/g, " ")])) as Address })}>
      <div><h2 id="edit-title">Correct the label</h2><p className="soft">This changes the label only, not Shopify.</p></div>
      <div className="two">{FIELDS.map(([k, l]) => <label key={k} className={"lab" + (k.startsWith("address") ? " wide" : "")}>{l}<input className="in" maxLength={200} value={edit.a[k]} onChange={(e) => setEdit({ ...edit, a: { ...edit.a, [k]: e.target.value } })} /></label>)}</div>
      <div className="row"><button className="btn main">Save</button><button type="button" className="btn" onClick={() => dialog.current!.close()}>Cancel</button></div></form>}</dialog>
  </>;
}
