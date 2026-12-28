"use client";
import { useState } from "react";
export const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");
const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", ...o });
export const isoDay = (d: Date) => ist({ year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
export const clock = (d: Date) => ist({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
export const dmy = (day: string) => day.split("-").reverse().join("-");

export type Notice = { text: string; kind?: "bad" | "warn"; list?: string[]; link?: string } | null;
export function Msg({ n }: { n: Notice }) {
  if (!n) return null;
  return <div className={"msg " + (n.kind ?? "")} role={n.kind === "bad" ? "alert" : "status"}>{n.text}{n.link && <> <a href={n.link} target="_blank" rel="noreferrer">Open the PDF</a></>}{!!n.list?.length && <ul>{n.list.map((x) => <li key={x}>{x}</li>)}</ul>}</div>;
}
export function Fold({ title, line, open, onFlip, children }: { title: string; line?: string; open: boolean; onFlip: () => void; children: React.ReactNode }) {
  return <section className="card fold"><div className="bar"><div><h2>{title}</h2>{line && <p className="soft">{line}</p>}</div><button className="btn" onClick={onFlip} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${title}`}>{open ? "Collapse" : "Expand"}</button></div>{open && <div className="body">{children}</div>}</section>;
}
export const GroupBy = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => <label className="chip"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />Group by courier</label>;
export function useBusy() {
  const [busy, setBusy] = useState(false);
  return { busy, run: async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } finally { setBusy(false); } } };
}
export const Parcels = () => <svg viewBox="0 0 320 190" aria-hidden="true" style={{ width: 290, maxWidth: "100%" }}>
  <path d="M20 176h284" stroke="#4d0325" strokeWidth="10" strokeLinecap="round" /><path d="M150 82l62-20 88 18v84l-86 12-64-16z" fill="#c98a3a" /><path d="M150 82l64 16v78l-64-16z" fill="#e2a951" /><path d="M214 98l86-18v84l-86 12z" fill="#b87a2d" /><path d="M150 82l62-20 88 18-86 18z" fill="#f2c477" /><path d="M178 73l22-7 88 17-24 5z" fill="#ffe3ab" opacity=".75" />
  <path d="M232 112l50-10v40l-50 9z" fill="#fff" /><path d="M239 120l30-6M239 129l36-7M239 138l22-4" stroke="#6f0535" strokeWidth="4" strokeLinecap="round" /><path d="M34 104l34 14v58l-34-14z" fill="#128583" /><path d="M68 118l70-14v60l-70 12z" fill="#074b4a" /><path d="M34 104l70-14 34 14-70 14z" fill="#3aa5a0" /><path d="M82 128l40-8v28l-40 7z" fill="#ffd266" /><path d="M89 134l24-5M89 142l16-3" stroke="#6f0535" strokeWidth="3.5" strokeLinecap="round" /></svg>;
export const Belt = () => <div className="belt" aria-hidden="true"><svg viewBox="0 0 900 190"><path d="M0 150h900v16H0z" fill="#3d0220" />{[0, 1, 2, 3, 4].map((i) => <g key={i} transform={`translate(${20 + i * 180} 58)`}><path d="M0 0h96v92H0z" fill="#e2a951" /><path d="M68 0h28v92H68z" fill="#c98a3a" /><path d="M30 0h16v92H30z" fill="#f2c477" /><path d="M10 41h34v31H10z" fill="#fff" /><path d="M16 51h22M16 62h14" stroke="#6f0535" strokeWidth="3" strokeLinecap="round" /></g>)}</svg></div>;
