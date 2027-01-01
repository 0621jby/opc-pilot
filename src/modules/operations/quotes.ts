import type { Line, Quote } from "./model";
import { clientKey } from "./values";

type LineChange = { before?: Line; after?: Line; difference: number };
const subtotal = (line?: Line) => line ? line.quantity * line.unit : 0;

// Preserve duplicates. Pair identical rows before matching remaining names so
// that moving two same-named services does not appear to change their prices.
export function compareQuotes(before: Quote, after: Quote) {
  const remaining = [...before.lines];
  const changed: LineChange[] = [];
  const unmatched = after.lines.filter((line) => {
    const equal = remaining.findIndex((v) => v.name === line.name && v.unit === line.unit && v.quantity === line.quantity);
    if (equal === -1) return true;
    remaining.splice(equal, 1);
    return false;
  });
  for (const line of unmatched) {
    const i = remaining.findIndex((v) => clientKey(v.name) === clientKey(line.name));
    const old = i === -1 ? undefined : remaining.splice(i, 1)[0];
    changed.push({ before: old, after: line, difference: subtotal(line) - subtotal(old) });
  }
  for (const line of remaining) changed.push({ before: line, difference: -subtotal(line) });
  const fields = ([["客户", "customer"], ["报价方", "seller"], ["有效至", "validUntil"], ["报价条款", "terms"]] as const)
    .filter(([, key]) => before[key] !== after[key]).map(([label, key]) => ({ label, before: before[key], after: after[key] }));
  return { changed, fields, delta: after.amount - before.amount };
}

export function remainingForLast(amount: number, amounts: (number | null)[]) {
  if (amounts.length < 2) return null;
  let balance = amount;
  for (const part of amounts.slice(0, -1)) {
    if (!part || part < 0 || part >= balance) return null;
    balance -= part;
  }
  return balance;
}
