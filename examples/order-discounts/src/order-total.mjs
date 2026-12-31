export function calculateTotal(items) {
  return items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0);
}
