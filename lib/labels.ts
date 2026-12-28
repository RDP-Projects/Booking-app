// Lays out and draws the 4 x 6 inch labels. The preview and the PDF use the same layout.
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import type { Label } from "./orders";

export const W = 288, H = 432;                       // 4 x 6 inches in points
const LEFT = 18, TOP = 16;
const FROM = ["FROM :", "RAMADEVI FOODS NPU", "4/494,Survey No.256/1,", "Kaluva Katta Road", "Gopavaram Panchayat", "Proddatur ,516360 AP", "8008559838"];
export type Line = { text: string; x: number; y: number; size: number };

let shared: Promise<PDFFont> | null = null;
export const measureFont = () => (shared ??= PDFDocument.create().then((d) => d.embedFont(StandardFonts.HelveticaBold)));

function wrap(text: string, size: number, font: PDFFont) {
  const max = W - LEFT * 2, wide = (t: string) => font.widthOfTextAtSize(t, size) > max, out: string[] = [];
  let line = "";
  for (let word of text.split(" ").filter(Boolean)) {
    while (wide(word)) {                             // one very long word
      let k = word.length;
      while (k > 1 && wide(word.slice(0, k))) k--;
      if (line) { out.push(line); line = ""; }
      out.push(word.slice(0, k)); word = word.slice(k);
    }
    const t = line ? line + " " + word : word;
    if (wide(t)) { out.push(line); line = word; } else line = t;
  }
  if (line) out.push(line);
  return out;
}
export function layout(l: Label, courier: string, font: PDFFont): Line[] {
  const a = l.address, to = ["TO", a.name, a.address1, a.address2, `${a.zip} ${a.city} ${a.state}`, a.country, a.phone];
  for (let scale = 1; ; scale -= 0.04) {             // shrink only when a long address needs it
    const big = 17 * scale, small = 12 * scale, lines: Line[] = [];
    let y = H - TOP - big * 0.75;
    for (const t of to) for (const text of wrap(t, big, font)) { lines.push({ text, x: LEFT, y, size: big }); y -= big * 1.2; }
    y -= big * 0.9;
    for (const t of [l.no, courier]) for (const text of wrap(t, big, font)) { lines.push({ text, x: LEFT, y, size: big }); y -= big * 1.2; }
    y -= big * 0.8;
    for (const text of FROM) { lines.push({ text, x: LEFT, y, size: small }); y -= small * 1.25; }
    if (lines[lines.length - 1].y >= 14 || scale < 0.4) return lines;
  }
}
export async function buildPdf(labels: Label[], courier: (id: number) => string) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle("Address labels");
  for (const l of labels) {
    const page = doc.addPage([W, H]);
    for (const t of layout(l, courier(l.courier_id), font)) page.drawText(t.text, { x: t.x, y: t.y, size: t.size, font });
  }
  return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}
