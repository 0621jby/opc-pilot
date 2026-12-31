import assert from "node:assert/strict";
import test from "node:test";
import { calculateTotal } from "../src/order-total.mjs";

test("calculates the amount of an order in cents", () => {
  assert.equal(calculateTotal([{ unitPriceCents: 1290, quantity: 2 }, { unitPriceCents: 349, quantity: 1 }]), 2929);
});

test("an empty order totals zero", () => {
  assert.equal(calculateTotal([]), 0);
});
