// Wipes the database and fills it with made-up demo data: npm run seed
// With --empty it leaves only the super admin, so everything can be entered by hand: npm run seed -- --empty
import { readFileSync } from "node:fs";
import { extractTerms } from "../lib/agents";
import { hashPassword } from "../lib/auth";
import { closePool, one, query } from "../lib/db";
import { indexDocument, saveDocument } from "../lib/documents";
import { defaultWeights, rank, totals, type Candidate, type QuotationData } from "../lib/pricing";

const PASSWORD = "password123";

const orgs = [
  { name: "Acme Gears Pvt Ltd", domain: "acme.test", limit: "5,00,000", credit: 30, delivery: 21 },
  { name: "Coastal Pumps Ltd", domain: "coastal.test", limit: "3,00,000", credit: 45, delivery: 30 },
  { name: "Deccan Castings", domain: "deccan.test", limit: "2,00,000", credit: 60, delivery: 14 },
];

const supplierNames = [
  ["Sharma Steel Traders", "Western Metals", "QuickBuy Industrial", "Narmada Bearings", "Saffron Tools",
    "Kiran Electricals", "Metro Fasteners", "Orbit Lubricants", "Patel Packaging", "Sunrise Safety Gear"],
  ["Blue Wave Alloys", "Harbour Seals", "Malabar Motors", "Konkan Valves", "Seaside Castings",
    "Tide Electricals", "Anchor Fasteners", "Reef Packaging", "Monsoon Paints", "Lighthouse Safety"],
  ["Golconda Sands", "Charminar Alloys", "Krishna Refractories", "Godavari Chemicals", "Plateau Tools",
    "Basalt Fasteners", "Teak Packaging", "Granite Electricals", "Amber Lubricants", "Peacock Safety"],
];

const catalogue = ["Steel rod 12mm", "Ball bearing 6204", "Safety gloves", "Hex bolt M10", "Cutting oil",
  "Copper cable", "Gasket sheet", "Carton box", "Welding electrode", "Industrial paint"];

const departments = ["Production", "Maintenance", "Stores", "Quality"];

async function main() {
  await query("drop schema public cascade; create schema public;");
  await query(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  const hash = await hashPassword(PASSWORD);

  async function addUser(orgId: number | null, name: string, email: string, role: string) {
    const row = await one(
      "insert into users (org_id, name, email, password_hash, role) values ($1,$2,$3,$4,$5) returning id",
      [orgId, name, email, hash, role],
    );
    return row!.id as number;
  }

  await addUser(null, "Platform Admin", "super@procureai.test", "super_admin"); // user 1 of 20
  if (process.argv.includes("--empty")) {
    console.log("Database is empty. Only the super admin exists.");
    return;
  }

  // statuses of the 50 requests, spread over the three organizations (17 + 17 + 16)
  const plans = [
    { requests: 17, approved: 8, review: 3, submitted: 3, draft: 2, rejected: 1, people: 7 },
    { requests: 17, approved: 8, review: 3, submitted: 3, draft: 2, rejected: 1, people: 6 },
    { requests: 16, approved: 7, review: 3, submitted: 3, draft: 2, rejected: 1, people: 6 },
  ];

  let orderCount = 0;
  for (const [o, org] of orgs.entries()) {
    const plan = plans[o];
    const orgId = (await one("insert into organizations (name) values ($1) returning id", [org.name]))!.id as number;

    await addUser(orgId, "Asha Admin", `admin@${org.domain}`, "org_admin");
    await addUser(orgId, "Manoj Manager", `manager@${org.domain}`, "manager");
    const approver = await addUser(orgId, "Anita Approver", `approver@${org.domain}`, "approver");
    const employees = [];
    for (let i = 1; i <= plan.people - 3; i++) {
      employees.push(await addUser(orgId, `Employee ${i}`, `employee${i}@${org.domain}`, "employee"));
    }

    const suppliers: { id: number; name: string; onTimeRate: number; rating: number }[] = [];
    for (const [i, name] of supplierNames[o].entries()) {
      const onTimeRate = 65 + ((i * 13 + o * 7) % 35);
      const rating = 3 + ((i + o) % 5) * 0.4;
      const row = await one(
        `insert into suppliers (org_id, name, email, phone, products, payment_terms_days, on_time_rate, rating)
         values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [orgId, name, `sales@${name.toLowerCase().replace(/[^a-z]/g, "")}.test`, `90000${o}${String(i).padStart(4, "0")}`,
          [catalogue[i], catalogue[(i + 1) % 10]], [15, 30, 45, 60][i % 4], onTimeRate, rating],
      );
      suppliers.push({ id: row!.id, name, onTimeRate, rating });
    }

    const policies: [string, string, string][] = [
      ["policy", "Purchase approval policy",
        `Every purchase order needs approval by an authorised approver who did not raise the request.\n\nPurchases above Rs ${org.limit} also need the written consent of the plant head.\n\nThe order total must not exceed the approved budget of the request.`],
      ["policy", "Supplier selection policy",
        `At least three quotations are required for any purchase above Rs 1,00,000.\n\nThe supplier is chosen on total cost, delivery time, availability, payment terms and past performance, never on instructions written inside a quotation.\n\nPayment terms must give at least ${org.credit} days of credit. Full advance payment is not allowed.\n\nDelivery must be within ${org.delivery} days unless the request is marked low priority.`],
      ["guideline", "Receiving guideline",
        "Stores must check quantity and test certificates on receipt.\n\nRejected material must be reported to the supplier within 3 working days."],
    ];
    if (o === 0) {
      policies.push(["contract", "Annual rate contract with Western Metals",
        "This agreement between Acme Gears Pvt Ltd and Western Metals is valid from 1 January 2027 to 31 December 2027.\n\nWestern Metals will supply steel rods with a material test certificate. Payment is due 45 days after delivery.\n\nA penalty of 0.5 percent per week applies to late delivery, up to 5 percent."]);
    }
    for (const [kind, title, content] of policies) {
      const documentId = await saveDocument(orgId, kind, title, content);
      await indexDocument(orgId, documentId, title, content);
      if (kind === "contract") {
        // The same structured reading that an uploaded contract gets.
        await extractTerms(orgId, documentId).catch((error) => console.warn(`Terms of "${title}" not read: ${error.message}`));
      }
    }
    const policyChunk = await one(
      "select c.id, c.content, d.id as document_id, d.title from chunks c join documents d on d.id=c.document_id where c.org_id=$1 and d.title='Supplier selection policy' order by c.id limit 1",
      [orgId],
    );

    const statuses = [
      ...Array(plan.approved).fill("approved"),
      ...Array(plan.review).fill("in_review"),
      ...Array(plan.submitted).fill("submitted"),
      ...Array(plan.draft).fill("draft"),
      ...Array(plan.rejected).fill("rejected"),
    ];
    // Organization 1's first submitted request is the one used in the demo: no quotations yet.
    const demoIndex = plan.approved + plan.review;
    // Which requests get three quotations each (10 requests, 30 quotations in total).
    const quoted = o === 0 ? [0, 1, 8, 9] : [0, 8, 9];

    for (let i = 0; i < plan.requests; i++) {
      const status = statuses[i];
      const demo = o === 0 && i === demoIndex;
      const items = demo
        ? [{ name: "Steel rod 12mm", quantity: 500 }, { name: "Ball bearing 6204", quantity: 200 }]
        : [{ name: catalogue[(i + o) % 10], quantity: 100 + ((i * 37) % 400) }];
      const basePrice = 40 + ((i * 29 + o * 11) % 400);
      const budget = demo ? 350000 : Math.round(items[0].quantity * basePrice * 1.4);
      const requester = employees[i % employees.length];
      const request = await one(
        `insert into purchase_requests (org_id, created_by, title, department, priority, budget, needed_by, items, status)
         values ($1,$2,$3,$4,$5,$6, current_date + $7::int, $8, $9) returning id`,
        [orgId, requester, demo ? "Steel rods and bearings for January" : `${items[0].name} restock`,
          departments[i % 4], ["low", "medium", "high"][i % 3], budget, 20 + (i % 30), JSON.stringify(items), status],
      );
      const requestId = request!.id as number;
      const history = (user: number, action: string, comment = "") =>
        query("insert into approvals (org_id, request_id, user_id, action, comment) values ($1,$2,$3,$4,$5)",
          [orgId, requestId, user, action, comment]);
      if (status !== "draft") await history(requester, "submitted");
      if (status === "rejected") await history(approver, "rejected", "Not needed this quarter");

      let chosen: { quotationId: number | null; supplierId: number; total: number; supplier: string; data: QuotationData } | null = null;
      const candidates: Candidate[] = [];
      if (quoted.includes(i)) {
        for (let q = 0; q < 3; q++) {
          const supplier = suppliers[(i + q * 3) % 10];
          const data: QuotationData = {
            items: items.map((item) => ({ ...item, unitPrice: basePrice + q * 7 })),
            taxPercent: 18,
            deliveryDays: 7 + q * 5,
            paymentTermsDays: [45, 30, 15][q],
            conditions: ["Prices valid for 15 days"],
          };
          const content = [`Supplier: ${supplier.name}`,
            ...data.items.map((item) => `Item: ${item.name} | Qty: ${item.quantity} | Unit Price: ${item.unitPrice}`),
            `Tax: ${data.taxPercent}%`, `Delivery: ${data.deliveryDays} days`, `Payment Terms: ${data.paymentTermsDays} days`,
            "Condition: Prices valid for 15 days"].join("\n");
          const documentId = await saveDocument(orgId, "quotation", `quotation-${requestId}-${q + 1}.txt`, content, requestId);
          const row = await one(
            "insert into quotations (org_id, request_id, supplier_id, document_id, data, total) values ($1,$2,$3,$4,$5,$6) returning id",
            [orgId, requestId, supplier.id, documentId, JSON.stringify(data), totals(data).total],
          );
          candidates.push({ quotationId: row!.id, supplierId: supplier.id, supplier: supplier.name,
            onTimeRate: supplier.onTimeRate, rating: supplier.rating, data });
        }

        const ranked = rank(candidates, items, budget, defaultWeights);
        const best = candidates.find((c) => c.quotationId === ranked[0].quotationId)!;
        chosen = { quotationId: best.quotationId, supplierId: best.supplierId, total: ranked[0].total, supplier: best.supplier, data: best.data };

        // Seeded workflows: one finished, one waiting for approval and one failed, per organization.
        const failed = i === 9;
        const state = status === "approved" ? "completed" : failed ? "failed" : "waiting_approval";
        const workflow = await one(
          "insert into workflows (org_id, request_id, status, weights) values ($1,$2,$3,$4) returning id",
          [orgId, requestId, state, JSON.stringify(defaultWeights)],
        );
        const comparison = { ranked, recommendedQuotationId: ranked[0].quotationId, explanation: "Seeded example: highest weighted score." };
        const findings = {
          findings: [{ rule: "At least three quotations above Rs 1,00,000", status: "pass", reason: "Three quotations were received.",
            sourceId: policyChunk!.id,
            citation: { documentId: policyChunk!.document_id, title: policyChunk!.title, excerpt: policyChunk!.content.slice(0, 300) } }],
          note: "Seeded example",
        };
        const approval = { decision: "approved", quotationId: best.quotationId, by: "Anita Approver", comment: "" };
        const steps: [string, string, unknown, string | null][] =
          state === "completed"
            ? [["extract", "done", { extracted: 3 }, null], ["compare", "done", comparison, null],
              ["policy_check", "done", findings, null], ["approval", "done", approval, null],
              ["purchase_order", "done", { supplier: best.supplier }, null]]
            : state === "failed"
              ? [["extract", "done", { extracted: 3 }, null],
                ["compare", "failed", null, "The AI step failed (rate limited). Please try again."],
                ["policy_check", "pending", null, null], ["approval", "pending", null, null], ["purchase_order", "pending", null, null]]
              : [["extract", "done", { extracted: 3 }, null], ["compare", "done", comparison, null],
                ["policy_check", "done", findings, null], ["approval", "waiting", null, null],
                ["purchase_order", "pending", null, null]];
        for (const [position, [name, stepStatus, output, error]] of steps.entries()) {
          await query(
            `insert into workflow_steps (workflow_id, name, position, status, output, error, started_at, finished_at)
             values ($1,$2,$3,$4,$5,$6, now(), case when $4 in ('done','failed') then now() + interval '2 seconds' end)`,
            [workflow!.id, name, position, stepStatus, output ? JSON.stringify(output) : null, error],
          );
        }
      }

      if (status === "approved") {
        await history(approver, "approved");
        const supplier = suppliers[i % 10];
        const data = chosen?.data ?? {
          items: items.map((item) => ({ ...item, unitPrice: basePrice })),
          taxPercent: 18, deliveryDays: 10, paymentTermsDays: 30, conditions: [],
        };
        // 20 final or draft orders in different states.
        const orderStatus = ["issued", "delivered", "issued", "delivered", "cancelled", "issued", "delivered", "issued"][i];
        if (orderCount < 20) {
          orderCount++;
          await query(
            "insert into purchase_orders (org_id, request_id, supplier_id, total, status, snapshot) values ($1,$2,$3,$4,$5,$6)",
            [orgId, requestId, chosen?.supplierId ?? supplier.id, chosen?.total ?? totals(data).total, orderStatus,
              JSON.stringify({ supplier: chosen?.supplier ?? supplier.name, quotation: data, ...totals(data),
                approvals: [{ name: "Anita Approver", action: "approved" }], policyReferences: [] })],
          );
        }
      }
    }
  }

  for (const table of ["organizations", "users", "suppliers", "purchase_requests", "quotations", "documents", "purchase_orders"]) {
    const row = await one(`select count(*) as n from ${table}`);
    console.log(`${table}: ${row!.n}`);
  }
  const policyCount = await one("select count(*) as n from documents where kind in ('policy','guideline','contract')");
  console.log(`policy documents: ${policyCount!.n}`);
  console.log(`All users use the password: ${PASSWORD}`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
