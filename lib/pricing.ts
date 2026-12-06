// All money and ranking maths is plain code. The model never calculates anything.

export type Item = { name: string; quantity: number; unitPrice: number };

export type QuotationData = {
  items: Item[];
  taxPercent: number;
  deliveryDays: number | null;
  paymentTermsDays: number | null;
  conditions: string[];
};

export type Weights = { price: number; delivery: number; availability: number; payment: number; history: number };

export const defaultWeights: Weights = { price: 40, delivery: 25, availability: 15, payment: 10, history: 10 };

// Work in paise (whole numbers) to avoid floating point errors.
export function totals(data: Pick<QuotationData, "items" | "taxPercent">) {
  const subtotal = data.items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
  const tax = Math.round((subtotal * data.taxPercent) / 100);
  return { subtotal: Math.round(subtotal) / 100, tax: tax / 100, total: Math.round(subtotal + tax) / 100 };
}

const normalise = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

// Requested items that the quotation does not cover in full quantity, with how much was wanted and how much was quoted.
// Names are matched with case and punctuation ignored, so "Steel rod 12mm" and "12mm steel rod" are different items.
export function missingItems(requested: { name: string; quantity: number }[], quoted: Item[]) {
  return requested.flatMap((wanted) => {
    const quantity = quoted
      .filter((item) => normalise(item.name) === normalise(wanted.name))
      .reduce((sum, item) => sum + item.quantity, 0);
    return quantity >= wanted.quantity ? [] : [{ name: wanted.name, wanted: wanted.quantity, quoted: quantity }];
  });
}

// Share of requested items that the quotation covers in full quantity (0 to 1).
export function availability(requested: { name: string; quantity: number }[], quoted: Item[]) {
  if (!requested.length) return 0;
  return (requested.length - missingItems(requested, quoted).length) / requested.length;
}

export type Candidate = {
  quotationId: number;
  supplierId: number;
  supplier: string;
  onTimeRate: number;
  rating: number;
  data: QuotationData;
};

export function rank(
  candidates: Candidate[],
  requested: { name: string; quantity: number }[],
  budget: number,
  weights: Weights = defaultWeights,
) {
  const rows = candidates.map((candidate) => ({
    ...candidate,
    ...totals(candidate.data),
    coverage: availability(requested, candidate.data.items),
    missing: missingItems(requested, candidate.data.items),
  }));

  // A quotation that misses items looks cheap, so it cannot be recommended or set the price benchmark.
  const complete = rows.filter((row) => row.coverage === 1);
  const lowestTotal = Math.min(...complete.map((row) => row.total));
  const fastest = Math.min(...rows.map((row) => row.data.deliveryDays ?? Infinity));
  const longestCredit = Math.max(...rows.map((row) => row.data.paymentTermsDays ?? 0));
  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0) || 1;

  const scored = rows.map((row) => {
    const { deliveryDays, paymentTermsDays } = row.data;
    const parts: Weights = {
      price: row.coverage === 1 ? (100 * lowestTotal) / row.total : 0,
      delivery: deliveryDays === null ? 0 : (100 * Math.max(fastest, 1)) / Math.max(deliveryDays, 1),
      availability: 100 * row.coverage,
      payment: longestCredit ? (100 * (paymentTermsDays ?? 0)) / longestCredit : 0,
      history: 0.7 * row.onTimeRate + 0.3 * row.rating * 20,
    };
    const score = (Object.keys(weights) as (keyof Weights)[]).reduce((sum, key) => sum + parts[key] * weights[key], 0);
    return {
      quotationId: row.quotationId,
      supplierId: row.supplierId,
      supplier: row.supplier,
      subtotal: row.subtotal,
      tax: row.tax,
      total: row.total,
      deliveryDays,
      paymentTermsDays,
      coverage: row.coverage,
      missing: row.missing,
      eligible: row.coverage === 1,
      overBudget: row.total > budget,
      score: Math.round((score / weightSum) * 10) / 10,
    };
  });

  return scored.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || a.total - b.total);
}

export type Ranked = ReturnType<typeof rank>[number];
