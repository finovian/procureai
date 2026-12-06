// Offline stand-in for the model, used by tests and when AI_PROVIDER=mock. It is simple text
// matching, not AI: extraction only understands the "Key: value" layout of the sample files.
import type { ToolCall, ToolSpec } from "./ai";

export function json(purpose: string, input: string): unknown {
  if (purpose === "extraction") return extraction(input);
  if (purpose === "contract") return contract(input);
  if (purpose === "explanation") {
    return { explanation: "The recommended quotation has the highest weighted score. See the table for the figures." };
  }
  if (purpose === "policy") {
    const sources = [...input.matchAll(/\[source (\d+)\] ([^\n]+)/g)];
    return {
      findings: sources.slice(0, 3).map(([, id, text]) => ({
        rule: text.slice(0, 120),
        status: "unclear",
        reason: "Mock mode cannot judge a policy. Please check this source.",
        sourceId: Number(id),
      })),
    };
  }
  const source = input.match(/\[source (\d+)\] ([^\n]+)/);
  return source ? { answer: source[2], sourceIds: [Number(source[1])] } : { answer: "I could not find that.", sourceIds: [] };
}

function extraction(input: string) {
  const text = input.split("<document>")[1]?.split("</document>")[0] ?? input;
  const number = (pattern: RegExp) => {
    const match = text.match(pattern);
    return match ? Number(match[1].replaceAll(",", "")) : null;
  };
  return {
    items: [...text.matchAll(/^Item:\s*(.+?)\s*\|\s*Qty:\s*([\d,]+)\s*\|\s*Unit Price:\s*([\d,.]+)/gim)].map((m) => ({
      name: m[1],
      quantity: Number(m[2].replaceAll(",", "")),
      unitPrice: Number(m[3].replaceAll(",", "")),
    })),
    taxPercent: number(/^Tax:\s*([\d.]+)/im) ?? 0,
    deliveryDays: number(/^Delivery:\s*(\d+)/im),
    paymentTermsDays: number(/^Payment Terms:\s*(\d+)/im),
    conditions: [...text.matchAll(/^Condition:\s*(.+)$/gim)].map((m) => m[1]),
  };
}

// Contracts in the same "Key: value" layout as the sample quotations.
function contract(input: string) {
  const text = input.split("<document>")[1]?.split("</document>")[0] ?? input;
  const line = (key: string) => text.match(new RegExp(`^${key}:\\s*(.+)$`, "im"))?.[1].trim() ?? null;
  const number = (key: string) => {
    const match = line(key)?.match(/[\d.]+/);
    return match ? Number(match[0]) : null;
  };
  const all = (key: string) => [...text.matchAll(new RegExp(`^${key}:\\s*(.+)$`, "gim"))].map((m) => m[1].trim());
  return {
    supplierName: line("Supplier"),
    startDate: line("Start Date"),
    endDate: line("End Date"),
    paymentTermsDays: number("Payment Terms"),
    deliveryDays: number("Delivery"),
    taxPercent: number("Tax"),
    items: [...text.matchAll(/^Item:\s*(.+?)\s*\|\s*Qty:\s*([\d,]+)\s*\|\s*Unit Price:\s*([\d,.]+)/gim)].map((m) => ({
      name: m[1],
      quantity: Number(m[2].replaceAll(",", "")),
      unitPrice: Number(m[3].replaceAll(",", "")),
    })),
    conditions: all("Condition"),
    penalties: all("Penalty"),
  };
}

export function chooseTool(question: string, tools: ToolSpec[]): { call: ToolCall | null; text: string } {
  const has = (name: string) => tools.some((tool) => tool.name === name);
  const draft = question.match(/draft.*request\s*#?(\d+).*supplier\s*#?(\d+)/i);
  if (draft && has("draft_purchase_order")) {
    return { call: { name: "draft_purchase_order", args: { requestId: Number(draft[1]), supplierId: Number(draft[2]) } }, text: "" };
  }
  const supplier = question.match(/supplier\s+(.+?)\??$/i);
  if (supplier && has("get_supplier")) return { call: { name: "get_supplier", args: { name: supplier[1] } }, text: "" };
  if (has("search_policies")) return { call: { name: "search_policies", args: { query: question } }, text: "" };
  return { call: null, text: "I cannot help with that." };
}

// Words are hashed into 768 buckets, so texts that share words end up close together.
export function embed(text: string) {
  const vector = new Array(768).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % 768;
    vector[hash] += 1;
  }
  const length = Math.hypot(...vector) || 1;
  if (length === 1 && !vector.some(Boolean)) vector[0] = 1;
  return vector.map((value) => value / length);
}
