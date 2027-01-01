import { describe, expect, it } from "vitest";
import { agendaCalendar } from "../../src/modules/operations/calendar";
import { aging, inWindow, outstanding } from "../../src/modules/operations/collections";
import { emptyProjects } from "../../src/modules/operations/model";
import { actions, monthsFor, sampleEntries, samplePortfolio, type ActionItem } from "../../src/modules/operations/report";
import { monthlyReview } from "../../src/modules/operations/review";
import { createSample } from "../../src/modules/operations/sample";
import { offset } from "../../src/modules/operations/values";

const day = "2027-01-02";
const sample = createSample(day);
const book = samplePortfolio(sample, day, emptyProjects);
const queue = actions(book.deals);
const stamp = new Date("2027-01-01T18:02:03Z");

describe("reports distinguish periods and today's balances", () => {
  it("reconciles every displayed month to the ledger across the year boundary", () => {
    for (const { month } of book.months) {
      const review = monthlyReview(book, queue, month);
      const rows = sampleEntries(sample, { page: 1, month });
      const sum = (flow: string) => rows.filter((r) => r.flow === flow).reduce((n, r) => n + r.amount, 0);
      expect(review.month).toBe(month);
      expect(review.current.receipt).toBe(sum("receipt"));
      expect(review.current.cost).toBe(sum("cost"));
      expect(review.net).toBe(sum("receipt") - sum("cost"));
      expect(review.contracts).toBe(sample.deals.filter((d) => d.signedOn?.startsWith(month)).reduce((s, d) => s + d.amount, 0));
      expect(review.periods.reduce((n, b) => n + b.amount, 0)).toBe(review.m.remaining);
      expect(review.accounts.reduce((n, a) => n + a.late, 0)).toBe(review.m.overdue);
      expect(review.accounts[0].name).toBe("拾光影像");
      expect(review.text).toContain("当前经营情况 · 2027-01-02");
      expect(review.text).not.toMatch(/周女士|微信|银行转账|含两轮细节调整/);
    }
    expect(monthlyReview(book, queue, "invalid").month).toBe("2027-01");
    expect(monthlyReview(book, queue, "2027-01").previous?.month).toBe("2026-12");
    expect(monthlyReview(book, queue, book.months[0].month).previous).toBeUndefined();
  });
  it("sends every age link to the exact set of terms it summarizes", () => {
    const row = outstanding(book.deals)[0];
    const rows = [3, 0, -1, -7, -8, -29, -30, -31, -800].map((n, i) => ({
      ...row, term: { ...row.term, dueOn: offset(day, n), remaining: (i + 1) * 100, followUpOn: offset(day, 9) },
    }));
    for (const bucket of aging(rows, day)) {
      const scoped = rows.filter((r) => inWindow(r.term, bucket.key, day));
      expect(scoped.length).toBe(bucket.count);
      expect(scoped.reduce((n, r) => n + r.term.remaining, 0)).toBe(bucket.amount);
    }
  });
  it("handles a first-run workspace without a prior balance", () => {
    const review = monthlyReview({ today: day, clients: [], deals: [], months: monthsFor(day, []), work: emptyProjects }, []);
    expect(review).toMatchObject({ accounts: [], contracts: 0, net: 0, actions: [], pendingAmount: 0 });
    expect(review.text).not.toMatch(/NaN|undefined/);
  });
});

describe("offline calendar snapshot", () => {
  it("exports date-only events across leap day and year-end and excludes private context by default", () => {
    const item = queue.find((r) => r.kind === "receipt")!;
    for (const [date, next] of [["2028-02-29", "20280301"], ["2027-12-31", "20280101"]]) {
      const file = agendaCalendar([{ ...item, date }], false, false, stamp);
      expect(file).toContain("DTSTAMP:20270101T180203Z\r\n");
      expect(file).toContain("DTEND;VALUE=DATE:" + next + "\r\n");
      expect(file).toContain("CLASS:PRIVATE");
      expect(file).not.toContain(item.deal.title);
      expect(file).not.toContain(item.title);
      expect(file).not.toMatch(/¥|TZID|mailto:|URL:|ATTENDEE|VALARM/);
      expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
    }
  });
  it("escapes text, folds UTF-8 at 75 bytes and preserves a stable event identity", () => {
    const item: ActionItem = { ...queue[0], title: "中文𠮷".repeat(30) + ",a;b\\c\r\nEND:VEVENT\r\nATTENDEE:spoof" };
    const file = agendaCalendar([item], true, true, stamp);
    const lines = file.split("\r\n");
    expect(lines.every((s) => Buffer.byteLength(s) <= 75)).toBe(true);
    expect(lines.filter((s) => s === "END:VEVENT")).toHaveLength(1);
    expect(lines.filter((s) => s.startsWith("ATTENDEE:"))).toHaveLength(0);
    const unfolded = file.replace(/\r\n /g, "");
    expect(unfolded).toContain("中文𠮷".repeat(30) + "\\,a\\;b\\\\c END:VEVENT ATTENDEE:spoof");
    expect(unfolded).toContain("UID:sample-" + item.key + "@opc-pilot.invalid");
  });
});
