"use client";

import { useState } from "react";
import { useCan } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, money, useAction, useApi, type Row } from "@/lib/client";

export function Quotations({ requestId, quotations, canUpload, onChange }: {
  requestId: number;
  quotations: Row[];
  canUpload: boolean;
  onChange: () => void;
}) {
  const can = useCan();
  const suppliers = useApi<Row[]>(canUpload ? "suppliers?active=yes" : null);
  const { run, busy, error } = useAction();

  function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    run(async () => {
      await api(`requests/${requestId}/quotations`, "POST", new FormData(form));
      form.reset();
      onChange();
    });
  }

  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Supplier quotations ({quotations.length})</h2>
      {canUpload && (
        <form onSubmit={upload} className="flex flex-wrap gap-2">
          <NativeSelect name="supplierId" required defaultValue="">
            <option value="" disabled>
              Supplier
            </option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
          <Input type="file" name="file" accept=".pdf,.txt,.md" required className="w-72" />
          <Button disabled={busy}>Upload quotation</Button>
        </form>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {quotations.map((q) => (
          <Quotation key={q.id} quotation={q} editable={can("request:review")} onChange={onChange} />
        ))}
      </div>
    </section>
  );
}

function Quotation({ quotation, editable, onChange }: { quotation: Row; editable: boolean; onChange: () => void }) {
  const [draft, setDraft] = useState<Row | null>(null);
  const { run, busy, error } = useAction();
  const data = quotation.data;

  const number = (value: string) => (value === "" ? null : Number(value));
  const setField = (key: string, value: unknown) => setDraft({ ...draft!, [key]: value });
  const setItem = (index: number, key: string, value: unknown) =>
    setField("items", draft!.items.map((item: Row, i: number) => (i === index ? { ...item, [key]: value } : item)));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{quotation.supplier}</CardTitle>
        <p className="text-sm text-muted-foreground">{quotation.file}</p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {quotation.warnings.map((warning: string) => (
          <p key={warning} className="rounded border border-destructive p-2 text-destructive">
            {warning}
          </p>
        ))}
        {!data && <p>Not extracted yet.</p>}
        {data && !draft && (
          <>
            {data.items.map((item: Row) => (
              <p key={item.name}>
                {item.name}: {item.quantity} x {money(item.unitPrice)}
              </p>
            ))}
            <p>
              Tax {data.taxPercent}% | Delivery {data.deliveryDays ?? "?"} days | Payment {data.paymentTermsDays ?? "?"} days
            </p>
            <p className="font-semibold">Total {money(quotation.total)} (calculated by code)</p>
            {data.conditions.length > 0 && <p className="text-muted-foreground">Conditions: {data.conditions.join("; ")}</p>}
            {editable && (
              <Button variant="outline" size="sm" onClick={() => setDraft(data)}>
                Correct values
              </Button>
            )}
          </>
        )}
        {draft && (
          <div className="space-y-2">
            {draft.items.map((item: Row, i: number) => (
              <div key={i} className="flex gap-1">
                <Input value={item.name} onChange={(e) => setItem(i, "name", e.target.value)} />
                <Input type="number" className="w-24" value={item.quantity} onChange={(e) => setItem(i, "quantity", Number(e.target.value))} />
                <Input type="number" className="w-28" value={item.unitPrice} onChange={(e) => setItem(i, "unitPrice", Number(e.target.value))} />
              </div>
            ))}
            {[
              ["taxPercent", "Tax %"],
              ["deliveryDays", "Delivery days"],
              ["paymentTermsDays", "Payment days"],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <span className="w-28">{label}</span>
                <Input type="number" value={draft[key] ?? ""} onChange={(e) => setField(key, number(e.target.value))} />
              </label>
            ))}
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(`quotations/${quotation.id}`, "PATCH", draft);
                  setDraft(null);
                  onChange();
                })
              }
            >
              Save and recalculate
            </Button>{" "}
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        )}
        {error && <p className="text-destructive">{error}</p>}
        <details>
          <summary className="cursor-pointer text-muted-foreground">Original document</summary>
          <pre className="mt-1 whitespace-pre-wrap text-xs">{quotation.content}</pre>
        </details>
      </CardContent>
    </Card>
  );
}
