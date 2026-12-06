"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Analysis } from "@/components/analysis";
import { Quotations } from "@/components/quotations";
import { RequestForm } from "@/components/request-form";
import { useCan, useUser } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, money, useAction, useApi } from "@/lib/client";
import type { Row } from "@/lib/client";

export default function RequestPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const user = useUser();
  const { data, error, reload } = useApi(`requests/${id}`);
  const [editing, setEditing] = useState(false);
  const action = useAction();
  const running = data?.workflow && ["queued", "running"].includes(data.workflow.status);

  // Check progress while the analysis runs in the background.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [running, reload]);

  if (!data) return <p>{error || "Loading..."}</p>;
  const request = data.request;
  const ownDraft = request.status === "draft" && request.created_by === user.id;

  function send(event: React.FormEvent<HTMLFormElement>, path: string, body: (form: FormData) => unknown) {
    event.preventDefault();
    const form = event.currentTarget;
    action.run(async () => {
      await api(`requests/${id}/${path}`, "POST", body(new FormData(form)));
      form.reset();
      reload();
    });
  }

  return (
    <>
      <div>
        <h1 className="text-xl font-semibold">
          #{request.id} {request.title} <Badge variant="secondary">{request.status}</Badge>
        </h1>
        <p className="text-sm text-muted-foreground">
          {request.department} | {request.priority} priority | budget {money(request.budget)} | needed by {request.needed_by} |
          raised by {request.requester}
        </p>
        <ul className="mt-2 list-disc pl-5 text-sm">
          {request.items.map((item: Row) => (
            <li key={item.name}>
              {item.name}: {item.quantity}
            </li>
          ))}
        </ul>
      </div>

      {ownDraft && (
        <div className="flex gap-2">
          <Button onClick={() => action.run(() => api(`requests/${id}/submit`, "POST").then(reload))}>Submit for review</Button>
          <Button variant="outline" onClick={() => setEditing(!editing)}>
            Edit draft
          </Button>
        </div>
      )}
      {ownDraft && editing && (
        <RequestForm
          existing={request}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}

      <section className="space-y-2 text-sm">
        <h2 className="text-base font-semibold">Supporting documents</h2>
        {data.documents.map((d: Row) => (
          <p key={d.id}>{d.title}</p>
        ))}
        <form onSubmit={(e) => send(e, "documents", (form) => form)} className="flex gap-2">
          <Input type="file" name="file" accept=".pdf,.txt,.md" required className="w-72" />
          <Button variant="outline">Attach</Button>
        </form>
      </section>

      {can("request:view_all") && request.status !== "draft" && (
        <Quotations
          requestId={request.id}
          quotations={data.quotations}
          canUpload={can("request:review") && ["submitted", "in_review"].includes(request.status)}
          onChange={reload}
        />
      )}

      {request.status !== "draft" && (
        <Analysis requestId={request.id} status={request.status} workflow={data.workflow} quotations={data.quotations} onChange={reload} />
      )}

      {data.order && (
        <section className="rounded border p-3 text-sm">
          <h2 className="font-semibold">Purchase order #{data.order.id}</h2>
          <p>
            {data.order.snapshot.supplier} | {money(data.order.total)} | {data.order.status}
          </p>
        </section>
      )}

      <section className="space-y-2 text-sm">
        <h2 className="text-base font-semibold">History and comments</h2>
        {data.history.map((h: Row, i: number) => (
          <p key={i}>
            <span className="text-muted-foreground">{new Date(h.created_at).toLocaleString()}</span> {h.name}: {h.action}
            {h.comment && ` - ${h.comment}`}
          </p>
        ))}
        <form onSubmit={(e) => send(e, "comments", (form) => ({ comment: form.get("comment") }))} className="flex gap-2">
          <Input name="comment" placeholder="Add a comment" required />
          <Button variant="outline">Add</Button>
        </form>
      </section>
      {action.error && <p className="text-sm text-destructive">{action.error}</p>}
    </>
  );
}
