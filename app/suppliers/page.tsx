"use client";

import { useState } from "react";
import { useCan } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, money, useAction, useApi, type Row } from "@/lib/client";

export default function Suppliers() {
  const can = useCan();
  const [search, setSearch] = useState("");
  const [active, setActive] = useState("");
  const { data = [], error, reload } = useApi<Row[]>(`suppliers?search=${encodeURIComponent(search)}&active=${active}`);
  const [compared, setCompared] = useState<Row[]>([]);
  const [editing, setEditing] = useState<Row | null>(null);
  const action = useAction();

  // Tick a supplier to add it, with its quotation history, to the side by side view.
  const toggle = (supplier: Row) =>
    action.run(async () => {
      if (compared.some((c) => c.supplier.id === supplier.id)) {
        setCompared(compared.filter((c) => c.supplier.id !== supplier.id));
      } else {
        setCompared([...compared, await api(`suppliers/${supplier.id}`)]);
      }
    });

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "");
    const body = {
      name: text("name"),
      email: text("email"),
      phone: text("phone"),
      products: text("products").split(",").map((p) => p.trim()).filter(Boolean),
      paymentTermsDays: Number(text("paymentTermsDays")),
      onTimeRate: Number(text("onTimeRate")),
      rating: Number(text("rating")),
      active: form.get("active") === "on",
    };
    action.run(async () => {
      await api(editing?.id ? `suppliers/${editing.id}` : "suppliers", editing?.id ? "PATCH" : "POST", body);
      setEditing(null);
      reload();
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">Suppliers</h1>
        <Input placeholder="Search name or product" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
        <NativeSelect value={active} onChange={(e) => setActive(e.target.value)}>
          <option value="">All</option>
          <option value="yes">Active</option>
          <option value="no">Inactive</option>
        </NativeSelect>
        {can("supplier:manage") && <Button onClick={() => setEditing({ active: true })}>Add supplier</Button>}
      </div>
      {(error || action.error) && <p className="text-sm text-destructive">{error || action.error}</p>}

      {editing && (
        <form key={editing.id ?? "new"} onSubmit={save} className="grid grid-cols-2 gap-2 rounded border p-4 text-sm">
          <Input name="name" placeholder="Name" defaultValue={editing.name} required />
          <Input name="email" placeholder="Email" defaultValue={editing.email} />
          <Input name="phone" placeholder="Phone" defaultValue={editing.phone} />
          <Input name="products" placeholder="Products, comma separated" defaultValue={editing.products?.join(", ")} />
          <label>
            Payment terms (days)
            <Input name="paymentTermsDays" type="number" defaultValue={editing.payment_terms_days ?? 30} />
          </label>
          <label>
            On-time delivery %
            <Input name="onTimeRate" type="number" step="0.1" defaultValue={editing.on_time_rate ?? 80} />
          </label>
          <label>
            Rating (0-5)
            <Input name="rating" type="number" step="0.1" defaultValue={editing.rating ?? 3} />
          </label>
          <label className="flex items-center gap-2">
            <input name="active" type="checkbox" defaultChecked={editing.active} /> Active
          </label>
          <Button disabled={action.busy}>Save</Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      )}

      {compared.length > 0 && (
        <div className="grid gap-3 md:grid-cols-3">
          {compared.map(({ supplier, quotations }) => (
            <div key={supplier.id} className="rounded border p-3 text-sm">
              <p className="font-semibold">{supplier.name}</p>
              <p>Rating {supplier.rating} / 5</p>
              <p>On time {supplier.on_time_rate}%</p>
              <p>Payment terms {supplier.payment_terms_days} days</p>
              <p>{supplier.email} {supplier.phone}</p>
              <p>{supplier.products.join(", ")}</p>
              <p className="mt-2 font-semibold">Past quotations ({quotations.length})</p>
              {quotations.map((q: Row) => (
                <p key={q.id}>
                  #{q.request_id} {q.title}: {q.total ? money(q.total) : "not extracted"}
                </p>
              ))}
            </div>
          ))}
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            {["Compare", "Name", "Products", "Credit", "On time", "Rating", "Status", ""].map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((s) => (
            <TableRow key={s.id}>
              <TableCell>
                <input type="checkbox" checked={compared.some((c) => c.supplier.id === s.id)} onChange={() => toggle(s)} />
              </TableCell>
              <TableCell>{s.name}</TableCell>
              <TableCell>{s.products.join(", ")}</TableCell>
              <TableCell>{s.payment_terms_days} days</TableCell>
              <TableCell>{s.on_time_rate}%</TableCell>
              <TableCell>{s.rating}</TableCell>
              <TableCell>{s.active ? "active" : "inactive"}</TableCell>
              <TableCell>
                {can("supplier:manage") && (
                  <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                    Edit
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
