"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiSteps } from "@/lib/supabase";
import { bookable, couriersAllowed, FIELDS, FUL, MAX_FILE, MAX_TYPED, PAY, problems, splitIds, type Address, type Courier, type Ful, type Found, type Label, type Pay, type Skipped } from "@/lib/orders";
import { stateName } from "@/lib/states";
import { clock, dmy, errorText, Fold, GroupBy, isoDay, many, Modal, Msg, Parcels, useAsk, useBusy, type Notice } from "./ui";
import { Labels, printLabels, readyText } from "./Strip";

type Row = Found & { on: boolean };
type Result = { orders: Found[]; already: number; missing: string[]; refused: string[] };
const PAYS: [Pay, string][] = [["paid", "Full amount received"], ["partial", "Some amount still due"], ["cod", "Pay on delivery"], ["pending", "Not received yet"]];
const FULS: [Ful, string][] = [["unfulfilled", "Not sent yet"], ["on_hold", "Stopped in Shopify"], ["in_process", "Work has started"], ["partly", "Some items sent"], ["scheduled", "To be sent later"]];
const flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
const was = (r: Found) => (r.printed ? `Already printed by ${r.printed.by}, ${dmy(isoDay(new Date(r.printed.at)))} ${clock(new Date(r.printed.at))}` : r.ful === "fulfilled" ? "Already fulfilled in Shopify" : "");
const list = (s: Skipped[]) => s.map((x) => `${x.no}: ${x.why}`);
const fresh = (r: Found) => !r.printed && r.ful !== "fulfilled";           // other orders are never ticked for the user

export default function Booking({ couriers: everyCourier, onPrinted }: { couriers: Courier[]; onPrinted: (n: Notice) => void }) {
  const couriers = useMemo(() => bookable(everyCourier), [everyCourier]), [hand, setHand] = useState<Row[]>([]), [openA, setOpenA] = useState(true), [openB, setOpenB] = useState(true);
  const [pay, setPay] = useState<Pay[]>(["paid"]), [ful, setFul] = useState<Ful[]>(["unfulfilled"]), [typed, setTyped] = useState(""), [file, setFile] = useState<{ name: string; ids: string[] } | null>(null), [fileBad, setFileBad] = useState("");
  const [stage, setStage] = useState<"start" | "fetch" | "found" | "preview" | "ready">("start"), [step, setStep] = useState({ n: 0, count: 0, manual: false });
  const [rows, setRows] = useState<Row[]>([]), [info, setInfo] = useState(""), [search, setSearch] = useState(""), [group, setGroup] = useState(false), [labels, setLabels] = useState<Label[]>([]), [notice, setNotice] = useState<Notice>(null);
  const [edit, setEdit] = useState<{ id: string; a: Address } | null>(null), editBox = useRef<HTMLDialogElement>(null), chooseBox = useRef<HTMLDialogElement>(null), manualBox = useRef<HTMLDialogElement>(null), pickBox = useRef<HTMLDialogElement>(null);
  const [ask, askBox] = useAsk(), { busy, run } = useBusy();
  const name = useMemo(() => { const m = new Map(everyCourier.map((c) => [c.id, c.name])); return (id: number) => m.get(id) ?? ""; }, [everyCourier]);
  useEffect(() => { if (!rows.length) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", f); return () => removeEventListener("beforeunload", f); }, [rows.length]);

  const ids = file ? file.ids : splitIds(typed), limit = file ? MAX_FILE : MAX_TYPED, tooMany = ids.length > limit;
  const bad = (r: Row) => problems(r.address, r.courier_id), sel = rows.filter((r) => r.on), ready = sel.filter((r) => !bad(r).length);
  const order = (l: Row[]) => (group ? couriers.flatMap((c) => l.filter((r) => r.courier_id === c.id)) : l);
  const update = (test: (r: Row) => boolean, p: Partial<Row>) => setRows((l) => l.map((r) => (test(r) ? { ...r, ...p } : r)));
  const only = (test: (r: Row) => boolean) => setRows((l) => l.map((r) => ({ ...r, on: test(r) })));
  const kinds = (l: Row[]) => couriers.map((c) => ({ c, n: l.filter((r) => r.courier_id === c.id).length })).filter((k) => k.n);

  // ---- fetching ----
  const fetchOrders = async (body: object, manual: boolean, box: React.RefObject<HTMLDialogElement | null>) => {
    if (rows.length + hand.length && !(await ask({ title: "Replace the orders on screen?", text: `${many(rows.length + hand.length, "order")} on screen will be cleared, along with the couriers and address changes you made. Printed orders are not affected.`, buttons: [["", "Keep them"], ["yes", "Clear and fetch"]] }))) return;
    box.current?.close();
    await run(async () => {
      setNotice(null); setRows([]); setHand([]); setLabels([]); setSearch(""); setStep({ n: 0, count: 0, manual }); setStage("fetch");
      try {
        const r = await apiSteps<Result>(body, (n, count) => setStep((s) => ({ ...s, n, count: count ?? s.count })));
        setRows(r.orders.filter((o) => !o.manual).map((o) => ({ ...o, on: fresh(o) })));
        setHand(r.orders.filter((o) => o.manual).map((o) => ({ ...o, on: false })));
        setInfo(manual ? "Found using your order IDs." : r.already ? `${many(r.already, "order")} already printed or booked, so left out.` : "None of these were printed before.");
        const l = [...(r.missing.length ? [`Not found in Shopify: ${r.missing.join(", ")}`] : []), ...(r.refused.length ? [`Cancelled or refunded, so not shown: ${r.refused.join(", ")}`] : [])];
        if (l.length) setNotice({ text: "Some order IDs could not be used.", kind: "warn", list: l });
        setStage("found");
      } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); setStage("start"); }
    });
  };
  const pickFile = async (f?: File) => {
    if (!f) return;
    setFileBad("");
    try {
      let cells: unknown[];
      if (/\.csv$/i.test(f.name)) cells = (await f.text()).split(/\r?\n/).map((l) => l.split(/[,;\t]/)[0].replace(/^\ufeff|"/g, ""));
      else { const { readSheet } = await import("read-excel-file/browser"); cells = (await readSheet(f)).map((r) => r[0]); }
      const found = splitIds(cells.map((c) => String(c ?? "").trim().replace(/\s+/g, "-")).filter((c) => /\d/.test(c)).join(" "));
      if (!found.length) return setFileBad("No order IDs were found in the first column.");
      setFile({ name: f.name, ids: found }); setTyped("");
    } catch { setFile(null); setFileBad("That file could not be read. Use .xlsx or .csv, or the sample file."); }
  };

  // ---- couriers: select orders first, then set, change or remove ----
  const openPicker = async () => {
    const k = kinds(sel);
    if (k.length > 1) {
      const v = await ask({ title: "These orders have different couriers", text: `You selected ${k.map((x) => `${x.c.name} (${x.n})`).join(", ")}. Select orders with one courier only, then change it. Which ones do you want to keep selected?`, buttons: [["", "Cancel"], ...k.map((x): [string, string] => [String(x.c.id), `Only ${x.c.name}`])] });
      if (v) only((r) => r.on && r.courier_id === Number(v));
      return;
    }
    pickBox.current!.showModal();
  };
  const setCourier = async (c: Courier) => {
    pickBox.current!.close();
    const change = sel.filter((r) => r.courier_id && r.courier_id !== c.id), from = change[0] && name(change[0].courier_id!);
    if (change.length && !(await ask({ title: `Change ${from} to ${c.name}?`, text: `${many(change.length, "order")} will change from ${from} to ${c.name}.${sel.length > change.length ? ` ${many(sel.length - change.length, "order")} without a courier will also get ${c.name}.` : ""}`, buttons: [["", "Cancel"], ["yes", "Change courier"]] }))) return;
    update((r) => r.on, { courier_id: c.id });
  };
  const removeCourier = async (l: Row[], title: string) => {
    const n = l.filter((r) => r.courier_id).length, keep = new Set(l.map((r) => r.id));
    if (await ask({ title, text: `${many(n, "order")} will have no courier until you set one again.`, list: kinds(l).map((k) => `${k.c.name}: ${k.n}`), buttons: [["", "Cancel"], ["yes", "Remove courier"]] })) update((r) => keep.has(r.id), { courier_id: null });
  };
  const unpaid = sel.filter((r) => r.pay !== "paid").length;

  // ---- orders booked by hand ----
  const tick = (test: (r: Row) => boolean, on: boolean) => setHand((l) => l.map((r) => (test(r) && !r.booked ? { ...r, on } : r)));
  const toMark = hand.filter((r) => r.on && !r.booked), open = hand.filter((r) => !r.booked);
  const mark = async () => {
    if (!(await ask({ title: `Mark ${many(toMark.length, "order")} as booked manually?`, text: "They will not come up in the next booking. You can undo this by finding the order ID with Fetch orders manually.", list: toMark.map((r) => r.no), buttons: [["", "Cancel"], ["yes", "Mark as booked"]] }))) return;
    await run(async () => { try { const r = await api<{ done: string[] }>({ action: "mark_manual", ids: toMark.map((x) => x.id) }); setHand((l) => l.filter((x) => !r.done.includes(x.id))); setNotice({ text: `${many(r.done.length, "order")} marked as booked manually.` }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); } scrollTo(0, 0); });
  };
  const undo = (r: Row) => run(async () => { try { await api({ action: "undo_manual", id: r.id }); setHand((l) => l.map((x) => (x.id === r.id ? { ...x, booked: null } : x))); setNotice({ text: `Order ${r.no} is open again.` }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); scrollTo(0, 0); } });
  const copyIds = () => navigator.clipboard.writeText(open.map((r) => r.no).join(", ")).then(() => setNotice({ text: "Order IDs copied." }), () => ask({ title: "Copy these order IDs", text: open.map((r) => r.no).join(", "), buttons: [["", "Close"]] }));

  // ---- labels ----
  const sure = async () => {                         // stops when a selected order is not ready
    const not = sel.filter((r) => bad(r).length);
    if (!not.length) return ready;
    const l = not.map((r) => `${r.no}: ${bad(r).join(". ")}`);
    if (!ready.length) { await ask({ title: "The selected orders are not ready", text: "Fix these first:", list: l, buttons: [["", "OK"]] }); return null; }
    if (!(await ask({ title: `${many(not.length, "order")} not ready`, text: `Continue with the other ${ready.length}? These will be unselected:`, list: l, buttons: [["", "Go back"], ["yes", `Continue with ${ready.length}`]] }))) return null;
    update((r) => not.includes(r), { on: false });
    return ready;
  };
  const send = (l: Row[]) => order(l).map((r) => ({ id: r.id, no: r.no, seen: r.seen, courier_id: r.courier_id, address: r.address, reprint: !!r.printed }));
  const sorted = (l: Label[]) => { const at = new Map(order(rows).map((r, i) => [r.id, i])); return [...l].sort((a, b) => at.get(a.id)! - at.get(b.id)!); };
  const preview = async () => { const l = await sure(); if (l) { setLabels(order(l).map((r) => ({ id: r.id, no: r.no, courier_id: r.courier_id!, address: r.address }))); setNotice(null); setStage("preview"); scrollTo(0, 0); } };
  const approve = async () => { const l = await sure(); if (l) await run(async () => {
    try {
      const r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "approve", orders: send(l) });
      setNotice(r.skipped.length ? { text: "Some orders were left out:", kind: "warn", list: list(r.skipped) } : null);
      if (r.labels.length) { setLabels(sorted(r.labels)); setStage("ready"); } else setStage("found");
      scrollTo(0, 0);
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); scrollTo(0, 0); }
  }); };
  const print = async () => {
    if (!(await ask({ title: `Print ${many(labels.length, "label")}?`, text: "They will be marked as printed and moved to Printed orders. In the print window, use 4 × 6 paper and 100% size.", buttons: [["", "Cancel"], ["yes", "Print labels"]] }))) return;
    await run(async () => {
      try {
        const keep = new Set(labels.map((l) => l.id)), r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "print", orders: send(rows.filter((x) => keep.has(x.id))) });
        if (!r.labels.length) { setNotice({ text: "Nothing was printed:", kind: "warn", list: list(r.skipped) }); setStage("found"); return; }
        let link: string | undefined;
        try { link = await printLabels(sorted(r.labels), name); } catch (e) { console.error(e); }
        const done = new Set(r.labels.map((l) => l.id)), left = rows.filter((x) => !done.has(x.id));
        onPrinted({ text: `${many(r.labels.length, "label")} sent to print and moved here.${left.length ? ` ${many(left.length, "order")} still on the Booking page.` : ""}${link ? "" : " The print window did not open: use Reprint."}${r.skipped.length ? " Not printed:" : ""}`, kind: r.skipped.length || !link ? "warn" : undefined, list: list(r.skipped), link });
        setRows(left); setLabels([]); setNotice(null); setTyped(""); setFile(null); setStage(left.length || hand.length ? "found" : "start");
      } catch (e) { setNotice({ text: errorText(e) + " Before trying again, check Printed orders.", kind: "bad" }); scrollTo(0, 0); }
    });
  };

  const steps = [step.manual ? "Finding your order IDs in Shopify" : "Fetching orders from Shopify", "Reading order IDs and addresses", "Checking which orders are already printed", "Mapping pin codes to couriers", "Getting your list ready"];
  const shown = rows.filter((r) => r.no.toLowerCase().includes(search.trim().toLowerCase())), all = shown.length > 0 && shown.every((r) => r.on);
  const groups: [string, Row[]][] = group ? [["No courier yet", shown.filter((r) => !r.courier_id)] as [string, Row[]], ...couriers.map((c): [string, Row[]] => [c.name, shown.filter((r) => r.courier_id === c.id)])].filter((g) => g[1].length) : shown.length ? [["", shown]] : [];
  const none = rows.filter((r) => !r.courier_id).length, off = busy || stage === "fetch", same = (test: (r: Row) => boolean) => sel.length > 0 && rows.every((r) => r.on === test(r));

  const words = pay.length && ful.length ? [...pay.map((p) => PAY[p]), ...ful.map((f) => FUL[f])].join(" + ") : "Tick a payment type and an order status";
  const choose = <div className="choose"><div className="opts">
    <fieldset><legend>Payment</legend><div className="tiles">{PAYS.map(([k, t]) => <label className="tile" key={k}><input type="checkbox" checked={pay.includes(k)} onChange={() => setPay(flip(pay, k))} /><span><strong>{PAY[k]}</strong><small>{t}</small></span></label>)}</div></fieldset>
    <fieldset><legend>Order status</legend><div className="tiles">{FULS.map(([k, t]) => <label className="tile" key={k}><input type="checkbox" checked={ful.includes(k)} onChange={() => setFul(flip(ful, k))} /><span><strong>{FUL[k]}</strong><small>{t}</small></span></label>)}</div></fieldset></div>
    <div className="go"><Parcels /><p>{words}</p><button className="btn main" disabled={off || !pay.length || !ful.length} onClick={() => fetchOrders({ action: "start", pay, ful }, false, chooseBox)}>Start booking</button></div></div>;
  const manual = <div className="manual">
    <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickFile(e.dataTransfer.files[0]); }}><strong>{file ? file.name : "Upload Excel"}</strong><small>{file ? many(file.ids.length, "order ID") + " found" : `One order ID in each row, up to ${MAX_FILE}`}</small><label className="btn" htmlFor="xl">Choose file</label><input id="xl" className="sr" type="file" accept=".xlsx,.csv" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} /><a href="/sample-order-ids.xlsx" download>Download sample file</a></div>
    <div className="typed"><label className="lab">Order IDs, with spaces or commas<textarea id="ids" className="in" rows={3} placeholder="60281, 60285 60288" value={typed} onChange={(e) => { setTyped(e.target.value); setFile(null); setFileBad(""); }} /></label>
      {fileBad && <Msg n={{ text: fileBad, kind: "bad" }} />}
      <div className="row between"><small role="status" style={tooMany ? { color: "#8a1a09" } : undefined}>{tooMany ? `${ids.length} order IDs. Only ${limit} are allowed at a time.` : `${ids.length} of ${limit} order IDs`}</small><button className="btn main" disabled={off || !ids.length || tooMany} onClick={() => fetchOrders({ action: "find", ids }, true, manualBox)}>Find orders</button></div></div></div>;
  const landing = stage === "start", MANUAL = "Upload an Excel file, or type the order IDs. Payment and order status are not used here.";

  return <>
    <div className="row between"><h1>Booking</h1><div className="row" hidden={landing}><button className="btn main" disabled={off} onClick={() => chooseBox.current!.showModal()}>Choose orders</button><button className="btn" disabled={off} onClick={() => manualBox.current!.showModal()}>Fetch orders manually</button></div></div>
    <Msg n={notice} />

    {landing && <><Fold title="Choose orders" line="Paid and unfulfilled orders are ticked for you." open={openA} onFlip={() => setOpenA(!openA)}>{choose}</Fold><Fold title="Fetch orders manually" line={MANUAL} open={openB} onFlip={() => setOpenB(!openB)}>{manual}</Fold></>}
    {stage === "fetch" && <section className="card" aria-live="polite"><div className="row" style={{ flexWrap: "nowrap" }}><span className="spin" aria-hidden="true" /><div><h2>{steps[step.n]}…</h2><p className="soft">{step.count ? many(step.count, "order") + " read so far." : "Please keep this page open."}</p></div></div>
      <div className="prog"><i style={{ width: `${(step.n + 1) * 20 - 8}%` }} /></div><ol className="steps">{steps.map((t, i) => <li key={t} className={i < step.n ? "done" : i === step.n ? "now" : ""}><b aria-hidden="true">{i < step.n ? "✓" : i + 1}</b>{t}</li>)}</ol></section>}

    {stage === "found" && <>
      <div className="row between"><div><h2 className="big">{many(rows.length, "order")} found</h2><p className="soft">{info}</p></div><div className="row"><input className="in" style={{ width: 170 }} aria-label="Filter by order ID" placeholder="Filter by order ID" value={search} onChange={(e) => setSearch(e.target.value)} /><GroupBy on={group} set={setGroup} /></div></div>
      <section className="tools" aria-label="Select orders and set couriers">
        <div className="row"><label className="chip"><input type="checkbox" checked={all} disabled={!shown.length} onChange={() => { const s = new Set(shown.map((r) => r.id)); update((r) => s.has(r.id), { on: !all }); }} />{search.trim() ? "Select shown" : "Select all"}</label>
          {none > 0 && <button className="chip" aria-pressed={same((r) => !r.courier_id)} onClick={() => only((r) => !r.courier_id)}>No courier {none}</button>}
          {kinds(rows).map(({ c, n }) => <button key={c.id} className="chip" aria-pressed={same((r) => r.courier_id === c.id)} onClick={() => only((r) => r.courier_id === c.id)}>{c.name} {n}</button>)}</div>
        <div className="row"><strong style={{ fontWeight: 600 }} role="status">{sel.length} selected</strong><button className="btn main" disabled={!sel.length} onClick={openPicker}>{kinds(sel).length ? "Change courier" : "Set courier"}</button><button className="btn" disabled={!sel.some((r) => r.courier_id)} onClick={() => removeCourier(sel, "Remove courier from the selected orders?")}>Remove from selected</button><button className="btn" disabled={none === rows.length} onClick={() => removeCourier(rows, "Clear the courier for all orders?")}>Clear for all</button></div>
      </section>
      <div className="box">
        {groups.map(([g, l]) => <div key={g}>{g && <h3 className="group">{g} <span>{many(l.length, "order")}</span></h3>}
          <table className="cards"><thead><tr><th style={{ width: 42 }}><span className="sr">Select</span></th><th>Order ID</th><th>Name</th><th>State</th><th>Courier</th><th style={{ width: "28%" }}>Address</th><th>Payment</th><th style={{ width: "17%" }}>Check</th></tr></thead><tbody>
            {l.map((r) => { const p = bad(r), a = r.address, w = was(r); return <tr key={r.id} className={w ? "again" : r.on ? "on" : ""}>
              <td className="pick"><input type="checkbox" aria-label={`Select order ${r.no}`} checked={r.on} onChange={(e) => update((x) => x.id === r.id, { on: e.target.checked })} /></td><th scope="row">{r.no}</th><td data-l="Name">{a.name || "Missing"}</td>
              <td data-l="State">{stateName(a) || "Missing"}</td>
              <td data-l="Courier">{r.courier_id ? <span className="tag">{name(r.courier_id)}</span> : <span className="tag none">Not set</span>}</td>
              <td data-l="Address"><span>{[a.address1, a.address2, a.city].filter(Boolean).join(", ")} <strong style={{ fontWeight: 600 }}>{a.zip}</strong> <button className="link" aria-label={`Edit address for order ${r.no}`} onClick={() => { setEdit({ id: r.id, a: { ...a } }); editBox.current!.showModal(); }}>Edit</button></span></td>
              <td data-l="Payment">{PAY[r.pay]}{r.pay !== "paid" && r.due > 0 && ` (₹${r.due.toLocaleString("en-IN")} due)`}</td>
              <td data-l="Check" style={{ color: p.length ? "#8a1a09" : w ? "#6b4a00" : "var(--teal)" }}><span>{[w, ...(p.length ? p : w ? ["Tick to print again"] : [r.ful === "unfulfilled" ? "Ready" : `Ready. ${FUL[r.ful]}`])].filter(Boolean).join(". ")}</span></td></tr>; })}
          </tbody></table></div>)}
        {!groups.length && <div className="empty">{rows.length ? "No order matches this ID." : hand.length ? "No orders to print here. See the list below." : "No new orders to print. Choose other options, or fetch orders by ID."}</div>}</div>
      {rows.length > 0 && <div className="foot"><strong>{many(sel.length, "order")} selected, {ready.length} ready</strong><div className="row"><button className="btn" disabled={!sel.length || busy} onClick={preview}>View preview</button><button className="btn main" disabled={!sel.length || busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button></div></div>}
      {hand.length > 0 && <section className="card" aria-label="Book manually"><div className="row between"><div><h2 className="big">Book manually: {many(open.length, "order")}</h2><p className="soft">These are not counted above and get no label here. Book them yourself, then mark them.</p></div>
        <div className="row"><button className="btn" disabled={!open.length} onClick={copyIds}>Copy order IDs</button><button className="btn main" disabled={!toMark.length || busy} onClick={mark}>Mark as booked{toMark.length ? ` (${toMark.length})` : ""}</button></div></div>
        <div className="box"><table className="cards"><thead><tr><th style={{ width: 48 }}><input type="checkbox" aria-label="Select all orders to book manually" checked={open.length > 0 && open.every((r) => r.on)} disabled={!open.length} onChange={(e) => tick(() => true, e.target.checked)} /></th><th>Order ID</th><th>Name</th><th>State</th><th>Pin code</th><th>Payment</th><th>Why</th></tr></thead><tbody>{hand.map((r) => <tr key={r.id} className={r.booked ? "again" : r.on ? "on" : ""}>
          <td className="pick"><input type="checkbox" aria-label={`Select order ${r.no}`} checked={r.on} disabled={!!r.booked} onChange={(e) => tick((x) => x.id === r.id, e.target.checked)} /></td><th scope="row">{r.no}</th><td data-l="Name">{r.address.name || "Missing"}</td><td data-l="State">{stateName(r.address) || "Missing"}</td><td data-l="Pin code">{r.address.zip || "Missing"}</td><td data-l="Payment">{PAY[r.pay]}{r.pay !== "paid" && r.due > 0 && ` (₹${r.due.toLocaleString("en-IN")} due)`}</td>
          <td data-l="Why"><span>{r.printed ? was(r) : r.booked ? <>Booked manually by {r.booked.by}, {dmy(isoDay(new Date(r.booked.at)))} <button className="link" disabled={busy} onClick={() => undo(r)}>Undo</button></> : r.manual}</span></td></tr>)}</tbody></table></div></section>}</>}

    {(stage === "preview" || stage === "ready") && <>
      <div className="tools"><div className="row between"><div><h2 className="big">{stage === "ready" ? readyText(labels.length) : `Preview of ${many(labels.length, "label")}`}</h2><p className="soft">{stage === "ready" ? "4 × 6 inch thermal labels. They move to Printed orders after you print." : "Check the names, addresses and couriers before you approve."}</p></div>
        <div className="row"><button className="btn" disabled={busy} onClick={() => { setStage("found"); setNotice(null); }}>Back to orders</button>{stage === "preview" ? <button className="btn main" disabled={busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button> : <button className="btn gold" disabled={busy} onClick={print}>{busy ? "Printing…" : "Print labels"}</button>}</div></div></div>
      <Labels labels={labels} courier={name} /></>}

    <Modal box={chooseBox} title="Choose orders" line="Paid and unfulfilled orders are ticked for you.">{!landing && choose}</Modal>
    <Modal box={manualBox} title="Fetch orders manually" line={MANUAL}>{!landing && manual}</Modal>
    <Modal box={pickBox} title={`Courier for ${many(sel.length, "order")}`} line={kinds(sel)[0] ? `Now: ${kinds(sel)[0].c.name}` : "None set yet"}>
      {unpaid > 0 && <div className="msg warn">{many(unpaid, "selected order")} {unpaid === 1 ? "is" : "are"} COD, partially paid or payment pending, so only Blue Dart and Delhivery can be used.{unpaid < sel.length && <> <button className="link" onClick={() => update((r) => r.pay !== "paid", { on: false })}>Unselect {unpaid === 1 ? "it" : "them"}</button></>}</div>}
      <div className="picks">{couriers.map((c) => <button key={c.id} className="btn" disabled={unpaid > 0 && !couriersAllowed("cod", couriers).includes(c)} onClick={() => setCourier(c)}>{c.name}</button>)}</div></Modal>
    <dialog ref={editBox} onClose={() => setEdit(null)} aria-labelledby="edit-title">{edit && <form method="dialog" className="stack" onSubmit={() => update((r) => r.id === edit.id, { address: Object.fromEntries(Object.entries(edit.a).map(([k, v]) => [k, v.trim().replace(/\s+/g, " ")])) as Address })}>
      <div><h2 id="edit-title" className="big">Correct the label</h2><p className="soft">This changes the label only, not Shopify.</p></div>
      <div className="two">{FIELDS.map(([k, l]) => <label key={k} className={"lab" + (k.startsWith("address") ? " wide" : "")}>{l}<input className="in" maxLength={200} value={edit.a[k]} onChange={(e) => setEdit({ ...edit, a: { ...edit.a, [k]: e.target.value } })} /></label>)}</div>
      <div className="acts"><button type="button" className="btn" onClick={() => editBox.current!.close()}>Cancel</button><button className="btn main">Save</button></div></form>}</dialog>
    {askBox}
  </>;
}
