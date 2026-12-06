// The whole REST API in one table: method, path, permission needed, handler.
// Every query filters by user.orgId, which comes from the login and never from the request.
import { z } from "zod";
import { extractTerms } from "./agents";
import { isMock } from "./ai";
import { can, hashPassword, login, permissionsOf, userFromToken, type Permission, type User } from "./auth";
import { one, query } from "./db";
import { indexDocument, readUpload, saveDocument } from "./documents";
import { HttpError } from "./errors";
import { defaultWeights } from "./pricing";
import { ask, confirmAction, knowledgeKinds } from "./tools";
import { addHistory, approve, correctQuotation, reject, runInBackground, startWorkflow } from "./workflow";

type Context = { user: User; id: number; request: Request; url: URL };
type Route = [method: string, path: string, permission: Permission, handler: (context: Context) => Promise<unknown>];

const body = async <S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> =>
  schema.parse(await request.json().catch(() => ({})));

const text = z.string().trim().min(1).max(200);
const comment = z.object({ comment: z.string().max(1000).default("") });

const requestSchema = z.object({
  title: text,
  department: text,
  priority: z.enum(["low", "medium", "high"]),
  budget: z.number().positive(),
  neededBy: z.iso.date(),
  items: z.array(z.object({ name: text, quantity: z.number().int().positive() })).min(1),
});

const supplierSchema = z.object({
  name: text,
  email: z.string().max(200).default(""),
  phone: z.string().max(50).default(""),
  products: z.array(text).default([]),
  paymentTermsDays: z.number().int().min(0).max(365),
  onTimeRate: z.number().min(0).max(100),
  rating: z.number().min(0).max(5),
  active: z.boolean().default(true),
});

const weight = z.number().min(0).max(100);
const analyseSchema = z.object({
  weights: z
    .object({ price: weight, delivery: weight, availability: weight, payment: weight, history: weight })
    .default(defaultWeights),
});

const orgRoles = z.enum(["org_admin", "manager", "employee", "approver"]);

// A request the user is allowed to see: same organization, and own request unless the role sees all.
// A draft is private work in progress, so only its author sees it until it is submitted.
async function visibleRequest(user: User, id: number) {
  const row = await one(
    `select r.*, u.name as requester from purchase_requests r join users u on u.id = r.created_by
      where r.id = $1 and r.org_id = $2 and ($3 or r.created_by = $4) and (r.status <> 'draft' or r.created_by = $4)`,
    [id, user.orgId, can(user, "request:view_all"), user.id],
  );
  if (!row) throw new HttpError(404, "Request not found");
  return row;
}

const routes: Route[] = [
  ["GET", "dashboard", "dashboard:view", async ({ user }) =>
    one(
      `select
        (select count(*) from purchase_requests where org_id = $1) as "purchaseRequests",
        (select count(*) from suppliers where org_id = $1 and active) as "activeSuppliers",
        (select count(*) from workflows where org_id = $1 and status = 'waiting_approval') as "pendingApprovals",
        (select count(*) from purchase_orders where org_id = $1 and status in ('issued','delivered')) as "approvedOrders",
        (select coalesce(sum(total), 0) from purchase_orders where org_id = $1 and status in ('issued','delivered')) as "totalSpend",
        (select coalesce(sum(greatest(r.budget - p.total, 0)), 0) from purchase_orders p
           join purchase_requests r on r.id = p.request_id
          where p.org_id = $1 and p.status in ('issued','delivered')) as "estimatedSavings",
        (select count(*) from ai_calls where org_id = $1) as "aiRequests",
        (select coalesce(sum(input_tokens + output_tokens), 0) from ai_calls where org_id = $1) as "tokensUsed",
        (select coalesce(sum(cost_usd), 0) from ai_calls where org_id = $1) as "aiCostUsd",
        (select coalesce(round(avg(seconds), 1), 0) from (
           select sum(extract(epoch from s.finished_at - s.started_at)) as seconds
             from workflow_steps s join workflows w on w.id = s.workflow_id
            where w.org_id = $1 and s.name <> 'approval' and s.finished_at is not null
            group by w.id) runs) as "avgProcessingSeconds"`,
      [user.orgId],
    )],

  ["GET", "requests", "request:view", async ({ user }) =>
    query(
      `select r.id, r.title, r.department, r.priority, r.budget, r.status, r.needed_by, u.name as requester,
              w.status as workflow_status
         from purchase_requests r join users u on u.id = r.created_by
         left join workflows w on w.request_id = r.id
        where r.org_id = $1 and ($2 or r.created_by = $3) and (r.status <> 'draft' or r.created_by = $3)
        order by r.id desc`,
      [user.orgId, can(user, "request:view_all"), user.id],
    )],

  ["POST", "requests", "request:create", async ({ user, request }) => {
    const input = await body(request, requestSchema);
    return one(
      `insert into purchase_requests (org_id, created_by, title, department, priority, budget, needed_by, items)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [user.orgId, user.id, input.title, input.department, input.priority, input.budget, input.neededBy,
        JSON.stringify(input.items)],
    );
  }],

  ["PATCH", "requests/:id", "request:create", async ({ user, id, request }) => {
    const input = await body(request, requestSchema);
    const row = await one(
      `update purchase_requests set title=$4, department=$5, priority=$6, budget=$7, needed_by=$8, items=$9
        where id=$1 and org_id=$2 and created_by=$3 and status='draft' returning id`,
      [id, user.orgId, user.id, input.title, input.department, input.priority, input.budget, input.neededBy,
        JSON.stringify(input.items)],
    );
    if (!row) throw new HttpError(409, "Only your own draft can be edited");
    return row;
  }],

  ["GET", "requests/:id", "request:view", async ({ user, id }) => {
    const purchaseRequest = await visibleRequest(user, id);
    const seesAll = can(user, "request:view_all");
    const workflow = await one("select id, status, weights, updated_at from workflows where request_id = $1", [id]);
    return {
      request: purchaseRequest,
      documents: await query("select id, title, kind from documents where request_id = $1 and kind = 'supporting'", [id]),
      // Prices and supplier details are only for reviewers and approvers.
      quotations: seesAll
        ? await query(
            `select q.id, q.supplier_id, s.name as supplier, q.data, q.total, q.warnings, d.title as file, d.content
               from quotations q join suppliers s on s.id = q.supplier_id join documents d on d.id = q.document_id
              where q.request_id = $1 order by q.id`,
            [id],
          )
        : [],
      workflow: workflow && {
        ...workflow,
        steps: await query(
          `select name, status, attempts, error, started_at, finished_at, ${seesAll ? "output" : "null as output"}
             from workflow_steps where workflow_id = $1 order by position`,
          [workflow.id],
        ),
      },
      history: await query(
        `select u.name, a.action, a.comment, a.created_at from approvals a join users u on u.id = a.user_id
          where a.request_id = $1 order by a.id`,
        [id],
      ),
      order: seesAll
        ? await one("select id, status, total, snapshot from purchase_orders where request_id = $1 order by id desc limit 1", [id])
        : null,
    };
  }],

  ["POST", "requests/:id/submit", "request:create", async ({ user, id }) => {
    const row = await one(
      "update purchase_requests set status='submitted' where id=$1 and org_id=$2 and created_by=$3 and status='draft' returning id",
      [id, user.orgId, user.id],
    );
    if (!row) throw new HttpError(409, "Only your own draft can be submitted");
    await addHistory(user, id, "submitted");
    return row;
  }],

  ["POST", "requests/:id/documents", "request:view", async ({ user, id, request }) => {
    await visibleRequest(user, id);
    const file = await readUpload((await request.formData()).get("file"));
    return { id: await saveDocument(user.orgId, "supporting", file.title, file.text, id) };
  }],

  ["POST", "requests/:id/quotations", "request:review", async ({ user, id, request }) => {
    const purchaseRequest = await visibleRequest(user, id);
    if (!["submitted", "in_review"].includes(purchaseRequest.status)) throw new HttpError(409, "Submit the request first");
    const form = await request.formData();
    const supplier = await one("select id from suppliers where id=$1 and org_id=$2", [Number(form.get("supplierId")), user.orgId]);
    if (!supplier) throw new HttpError(400, "Choose one of your suppliers");
    const file = await readUpload(form.get("file"));
    // A new quotation makes an earlier comparison out of date, so the analysis has to be run again.
    const running = await one("select 1 from workflows where request_id=$1 and status='running'", [id]);
    if (running) throw new HttpError(409, "Wait for the analysis to finish");
    await query("delete from workflows where request_id=$1", [id]);
    const documentId = await saveDocument(user.orgId, "quotation", file.title, file.text, id);
    return one("insert into quotations (org_id, request_id, supplier_id, document_id) values ($1,$2,$3,$4) returning id", [
      user.orgId, id, supplier.id, documentId,
    ]);
  }],

  ["POST", "requests/:id/analyse", "request:review", async ({ user, id, request }) => {
    const { weights } = await body(request, analyseSchema);
    runInBackground(await startWorkflow(user, id, weights));
    return { started: true };
  }],

  ["POST", "requests/:id/retry", "request:review", async ({ user, id }) => {
    const workflow = await one("select id from workflows where request_id=$1 and org_id=$2", [id, user.orgId]);
    if (!workflow) throw new HttpError(404, "Nothing to retry");
    runInBackground(workflow.id);
    return { started: true };
  }],

  ["POST", "requests/:id/approve", "request:approve", async ({ user, id, request }) => {
    const input = await body(request, comment.extend({ quotationId: z.number().int() }));
    runInBackground(await approve(user, id, input.quotationId, input.comment));
    return { approved: true };
  }],

  ["POST", "requests/:id/reject", "request:reject", async ({ user, id, request }) => {
    await reject(user, id, (await body(request, comment)).comment);
    return { rejected: true };
  }],

  ["POST", "requests/:id/comments", "request:view", async ({ user, id, request }) => {
    await visibleRequest(user, id);
    await addHistory(user, id, "comment", (await body(request, comment)).comment);
    return { saved: true };
  }],

  ["PATCH", "quotations/:id", "request:review", async ({ user, id, request }) => {
    runInBackground(await correctQuotation(user, id, await request.json()));
    return { saved: true };
  }],

  ["GET", "suppliers", "supplier:view", async ({ user, url }) =>
    query(
      `select * from suppliers
        where org_id = $1 and (name ilike $2 or array_to_string(products, ' ') ilike $2)
          and ($3 = '' or active = ($3 = 'yes'))
        order by name`,
      [user.orgId, `%${url.searchParams.get("search") ?? ""}%`, url.searchParams.get("active") ?? ""],
    )],

  ["GET", "suppliers/:id", "supplier:view", async ({ user, id }) => {
    const supplier = await one("select * from suppliers where id=$1 and org_id=$2", [id, user.orgId]);
    if (!supplier) throw new HttpError(404, "Supplier not found");
    const quotations = await query(
      `select q.id, q.total, r.id as request_id, r.title from quotations q join purchase_requests r on r.id = q.request_id
        where q.supplier_id = $1 and q.org_id = $2 order by q.id desc`,
      [id, user.orgId],
    );
    return { supplier, quotations };
  }],

  ["POST", "suppliers", "supplier:manage", async ({ user, request }) => {
    const s = await body(request, supplierSchema);
    return one(
      `insert into suppliers (org_id, name, email, phone, products, payment_terms_days, on_time_rate, rating, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [user.orgId, s.name, s.email, s.phone, s.products, s.paymentTermsDays, s.onTimeRate, s.rating, s.active],
    );
  }],

  ["PATCH", "suppliers/:id", "supplier:manage", async ({ user, id, request }) => {
    const s = await body(request, supplierSchema);
    const row = await one(
      `update suppliers set name=$3, email=$4, phone=$5, products=$6, payment_terms_days=$7, on_time_rate=$8,
              rating=$9, active=$10 where id=$1 and org_id=$2 returning id`,
      [id, user.orgId, s.name, s.email, s.phone, s.products, s.paymentTermsDays, s.onTimeRate, s.rating, s.active],
    );
    if (!row) throw new HttpError(404, "Supplier not found");
    return row;
  }],

  ["GET", "knowledge", "knowledge:view", async ({ user }) =>
    query("select id, title, kind, content, terms, warnings from documents where org_id=$1 and kind = any($2) order by id desc", [
      user.orgId, knowledgeKinds(user),
    ])],

  ["POST", "knowledge", "knowledge:manage", async ({ user, request }) => {
    const form = await request.formData();
    const kind = z.enum(["policy", "contract", "guideline"]).parse(form.get("kind"));
    const file = await readUpload(form.get("file"));
    const documentId = await saveDocument(user.orgId, kind, file.title, file.text);
    try {
      await indexDocument(user.orgId, documentId, file.title, file.text);
    } catch (error) {
      await query("delete from documents where id=$1", [documentId]); // no half-indexed documents
      throw new HttpError(502, (error as Error).message);
    }
    if (kind !== "contract") return { id: documentId };
    // A contract is also read into structured terms. If that fails, the document is still searchable
    // and the terms can be read again later, so the upload is not undone.
    try {
      await extractTerms(user.orgId, documentId);
      return { id: documentId, extracted: true };
    } catch (error) {
      const message = (error as Error).message;
      return { id: documentId, extracted: false, extractionError: message.startsWith("The AI step failed") ? message : "The terms could not be read." };
    }
  }],

  ["POST", "knowledge/:id/extract", "knowledge:manage", async ({ user, id }) => extractTerms(user.orgId, id)],

  ["POST", "assistant", "knowledge:view", async ({ user, request }) => {
    const { question } = await body(request, z.object({ question: z.string().trim().min(3).max(500) }));
    return ask(user, question);
  }],

  ["POST", "assistant/confirm/:id", "knowledge:view", async ({ user, id }) => confirmAction(user, id)],

  ["GET", "orders", "order:view", async ({ user }) =>
    query(
      `select p.id, p.status, p.total, p.snapshot, p.created_at, p.request_id, s.name as supplier, r.title
         from purchase_orders p join suppliers s on s.id = p.supplier_id join purchase_requests r on r.id = p.request_id
        where p.org_id = $1 order by p.id desc`,
      [user.orgId],
    )],

  ["PATCH", "orders/:id", "order:manage", async ({ user, id, request }) => {
    const { status } = await body(request, z.object({ status: z.enum(["delivered", "cancelled"]) }));
    const row = await one(
      `update purchase_orders set status=$3 where id=$1 and org_id=$2
          and (status='issued' or (status='draft' and $3='cancelled')) returning id`,
      [id, user.orgId, status],
    );
    if (!row) throw new HttpError(409, "This order cannot be changed that way");
    return row;
  }],

  ["GET", "users", "user:manage", async ({ user }) =>
    query("select id, name, email, role from users where org_id=$1 order by id", [user.orgId])],

  ["POST", "users", "user:manage", async ({ user, request }) => {
    const input = await body(request, z.object({ name: text, email: z.email(), password: z.string().min(8), role: orgRoles }));
    return one("insert into users (org_id, name, email, password_hash, role) values ($1,$2,$3,$4,$5) returning id", [
      user.orgId, input.name, input.email.toLowerCase(), await hashPassword(input.password), input.role,
    ]);
  }],

  // The super admin manages organizations but cannot read their data.
  ["GET", "organizations", "org:manage", async () =>
    query(
      `select o.id, o.name, (select count(*) from users u where u.org_id = o.id) as users,
              (select count(*) from purchase_requests r where r.org_id = o.id) as requests
         from organizations o order by o.id`,
    )],

  ["POST", "organizations", "org:manage", async ({ request }) => {
    const input = await body(request, z.object({ name: text, adminName: text, adminEmail: z.email(), password: z.string().min(8) }));
    const taken = await one("select 1 from users where email=$1", [input.adminEmail.toLowerCase()]);
    if (taken) throw new HttpError(409, "That email is already used");
    const org = await one("insert into organizations (name) values ($1) returning id", [input.name]);
    await query("insert into users (org_id, name, email, password_hash, role) values ($1,$2,$3,$4,'org_admin')", [
      org!.id, input.adminName, input.adminEmail.toLowerCase(), await hashPassword(input.password),
    ]);
    return org;
  }],

  ["GET", "ai-calls", "ai:logs", async ({ user }) =>
    query(
      `select id, purpose, model, input_tokens, output_tokens, cost_usd, latency_ms, ok, error, created_at,
              request_id, step, attempt
         from ai_calls where org_id=$1 order by id desc limit 50`,
      [user.orgId],
    )],

  // Every model call a request caused, in order, with the workflow step and attempt that made it.
  // It holds figures and short failure reasons only, never prompts or document text.
  ["GET", "requests/:id/trace", "ai:logs", async ({ user, id }) => {
    await visibleRequest(user, id);
    return query(
      `select id, step, attempt, purpose, model, input_tokens, output_tokens, cost_usd, latency_ms, ok, error, created_at
         from ai_calls where org_id = $1 and request_id = $2 order by id`,
      [user.orgId, id],
    );
  }],
];

function match(method: string, parts: string[]) {
  for (const [routeMethod, path, permission, handler] of routes) {
    const pattern = path.split("/");
    if (routeMethod !== method || pattern.length !== parts.length) continue;
    let id = 0;
    const same = pattern.every((segment, i) => {
      if (segment !== ":id") return segment === parts[i];
      id = Number(parts[i]);
      return Number.isInteger(id) && id > 0;
    });
    if (same) return { permission, handler, id };
  }
}

const tokenFrom = (request: Request) => request.headers.get("cookie")?.match(/(?:^|;\s*)token=([^;]+)/)?.[1];

const cookie = (value: string, maxAge: number) => ({
  "set-cookie": `token=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`,
});

export async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\//, "");
  try {
    if (request.method === "POST" && path === "login") {
      const input = await body(request, z.object({ email: z.string(), password: z.string() }));
      const token = await login(input.email, input.password);
      if (!token) throw new HttpError(401, "Wrong email or password");
      return Response.json({ ok: true }, { headers: cookie(token, 8 * 3600) });
    }
    if (request.method === "POST" && path === "logout") return Response.json({ ok: true }, { headers: cookie("", 0) });

    const user = await userFromToken(tokenFrom(request));
    if (!user) throw new HttpError(401, "Please log in");
    if (request.method === "GET" && path === "me") return Response.json({ ...user, permissions: permissionsOf(user), mockAi: isMock() });

    const route = match(request.method, path.split("/"));
    if (!route) throw new HttpError(404, "Not found");
    if (!can(user, route.permission)) throw new HttpError(403, "Your role is not allowed to do this");
    return Response.json((await route.handler({ user, id: route.id, request, url })) ?? null);
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return Response.json({ error: `${issue.path.join(".")}: ${issue.message}` }, { status: 400 });
    }
    if ((error as { code?: string }).code === "23505") return Response.json({ error: "That already exists" }, { status: 409 });
    const message = (error as Error).message;
    console.error(`${request.method} ${path} failed: ${message}`);
    return Response.json(
      { error: message.startsWith("The AI step failed") ? message : "Something went wrong" },
      { status: 500 },
    );
  }
}
