"use client";
import { useEffect, useRef, useState } from "react";
import { buildPdf, H, layout, measureFont, W, type Line } from "@/lib/labels";
import type { Label } from "@/lib/orders";
import { many } from "./ui";

export function Strip({ labels, courier }: { labels: Label[]; courier: (id: number) => string }) {
  const [drawn, setDrawn] = useState<Line[][]>([]), [at, setAt] = useState(0), box = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; measureFont().then((f) => { if (on) setDrawn(labels.map((l) => layout(l, courier(l.courier_id), f))); }); return () => { on = false; }; }, [labels, courier]);
  const wide = () => (box.current?.children[0]?.getBoundingClientRect().width ?? 300) + 22;
  const last = Math.min(at + 4, labels.length);
  return <>
    <div className="strip" ref={box} tabIndex={0} role="region" aria-label="Labels, scroll sideways" onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / wide()))}>
      {labels.map((l, i) => <svg key={l.id} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Label for order ${l.no}: ${Object.values(l.address).join(", ")}`} fontFamily="Helvetica, Arial, sans-serif" fontWeight="700">{drawn[i]?.map((t, k) => <text key={k} x={t.x} y={H - t.y} fontSize={t.size}>{t.text}</text>)}</svg>)}
    </div>
    {labels.length > 1 && <div className="row" style={{ justifyContent: "center" }}><button className="btn" disabled={at === 0} onClick={() => box.current!.scrollBy({ left: -4 * wide() })}>Previous 4</button><strong role="status" style={{ minWidth: 190, textAlign: "center", fontWeight: 600 }}>Labels {at + 1} to {last} of {labels.length}</strong><button className="btn" disabled={last >= labels.length} onClick={() => box.current!.scrollBy({ left: 4 * wide() })}>Next 4</button></div>}
  </>;
}
// Opens the print window for the labels and returns a link to the same PDF.
export async function printLabels(labels: Label[], courier: (id: number) => string) {
  const url = URL.createObjectURL(await buildPdf(labels, courier));
  document.getElementById("print-frame")?.remove();
  const f = Object.assign(document.createElement("iframe"), { id: "print-frame", src: url, title: "Labels to print" });
  f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  f.onload = () => { setTimeout(() => { try { f.contentWindow!.focus(); f.contentWindow!.print(); } catch { window.open(url, "_blank"); } }, 300); };
  document.body.append(f);
  return url;
}
export const readyText = (n: number) => `${many(n, "label")} ${n === 1 ? "is" : "are"} ready`;
