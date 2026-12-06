"use client";

import { useState } from "react";
import { useCan } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, money, useAction, useApi, type Row } from "@/lib/client";

export default function Knowledge() {
  const can = useCan();
  const { data = [], error, reload } = useApi<Row[]>("knowledge");
  const action = useAction();
  const [notice, setNotice] = useState("");

  function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setNotice("");
    action.run(async () => {
      const saved = await api("knowledge", "POST", new FormData(form));
      // The document is saved and searchable even when its terms could not be read.
      if (saved.extracted === false) setNotice(`Uploaded. ${saved.extractionError} Use "Read terms again" on the contract.`);
      form.reset();
      reload();
    });
  }

  return (
    <>
      <h1 className="text-xl font-semibold">Knowledge base</h1>
      <p className="text-sm text-muted-foreground">
        Company rules and contracts. The AI reads these when it checks a purchase. Contracts are also read into structured terms.
      </p>
      {can("knowledge:manage") && (
        <form onSubmit={upload} className="flex flex-wrap gap-2">
          <NativeSelect name="kind" defaultValue="policy">
            <option value="policy">Policy</option>
            <option value="contract">Contract</option>
            <option value="guideline">Guideline</option>
          </NativeSelect>
          <Input type="file" name="file" accept=".pdf,.txt,.md" required className="w-72" />
          <Button disabled={action.busy}>{action.busy ? "Reading..." : "Upload"}</Button>
        </form>
      )}
      {(error || action.error) && <p className="text-sm text-destructive">{error || action.error}</p>}
      {notice && <p className="text-sm">{notice}</p>}
      {data.map((d) => (
        <details key={d.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer">
            <Badge variant="secondary">{d.kind}</Badge> {d.title}
          </summary>
          {d.kind === "contract" && <Terms document={d} canRead={can("knowledge:manage")} onChange={reload} />}
          <p className="mt-2 whitespace-pre-wrap">{d.content}</p>
        </details>
      ))}
    </>
  );
}

// What the AI read from a contract, with the checks that failed. A person should compare it with the text below.
function Terms({ document, canRead, onChange }: { document: Row; canRead: boolean; onChange: () => void }) {
  const { run, busy, error } = useAction();
  const terms = document.terms;
  const again = canRead && (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => run(async () => { await api(`knowledge/${document.id}/extract`, "POST"); onChange(); })}>
      {terms ? "Read terms again" : "Read terms"}
    </Button>
  );
  return (
    <div className="mt-2 space-y-2 rounded border bg-muted/30 p-3">
      <p className="font-semibold">Terms read by the AI {again}</p>
      {error && <p className="text-destructive">{error}</p>}
      {!terms && <p className="text-muted-foreground">Not read yet.</p>}
      {terms && (
        <>
          <p>
            Supplier: {terms.supplierName ?? "not stated"} | {terms.startDate ?? "?"} to {terms.endDate ?? "?"} | payment{" "}
            {terms.paymentTermsDays ?? "?"} days | delivery {terms.deliveryDays ?? "?"} days | tax {terms.taxPercent ?? "?"}%
          </p>
          {terms.items.map((item: Row) => (
            <p key={item.name}>
              {item.name}: {item.quantity ?? "?"} at {item.unitPrice === null ? "?" : money(item.unitPrice)}
            </p>
          ))}
          {terms.conditions.length > 0 && <p>Conditions: {terms.conditions.join("; ")}</p>}
          {terms.penalties.length > 0 && <p>Penalties: {terms.penalties.join("; ")}</p>}
        </>
      )}
      {document.warnings.map((warning: string) => (
        <p key={warning} className="text-destructive">
          Check: {warning}
        </p>
      ))}
    </div>
  );
}
