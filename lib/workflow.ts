// A small persistent workflow: extract -> compare -> policy_check -> approval (waits for a person) -> purchase_order.
// Every step is a database row, so a failed run can be resumed without repeating finished steps.
import { comparisonAgent, extractionAgent, policyAgent, quotationSchema } from "./agents";
import { trace } from "./ai";
import type { User } from "./auth";
import { one, query } from "./db";
import { HttpError } from "./errors";
import { rank, totals, type Candidate, type Weights } from "./pricing";

const STEPS = ["extract", "compare", "policy_check", "approval", "purchase_order"] as const;

type Run = { id: number; orgId: number; requestId: number; weights: Weights };

export async function stepOutput(workflowId: number, name: string) {
  const row = await one("select output from workflow_steps where workflow_id = $1 and name = $2", [workflowId, name]);
  return row?.output;
}

function loadRequest(requestId: number) {
  return one("select * from purchase_requests where id = $1", [requestId]);
}

const handlers = {
  async extract(run: Run) {
    const request = await loadRequest(run.requestId);
    const waiting = await query(
      `select q.id, d.content from quotations q join documents d on d.id = q.document_id
        where q.request_id = $1 and q.data is null order by q.id`,
      [run.requestId],
    );
    // Each result is saved at once, so a retry only handles the quotations that are left.
    for (const quotation of waiting) {
      const names = request.items.map((item: { name: string }) => item.name);
      const { data, warnings } = await extractionAgent(run.orgId, quotation.content, names);
      await query("update quotations set data = $2, total = $3, warnings = $4 where id = $1", [
        quotation.id,
        JSON.stringify(data),
        totals(data).total,
        JSON.stringify(warnings),
      ]);
      await setStatus(run.id, "running");
    }
    return { extracted: waiting.length };
  },

  async compare(run: Run) {
    const request = await loadRequest(run.requestId);
    const candidates = await query<Candidate>(
      `select q.id as "quotationId", s.id as "supplierId", s.name as supplier,
              s.on_time_rate as "onTimeRate", s.rating, q.data
         from quotations q join suppliers s on s.id = q.supplier_id
        where q.request_id = $1 and q.org_id = $2 and q.data is not null order by q.id`,
      [run.requestId, run.orgId],
    );
    const ranked = rank(candidates, request.items, request.budget, run.weights);
    const best = ranked[0]?.eligible ? ranked[0] : null; // complete quotations sort first
    const explanation = best
      ? await comparisonAgent(run.orgId, ranked)
      : "No quotation covers every requested item, so none is recommended.";
    return { ranked, recommendedQuotationId: best?.quotationId ?? null, explanation };
  },

  async policy_check(run: Run) {
    const request = await loadRequest(run.requestId);
    const { ranked } = await stepOutput(run.id, "compare");
    return policyAgent(run.orgId, {
      department: request.department,
      priority: request.priority,
      budget: request.budget,
      quotationCount: ranked.length,
      recommendedTotal: ranked[0].total,
      deliveryDays: ranked[0].deliveryDays,
      paymentTermsDays: ranked[0].paymentTermsDays,
    });
  },

  async purchase_order(run: Run) {
    const approval = await stepOutput(run.id, "approval");
    if (approval?.decision !== "approved") throw new Error("A purchase order needs a human approval");
    const quotation = await one(
      `select q.*, s.name as supplier from quotations q join suppliers s on s.id = q.supplier_id
        where q.id = $1 and q.request_id = $2 and q.org_id = $3`,
      [approval.quotationId, run.requestId, run.orgId],
    );
    const history = await query(
      `select u.name, a.action, a.comment, a.created_at from approvals a join users u on u.id = a.user_id
        where a.request_id = $1 order by a.id`,
      [run.requestId],
    );
    const policy = await stepOutput(run.id, "policy_check");
    const snapshot = {
      supplier: quotation.supplier,
      quotation: quotation.data,
      ...totals(quotation.data),
      approvals: history,
      policyReferences: policy?.findings ?? [],
    };
    await query(
      `insert into purchase_orders (org_id, request_id, supplier_id, total, status, snapshot)
       values ($1,$2,$3,$4,'issued',$5) on conflict do nothing`,
      [run.orgId, run.requestId, quotation.supplier_id, quotation.total, JSON.stringify(snapshot)],
    );
    return { supplier: quotation.supplier, total: quotation.total };
  },
};

export async function startWorkflow(user: User, requestId: number, weights: Weights) {
  const request = await one("select status from purchase_requests where id = $1 and org_id = $2", [requestId, user.orgId]);
  if (!request) throw new HttpError(404, "Request not found");
  if (!["submitted", "in_review"].includes(request.status)) throw new HttpError(409, "Only a submitted request can be analysed");
  const count = await one("select count(*) as n from quotations where request_id = $1", [requestId]);
  if (count!.n < 2) throw new HttpError(400, "Upload at least two quotations first");

  const workflow = await one(
    `insert into workflows (org_id, request_id, weights) values ($1,$2,$3)
     on conflict (request_id) do update set status = 'queued', weights = excluded.weights, updated_at = now()
       where workflows.status <> 'running'
     returning id`,
    [user.orgId, requestId, JSON.stringify(weights)],
  );
  if (!workflow) throw new HttpError(409, "The analysis is already running");

  for (const [position, name] of STEPS.entries()) {
    await query(
      `insert into workflow_steps (workflow_id, name, position) values ($1,$2,$3)
       on conflict (workflow_id, name) do update set status = 'pending', output = null, error = null`,
      [workflow.id, name, position],
    );
  }
  await query("update purchase_requests set status = 'in_review' where id = $1", [requestId]);
  await addHistory(user, requestId, "analysis started");
  return workflow.id as number;
}

export async function runWorkflow(workflowId: number) {
  // Claim the run so two calls cannot execute it together. A run stuck for 2 minutes can be taken over.
  const run = await one<Run>(
    `update workflows set status = 'running', updated_at = now()
      where id = $1 and (status in ('queued', 'failed') or (status = 'running' and updated_at < now() - interval '2 minutes'))
      returning id, org_id as "orgId", request_id as "requestId", weights`,
    [workflowId],
  );
  if (!run) return;

  const steps = await query("select id, name, status from workflow_steps where workflow_id = $1 order by position", [run.id]);
  for (const step of steps) {
    if (step.status === "done") continue;
    if (step.name === "approval") {
      await query("update workflow_steps set status = 'waiting', started_at = now() where id = $1", [step.id]);
      await setStatus(run.id, "waiting_approval");
      return;
    }
    const started = await one(
      "update workflow_steps set status = 'running', attempts = attempts + 1, error = null, started_at = now() where id = $1 returning attempts",
      [step.id],
    );
    await setStatus(run.id, "running");
    try {
      // Every model call made inside the step is logged with the request, step and attempt.
      const output = await trace.run({ requestId: run.requestId, step: step.name, attempt: started!.attempts }, () =>
        handlers[step.name as keyof typeof handlers](run),
      );
      await query("update workflow_steps set status = 'done', output = $2, finished_at = now() where id = $1", [
        step.id,
        JSON.stringify(output),
      ]);
      await setStatus(run.id, "running");
    } catch (error) {
      await query("update workflow_steps set status = 'failed', error = $2, finished_at = now() where id = $1", [
        step.id,
        (error as Error).message.slice(0, 300),
      ]);
      await setStatus(run.id, "failed");
      return;
    }
  }
  await setStatus(run.id, "completed");
}

// Runs inside the same Node server after the HTTP response is sent.
export function runInBackground(workflowId: number) {
  runWorkflow(workflowId).catch((error) => console.error(`workflow ${workflowId} stopped: ${error.message}`));
}

function setStatus(workflowId: number, status: string) {
  return query("update workflows set status = $2, updated_at = now() where id = $1", [workflowId, status]);
}

export function addHistory(user: User, requestId: number, action: string, comment = "") {
  return query("insert into approvals (org_id, request_id, user_id, action, comment) values ($1,$2,$3,$4,$5)", [
    user.orgId,
    requestId,
    user.id,
    action,
    comment,
  ]);
}

async function findRequest(user: User, requestId: number) {
  const row = await one(
    `select r.id, r.status, r.created_by, w.id as workflow_id, w.status as workflow_status
       from purchase_requests r left join workflows w on w.request_id = r.id
      where r.id = $1 and r.org_id = $2`,
    [requestId, user.orgId],
  );
  if (!row) throw new HttpError(404, "Request not found");
  return row;
}

export async function approve(user: User, requestId: number, quotationId: number, comment: string) {
  const request = await findRequest(user, requestId);
  if (request.created_by === user.id) throw new HttpError(403, "You cannot approve your own request");
  if (request.workflow_status !== "waiting_approval") throw new HttpError(409, "This request is not waiting for approval");

  const comparison = await stepOutput(request.workflow_id, "compare");
  const chosen = comparison.ranked.find((row: { quotationId: number }) => row.quotationId === quotationId);
  if (!chosen?.eligible) throw new HttpError(400, "Choose a quotation that covers every requested item");

  const claimed = await one("update workflows set status = 'queued' where id = $1 and status = 'waiting_approval' returning id", [
    request.workflow_id,
  ]);
  if (!claimed) throw new HttpError(409, "Someone else has just decided this request");

  const output = { decision: "approved", quotationId, by: user.name, comment };
  await query("update workflow_steps set status = 'done', output = $2, finished_at = now() where workflow_id = $1 and name = 'approval'", [
    request.workflow_id,
    JSON.stringify(output),
  ]);
  await query("update purchase_requests set status = 'approved' where id = $1", [requestId]);
  await addHistory(user, requestId, "approved", comment);
  return request.workflow_id as number;
}

export async function reject(user: User, requestId: number, comment: string) {
  const request = await findRequest(user, requestId);
  if (!["submitted", "in_review"].includes(request.status)) throw new HttpError(409, "This request cannot be rejected now");
  if (request.workflow_status === "running") throw new HttpError(409, "Wait for the analysis to finish");
  await query("update purchase_requests set status = 'rejected' where id = $1", [requestId]);
  await query("update workflows set status = 'rejected', updated_at = now() where request_id = $1", [requestId]);
  await addHistory(user, requestId, "rejected", comment);
}

// A reviewer fixes extracted values; everything after extraction is then calculated again.
export async function correctQuotation(user: User, quotationId: number, input: unknown) {
  const data = quotationSchema.parse(input);
  const row = await one(
    `select q.request_id, w.id as workflow_id, w.status from quotations q join workflows w on w.request_id = q.request_id
      where q.id = $1 and q.org_id = $2`,
    [quotationId, user.orgId],
  );
  if (!row) throw new HttpError(404, "Quotation not found");
  if (!["waiting_approval", "failed"].includes(row.status)) throw new HttpError(409, "This quotation cannot be changed now");

  await query("update quotations set data = $2, total = $3 where id = $1", [quotationId, JSON.stringify(data), totals(data).total]);
  await query(
    `update workflow_steps set status = 'pending', output = null, error = null
      where workflow_id = $1 and name in ('compare', 'policy_check', 'approval')`,
    [row.workflow_id],
  );
  await setStatus(row.workflow_id, "queued");
  await addHistory(user, row.request_id, "corrected", `Quotation ${quotationId} values edited`);
  return row.workflow_id as number;
}
