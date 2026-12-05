"use client";

import Link from "next/link";
import { useCan } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, money, useAction, useApi, type Row } from "@/lib/client";

export default function Orders() {
  const can = useCan();
  const { data = [], error, reload } = useApi<Row[]>("orders");
  const action = useAction();
  const setStatus = (id: number, status: string) => action.run(() => api(`orders/${id}`, "PATCH", { status }).then(reload));

  return (
    <>
      <h1 className="text-xl font-semibold">Purchase orders</h1>
      {(error || action.error) && <p className="text-sm text-destructive">{error || action.error}</p>}
      {data.map((o) => (
        <details key={o.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer">
            #{o.id} {o.supplier} | {money(o.total)} | <Badge variant="secondary">{o.status}</Badge>
          </summary>
          <div className="mt-2 space-y-1">
            <p>
              Request: <Link href={`/requests/${o.request_id}`} className="underline">{o.title}</Link>
            </p>
            {o.snapshot.quotation.items.map((item: Row) => (
              <p key={item.name}>
                {item.name}: {item.quantity} x {money(item.unitPrice)}
              </p>
            ))}
            <p>
              Subtotal {money(o.snapshot.subtotal)}, tax {money(o.snapshot.tax)}, total {money(o.snapshot.total)}
            </p>
            <p className="font-semibold">Approval history</p>
            {(o.snapshot.approvals ?? []).map((a: Row, i: number) => (
              <p key={i}>
                {a.name}: {a.action} {a.comment}
              </p>
            ))}
            <p className="font-semibold">Policy references</p>
            {(o.snapshot.policyReferences ?? []).map((p: Row, i: number) => (
              <p key={i}>
                {p.status}: {p.rule} ({p.citation.title})
              </p>
            ))}
            {can("order:manage") && o.status === "issued" && (
              <Button size="sm" onClick={() => setStatus(o.id, "delivered")}>
                Mark delivered
              </Button>
            )}{" "}
            {can("order:manage") && (o.status === "issued" || o.status === "draft") && (
              <Button size="sm" variant="outline" onClick={() => setStatus(o.id, "cancelled")}>
                Cancel order
              </Button>
            )}
          </div>
        </details>
      ))}
    </>
  );
}
