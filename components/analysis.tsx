"use client";

import { useState } from "react";
import { useCan } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, money, useAction, useApi, type Row } from "@/lib/client";

const statusColor = (status: string) =>
  status === "failed" || status === "fail" ? "destructive" : status === "done" || status === "pass" ? "default" : "secondary";

const defaults: Row = { price: 40, delivery: 25, availability: 15, payment: 10, history: 10 };

// Workflow stages, supplier comparison, policy check and the human decision.
export function Analysis({ requestId, status, workflow, quotations = [], onChange }: {
  requestId: number;
  status: string;
  workflow: Row | null;
  quotations?: Row[];
  onChange: () => void;
}) {
  const can = useCan();
  const [weights, setWeights] = useState<Row>(workflow?.weights ?? defaults);
  const [choice, setChoice] = useState("");
  const [comment, setComment] = useState("");
  const { run, busy, error } = useAction();
  const post = (action: string, body?: unknown) =>
    run(async () => {
      await api(`requests/${requestId}/${action}`, "POST", body);
      onChange();
    });

  const output = (name: string) => workflow?.steps.find((step: Row) => step.name === name)?.output;
  const comparison = output("compare");
  const policy = output("policy_check");
  const waiting = workflow?.status === "waiting_approval";
  // Only a quotation that covers every requested item can be approved.
  const eligible: Row[] = comparison?.ranked.filter((row: Row) => row.eligible) ?? [];
  const noneComplete = waiting && !!comparison && eligible.length === 0;
  // What the quotation itself lists, so a wrong file or a different spelling is easy to spot.
  const listedIn = (quotationId: number): string[] =>
    quotations.find((q) => q.id === quotationId)?.data?.items.map((item: Row) => item.name) ?? [];
  const open = status === "submitted" || status === "in_review";
  const selected = Number(choice || comparison?.recommendedQuotationId || 0);
  // "Stopped" means no progress for two minutes, for example after a server restart.
  const [openedAt] = useState(() => Date.now());
  const stopped =
    ["queued", "running"].includes(workflow?.status) && openedAt - new Date(workflow!.updated_at).getTime() > 120_000;

  return (
    <section className="space-y-4">
      <h2 className="font-semibold">{can("request:view_all") ? "AI analysis" : "Progress"}</h2>
      {!workflow && !can("request:view_all") && (
        <p className="text-sm text-muted-foreground">Waiting for the procurement manager.</p>
      )}
      {can("request:review") && open && (
        <div className="flex flex-wrap items-end gap-2">
          {Object.keys(defaults).map((key) => (
            <label key={key} className="flex flex-col text-xs capitalize">
              {key} weight
              <Input type="number" min="0" max="100" className="w-24" value={weights[key]} onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })} />
            </label>
          ))}
          <Button disabled={busy || workflow?.status === "running"} onClick={() => post("analyse", { weights })}>
            Run analysis
          </Button>
        </div>
      )}
      {can("request:review") && (workflow?.status === "failed" || stopped) && (
        <Button variant="outline" onClick={() => post("retry")}>
          Retry from the unfinished step
        </Button>
      )}

      {workflow && (
        <div className="flex flex-wrap gap-2 text-sm">
          {workflow.steps.map((step: Row) => (
            <div key={step.name} className="rounded border p-2">
              <p>{step.name.replace("_", " ")}</p>
              <Badge variant={statusColor(step.status)}>{step.status}</Badge>
              {step.attempts > 1 && <span className="ml-1 text-xs">attempt {step.attempts}</span>}
              {step.finished_at && <p className="text-xs text-muted-foreground">{new Date(step.finished_at).toLocaleString()}</p>}
              {step.error && <p className="max-w-60 text-xs text-destructive">{step.error}</p>}
            </div>
          ))}
        </div>
      )}

      {comparison && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {["Rank", "Supplier", "Total", "Delivery", "Credit", "Items covered", "Score"].map((head) => (
                  <TableHead key={head}>{head}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {comparison.ranked.map((row: Row, i: number) => (
                <TableRow key={row.quotationId}>
                  <TableCell>{i + 1}</TableCell>
                  <TableCell>
                    {row.supplier} {row.quotationId === comparison.recommendedQuotationId && <Badge>recommended</Badge>}
                  </TableCell>
                  <TableCell>
                    {money(row.total)} {row.overBudget && <Badge variant="destructive">over budget</Badge>}
                  </TableCell>
                  <TableCell>{row.deliveryDays ?? "?"} days</TableCell>
                  <TableCell>{row.paymentTermsDays ?? "?"} days</TableCell>
                  <TableCell>
                    {Math.round(row.coverage * 100)}%
                    {(row.missing ?? []).map((item: Row, j: number) => (
                      <p key={j} className="text-xs text-destructive">
                        Missing {item.name}: needs {item.wanted}, quoted {item.quoted}
                      </p>
                    ))}
                    {row.missing?.length > 0 && listedIn(row.quotationId).length > 0 && (
                      <p className="text-xs text-muted-foreground">Quotation lists: {listedIn(row.quotationId).join(", ")}</p>
                    )}
                  </TableCell>
                  <TableCell>{row.score}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-sm">{comparison.explanation}</p>
          {noneComplete && (
            <p className="rounded border border-destructive/40 bg-destructive/5 p-3 text-sm">
              No quotation covers every requested item, so none can be approved. The Items covered column shows what each one is
              missing. Correct the request or the quotations and run the analysis again, or reject the request.
            </p>
          )}
        </>
      )}

      {policy && (
        <div className="space-y-2">
          <h3 className="font-semibold">Policy check</h3>
          {policy.note && <p className="text-sm text-muted-foreground">{policy.note}</p>}
          {policy.findings.map((finding: Row, i: number) => (
            <div key={i} className="rounded border p-3 text-sm">
              <Badge variant={statusColor(finding.status)}>{finding.status}</Badge> {finding.rule}
              <p>{finding.reason}</p>
              <details>
                <summary className="cursor-pointer text-muted-foreground">Source: {finding.citation.title}</summary>
                <p className="whitespace-pre-wrap text-xs">{finding.citation.excerpt}</p>
              </details>
            </div>
          ))}
        </div>
      )}

      {open && can("request:reject") && (
        <div className="space-y-2 rounded border p-3">
          <h3 className="font-semibold">Decision</h3>
          <Input placeholder="Reviewer comment" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {noneComplete && can("request:approve") && (
              <p className="self-center text-sm text-muted-foreground">Approval is not possible until a quotation covers every item.</p>
            )}
            {waiting && can("request:approve") && eligible.length > 0 && (
              <>
                <NativeSelect value={String(selected)} onChange={(e) => setChoice(e.target.value)}>
                  {eligible.map((row: Row) => (
                    <option key={row.quotationId} value={row.quotationId}>
                      {row.supplier}
                    </option>
                  ))}
                </NativeSelect>
                <Button disabled={busy || !selected} onClick={() => post("approve", { quotationId: selected, comment })}>
                  Approve and create order
                </Button>
              </>
            )}
            <Button variant="destructive" disabled={busy} onClick={() => post("reject", { comment })}>
              Reject request
            </Button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {workflow && can("ai:logs") && <AiTrace key={`${workflow.status}${workflow.updated_at}`} requestId={requestId} />}
    </section>
  );
}

// Every model call this request caused, by workflow step and attempt. Figures only, no document text.
function AiTrace({ requestId }: { requestId: number }) {
  const { data = [], error } = useApi<Row[]>(`requests/${requestId}/trace`);
  const tokens = data.reduce((sum, call) => sum + call.input_tokens + call.output_tokens, 0);
  const cost = data.reduce((sum, call) => sum + call.cost_usd, 0);
  return (
    <details className="rounded border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">
        AI trace ({data.length} calls, {tokens} tokens, ${cost.toFixed(4)})
      </summary>
      {error && <p className="text-destructive">{error}</p>}
      <Table>
        <TableHeader>
          <TableRow>
            {["Step", "Try", "Purpose", "Tokens in/out", "Cost $", "Latency", "Result"].map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((call) => (
            <TableRow key={call.id}>
              <TableCell>{call.step?.replace("_", " ") ?? "-"}</TableCell>
              <TableCell>{call.attempt ?? "-"}</TableCell>
              <TableCell>{call.purpose}</TableCell>
              <TableCell>
                {call.input_tokens} / {call.output_tokens}
              </TableCell>
              <TableCell>{call.cost_usd.toFixed(6)}</TableCell>
              <TableCell>{call.latency_ms} ms</TableCell>
              <TableCell>{call.ok ? "ok" : call.error}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  );
}
