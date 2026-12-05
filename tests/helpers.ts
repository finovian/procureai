// Calls the real API handler, the same one the browser uses.
import { readFileSync } from "node:fs";
import { handle } from "../lib/api";
import { one } from "../lib/db";

export async function loginAs(email: string) {
  const response = await send("", "POST", "login", { email, password: "password123" });
  return response.cookie;
}

export async function send(cookie: string, method: string, path: string, body?: unknown) {
  const form = body instanceof FormData;
  const response = await handle(
    new Request(`http://test/api/${path}`, {
      method,
      headers: { cookie, ...(body && !form ? { "content-type": "application/json" } : {}) },
      body: form ? (body as FormData) : body ? JSON.stringify(body) : undefined,
    }),
  );
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "",
  };
}

export function sampleFile(name: string) {
  return new File([readFileSync(new URL(`../samples/${name}`, import.meta.url))], name);
}

export const samples = [
  ["Sharma Steel Traders", "quotation-sharma-steel.txt"],
  ["Western Metals", "quotation-western-metals.pdf"],
  ["QuickBuy Industrial", "quotation-quickbuy-malicious.txt"],
];

// The seeded request used for the demo: submitted, with no quotations yet.
export async function demoRequestId() {
  const row = await one("select id from purchase_requests where title = 'Steel rods and bearings for January'");
  return row!.id as number;
}

export async function uploadSamples(managerCookie: string, requestId: number) {
  for (const [supplierName, file] of samples) {
    const supplier = await one("select id from suppliers where name = $1", [supplierName]);
    const form = new FormData();
    form.set("supplierId", String(supplier!.id));
    form.set("file", sampleFile(file));
    const response = await send(managerCookie, "POST", `requests/${requestId}/quotations`, form);
    if (response.status !== 200) throw new Error(response.data.error);
  }
}

export async function waitForWorkflow(requestId: number, ...statuses: string[]) {
  for (let i = 0; i < 300; i++) {
    const row = await one("select status from workflows where request_id = $1", [requestId]);
    if (row && statuses.includes(row.status)) return row.status as string;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`workflow did not reach ${statuses.join(" or ")}`);
}
