import { describe, expect, it } from "vitest";
import type { Line, Quote } from "../../src/modules/operations/model";
import { compareQuotes, remainingForLast } from "../../src/modules/operations/quotes";
import { lineTotal } from "../../src/modules/operations/values";

function quote(lines: Line[]): Quote {
  return { id: "id", revision: 1, createdAt: "2027-01-03T08:00:00Z", title: "演练", customer: "模拟客户", seller: "服务方",
    terms: "", validUntil: "2027-01-20", lines, amount: lineTotal(lines) };
}

describe("immutable quote comparison", () => {
  it("matches identical duplicates first and does not count a reordering as a price change", () => {
    const a = { name: "开发", quantity: 1, unit: 2999 };
    const b = { ...a, unit: 129 };
    const c = { name: "培训", quantity: 2, unit: 595 };
    const first = quote([a, b, a, c]);
    const same = quote([c, a, a, b]);
    expect(compareQuotes(first, same)).toEqual({ changed: [], fields: [], delta: 0 });
    const second = quote([a, c, { ...b, unit: 330 }, a]);
    expect(compareQuotes(first, second).changed).toEqual([{ before: b, after: { ...b, unit: 330 }, difference: 201 }]);
    expect(first.lines).toEqual([a, b, a, c]);
  });
  it("keeps changes reconcilable and shows changes to validity, parties and terms", () => {
    const older = quote([{ name: "摄影", quantity: 2, unit: 120 }, { name: " 素材", quantity: 1, unit: 271 }]);
    const newer = { ...quote([{ name: "素材", quantity: 2, unit: 271 }, { name: "后期", quantity: 1, unit: 75 }]),
      terms: "交付原件", seller: "工作室", customer: "新客户", validUntil: "2027-01-30" };
    const difference = compareQuotes(older, newer);
    expect(difference.changed.map((r) => r.difference)).toEqual([271, 75, -240]);
    expect(difference.fields.map((r) => r.label)).toEqual(["客户", "报价方", "有效至", "报价条款"]);
    expect(difference.changed.reduce((n, row) => n + row.difference, 0)).toBe(difference.delta);
  });
  it("allocates only a positive, deterministic remaining amount in fen", () => {
    expect(remainingForLast(137, [40, 90, 10])).toBe(7);
    expect(remainingForLast(101, [100, null])).toBe(1);
    for (const amounts of [[0], [101, 0], [10, null, 0], [200, 1], [0, 1]]) {
      expect(remainingForLast(101, amounts)).toBeNull();
    }
  });
});
