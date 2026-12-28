// Shared by the browser and the server.
export type Address = { name: string; address1: string; address2: string; city: string; state: string; zip: string; country: string; phone: string };
export type Pay = "paid" | "partial" | "cod" | "pending";
export type Ful = "unfulfilled" | "on_hold" | "in_process" | "partly" | "scheduled" | "fulfilled";
export type Order = { id: string; no: string; pay: Pay; ful: Ful; due: number; address: Address };
export type Found = Order & { courier_id: number | null; seen: string; printed: { by: string; at: string } | null };
export type Label = { id: string; no: string; courier_id: number; address: Address };
export type Skipped = { no: string; why: string };
export type Courier = { id: number; name: string };

export const PAY: Record<Pay, string> = { paid: "Paid", partial: "Partially paid", cod: "COD", pending: "Payment pending" };
export const FUL: Record<Ful, string> = { unfulfilled: "Unfulfilled", on_hold: "On hold", in_process: "In process", partly: "Partly fulfilled", scheduled: "Scheduled", fulfilled: "Fulfilled" };
export const FIELDS: [keyof Address, string][] = [["name", "Name"], ["address1", "Address line 1"], ["address2", "Address line 2"], ["city", "City"], ["zip", "Pin code"], ["state", "State"], ["country", "Country"], ["phone", "Phone"]];
export const MAX_TYPED = 25, MAX_FILE = 100;

// COD, payment pending and partially paid orders use only these two, in this order. Paid orders use the pin code master.
export const UNPAID_COURIERS = ["Blue Dart", "Delhivery"];
export const couriersAllowed = (pay: Pay, all: Courier[]) => (pay === "paid" ? all : UNPAID_COURIERS.flatMap((n) => all.filter((c) => c.name === n)));

export const splitIds = (text: string) => [...new Set(text.split(/[\s,;]+/).map((x) => x.replace(/^#/, "")).filter(Boolean))];

export function problems(a: Address, courier: number | null) {
  const p: string[] = [];
  if (!courier) p.push("Choose a courier");
  if (!a.name) p.push("Name missing");
  if (!a.address1 && !a.address2) p.push("Address missing");
  if (!/^[1-9]\d{5}$/.test(a.zip)) p.push("Pin code missing or wrong");
  if (a.phone.replace(/\D/g, "").length < 10) p.push("Phone missing or too short");
  if (/[^\x20-\x7e\xa0-\xff]/.test(Object.values(a).join(""))) p.push("Type the address in English letters");
  return p;
}
// Tidies spaces and turns curly quotes, long dashes and accents into plain letters the label font has.
export const plain = (v: unknown) => String(v ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-")
  .normalize("NFKD").replace(/[\u0300-\u036f\u200b-\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
