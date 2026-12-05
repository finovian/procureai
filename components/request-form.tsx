"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api, useAction, type Row } from "@/lib/client";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span>{label}</span>
      {children}
    </label>
  );
}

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
    <form onSubmit={submit} className="space-y-4 rounded-lg border p-4 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <Field label="What do you need?">
          <Input name="title" placeholder="Example: Steel rods for January" defaultValue={existing?.title} required />
        </Field>
        <Field label="Your department">
          <Input name="department" placeholder="Example: Production" defaultValue={existing?.department} required />
        </Field>
        <Field label="How urgent?">
          <NativeSelect name="priority" defaultValue={existing?.priority ?? "medium"}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </NativeSelect>
        </Field>
        <Field label="Budget (Rs)">
          <Input name="budget" type="number" min="1" placeholder="Example: 350000" defaultValue={existing?.budget} required />
        </Field>
        <Field label="Needed by">
          <Input name="neededBy" type="date" defaultValue={existing?.needed_by} required />
        </Field>
      </div>

      <div className="space-y-2">
        <p className="font-medium">Items and quantity</p>
        {items.map((item, i) => (
          <div key={i} className="flex gap-2">
            <Input aria-label="Item name" placeholder="Item name, example: Steel rod 12mm" value={item.name} onChange={(e) => setItem(i, "name", e.target.value)} required />
            <Input aria-label="Quantity" type="number" min="1" className="w-32" value={item.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} required />
            {items.length > 1 && (
              <Button type="button" variant="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>
                Remove
              </Button>
            )}
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setItems([...items, { name: "", quantity: 1 }])}>
          Add another item
        </Button>
      </div>

      <div className="flex gap-2">
        <Button value="submit" disabled={busy}>
          Submit request
        </Button>
        <Button value="draft" variant="secondary" disabled={busy}>
          Save as draft
        </Button>
      </div>
      <p className="text-muted-foreground">A draft stays with you until you submit it. Files can be attached after saving.</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  );
}
