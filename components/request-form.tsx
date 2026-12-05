"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, useAction, type Row } from "@/lib/client";

// Used to create a request and to edit a draft.
export function RequestForm({ existing, onSaved }: { existing?: Row; onSaved: (id: number) => void }) {
  const [items, setItems] = useState<Row[]>(existing?.items ?? [{ name: "", quantity: 1 }]);
  const { run, busy, error } = useAction();

  const setItem = (index: number, key: string, value: unknown) =>
    setItems(items.map((item, i) => (i === index ? { ...item, [key]: value } : item)));

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const send = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "submit";
    run(async () => {
      const body = {
        ...Object.fromEntries(["title", "department", "priority", "neededBy"].map((key) => [key, form.get(key)])),
        budget: Number(form.get("budget")),
        items: items.map((item) => ({ name: item.name, quantity: Number(item.quantity) })),
      };
      const saved = existing
        ? await api(`requests/${existing.id}`, "PATCH", body)
        : await api("requests", "POST", body);
      if (send) await api(`requests/${saved.id}/submit`, "POST");
      onSaved(saved.id);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border p-4">
      <div className="grid grid-cols-2 gap-3">
        <Input name="title" placeholder="Title" defaultValue={existing?.title} required />
        <Input name="department" placeholder="Department" defaultValue={existing?.department} required />
        <NativeSelect name="priority" defaultValue={existing?.priority ?? "medium"}>
          <option value="low">Low priority</option>
          <option value="medium">Medium priority</option>
          <option value="high">High priority</option>
        </NativeSelect>
        <Input name="budget" type="number" min="1" placeholder="Estimated budget (Rs)" defaultValue={existing?.budget} required />
        <label className="text-sm">
          Expected delivery date
          <Input name="neededBy" type="date" defaultValue={existing?.needed_by} required />
        </label>
      </div>
      {items.map((item, i) => (
        <div key={i} className="flex gap-2">
          <Input placeholder="Item" value={item.name} onChange={(e) => setItem(i, "name", e.target.value)} required />
          <Input type="number" min="1" className="w-32" value={item.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} required />
          {items.length > 1 && (
            <Button type="button" variant="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>
              Remove
            </Button>
          )}
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={() => setItems([...items, { name: "", quantity: 1 }])}>
          Add item
        </Button>
        <Button value="draft" variant="secondary" disabled={busy}>
          Save draft
        </Button>
        <Button value="submit" disabled={busy}>
          Save and submit
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  );
}
