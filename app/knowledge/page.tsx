"use client";

import { useCan } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, useAction, useApi, type Row } from "@/lib/client";

export default function Knowledge() {
  const can = useCan();
  const { data = [], error, reload } = useApi<Row[]>("knowledge");
  const action = useAction();

  function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    action.run(async () => {
      await api("knowledge", "POST", new FormData(form));
      form.reset();
      reload();
    });
  }

  return (
    <>
      <h1 className="text-xl font-semibold">Knowledge base</h1>
      <p className="text-sm text-muted-foreground">Company rules and contracts. The AI reads these when it checks a purchase.</p>
      {can("knowledge:manage") && (
        <form onSubmit={upload} className="flex flex-wrap gap-2">
          <NativeSelect name="kind" defaultValue="policy">
            <option value="policy">Policy</option>
            <option value="contract">Contract</option>
            <option value="guideline">Guideline</option>
          </NativeSelect>
          <Input type="file" name="file" accept=".pdf,.txt,.md" required className="w-72" />
          <Button disabled={action.busy}>{action.busy ? "Indexing..." : "Upload"}</Button>
        </form>
      )}
      {(error || action.error) && <p className="text-sm text-destructive">{error || action.error}</p>}
      {data.map((d) => (
        <details key={d.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer">
            <Badge variant="secondary">{d.kind}</Badge> {d.title}
          </summary>
          <p className="mt-2 whitespace-pre-wrap">{d.content}</p>
        </details>
      ))}
    </>
  );
}
