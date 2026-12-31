import { MAX_MONEY, type Line } from "./model";

const currency = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const whole = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });

export function money(cents: number, exact = false) {
  const abs = Math.abs(cents);
  return (cents < 0 ? "−" : "") + "¥" + (exact || abs % 100 ? currency : whole).format(abs / 100);
}
export const yuan = (cents: number) => (cents / 100).toFixed(2);
export function parseMoney(raw: string) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const value = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return value <= MAX_MONEY ? value : null;
}
export function lineTotal(items: Line[]) {
  return items.reduce((sum, item) => sum + item.quantity * item.unit, 0);
}
export const clientKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

// Calendar days in the ledger follow China Standard Time, regardless of host/browser zone.
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const localTime = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function businessDay(at: Date | string = new Date()) { return calendar.format(new Date(at)); }
export function stamp(iso: string) { return shortDay(businessDay(iso)) + " " + localTime.format(new Date(iso)); }
export function shortDay(day: string) { return Number(day.slice(5, 7)) + "月" + Number(day.slice(8, 10)) + "日"; }
export function offset(day: string, count: number) {
  const value = new Date(day);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}
export function monthAt(day: string, delta: number) {
  const date = new Date(day.slice(0, 7) + "-01");
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}
export function daysUntil(day: string, today: string) {
  return Math.round((Date.parse(day) - Date.parse(today)) / 86400000);
}
export function relativeDay(day: string, today: string) {
  const days = daysUntil(day, today);
  if (days < 0) return "逾期 " + -days + " 天";
  if (days === 0) return "今天";
  if (days === 1) return "明天";
  return day.slice(0, 4) === today.slice(0, 4) ? shortDay(day) : day;
}
export function csv(rows: (string | number)[][]) {
  // Prefix formula-like user text before quoting. Numeric cells originate in the ledger.
  return "\ufeff" + rows.map((row) => row.map((value) => {
    if (typeof value === "number") return value.toFixed(2);
    const safe = /^[\s\x00-\x1f]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
}
