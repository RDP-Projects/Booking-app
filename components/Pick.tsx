"use client";
import { useId, useRef, useState } from "react";

// The one dropdown used everywhere. It opens above the page, so a table can never cut it off.
export type Option = { value: string; label: string; count?: number };
const SEARCH_FROM = 8;   // long lists get their own search box
export function Pick({ label, value, options, onChange, slim, set }: { label: string; value: string; options: Option[]; onChange: (v: string) => void; slim?: boolean; set?: boolean }) {
  const id = useId(), btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null), stop = useRef(() => {});
  const [open, setOpen] = useState(false), [q, setQ] = useState(""), [at, setAt] = useState(0);
  const long = options.length > SEARCH_FROM, list = options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase())), now = options.find((o) => o.value === value);
  const place = () => {
    const b = btn.current!.getBoundingClientRect(), p = pop.current!, w = Math.min(Math.max(b.width, 210), innerWidth - 16), below = innerHeight - b.bottom - 14, above = b.top - 14, up = below < 260 && above > below;
    Object.assign(p.style, { width: `${w}px`, left: `${Math.max(8, Math.min(b.left, innerWidth - w - 8))}px`, maxHeight: `${Math.min(380, up ? above : below)}px`, top: up ? "auto" : `${b.bottom + 6}px`, bottom: up ? `${innerHeight - b.top + 6}px` : "auto" });
  };
  const toggled = (on: boolean) => {
    setOpen(on);
    stop.current(); stop.current = () => {};
    if (!on) return;
    (pop.current!.querySelector<HTMLElement>("input") ?? pop.current!.querySelector<HTMLElement>("[role=listbox]"))?.focus({ preventScroll: true });
    pop.current!.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    const away = (e: Event) => { if (!(e.target instanceof Node && pop.current?.contains(e.target))) pop.current?.hidePopover(); }, size = () => pop.current?.hidePopover();
    addEventListener("scroll", away, true); addEventListener("resize", size);
    stop.current = () => { removeEventListener("scroll", away, true); removeEventListener("resize", size); };
  };
  const choose = (v: string) => { pop.current!.hidePopover(); btn.current!.focus({ preventScroll: true }); if (v !== value) onChange(v); };
  const move = (n: number) => { const i = Math.max(0, Math.min(list.length - 1, n)); setAt(i); document.getElementById(`${id}-${i}`)?.scrollIntoView({ block: "nearest" }); };
  const keys = (e: React.KeyboardEvent) => {
    const go: Record<string, () => void> = { ArrowDown: () => move(at + 1), ArrowUp: () => move(at - 1), Home: () => move(0), End: () => move(list.length - 1), Enter: () => list[at] && choose(list[at].value), Tab: () => pop.current!.hidePopover() };
    if (!long) go[" "] = go.Enter;
    if (go[e.key]) { if (e.key !== "Tab") e.preventDefault(); go[e.key](); }
    else if (!long && e.key.length === 1) { const i = list.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase())); if (i >= 0) move(i); }
  };
  const live = { "aria-controls": `${id}-list`, "aria-activedescendant": list[at] ? `${id}-${at}` : undefined };
  return <>
    <button ref={btn} type="button" className={"in picker" + (slim ? " slim" : "") + (set ? " set" : "")} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`} aria-label={`${label}: ${now?.label ?? ""}`} popoverTarget={id} onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); btn.current!.click(); } }}><span>{now?.label ?? ""}</span></button>
    <div ref={pop} id={id} popover="auto" className="menu" onBeforeToggle={(e) => { if (e.newState === "open") { setQ(""); setAt(Math.max(0, options.findIndex((o) => o.value === value))); place(); } }} onToggle={(e) => toggled(e.newState === "open")} onKeyDown={keys}>
      {long && <input className="in slim" role="searchbox" aria-label={`Search ${label}`} placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} {...live} />}
      <ul id={`${id}-list`} role="listbox" aria-label={label} tabIndex={-1} {...(long ? {} : live)}>{open && list.map((o, i) => <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} className={i === at ? "at" : ""} onMouseMove={() => at !== i && setAt(i)} onClick={() => choose(o.value)}><span>{o.label}</span>{o.count !== undefined && <b>{o.count}</b>}</li>)}{open && !list.length && <li className="nil">Nothing matches.</li>}</ul>
    </div></>;
}
