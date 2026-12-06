"use client";

import Link from "next/link";
import { useCan } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, useAction, useApi, type Row } from "@/lib/client";

export default function Admin() {
  const can = useCan();
  const users = useApi<Row[]>(can("user:manage") ? "users" : null);
  const calls = useApi<Row[]>(can("ai:logs") ? "ai-calls" : null);
  const organizations = useApi<Row[]>(can("org:manage") ? "organizations" : null);
  const action = useAction();

  function create(event: React.FormEvent<HTMLFormElement>, path: string, reload: () => void) {
    event.preventDefault();
    const form = event.currentTarget;
    action.run(async () => {
      await api(path, "POST", Object.fromEntries(new FormData(form)));
      form.reset();
      reload();
    });
  }

  return (
    <>
      {action.error && <p className="text-sm text-destructive">{action.error}</p>}

      {can("org:manage") && (
        <section className="space-y-3">
          <h1 className="text-xl font-semibold">Organizations</h1>
          <Simple heads={["Name", "Users", "Requests"]} rows={(organizations.data ?? []).map((o) => [o.name, o.users, o.requests])} />
          <form onSubmit={(e) => create(e, "organizations", organizations.reload)} className="grid grid-cols-2 gap-2">
            <Input name="name" placeholder="Organization name" required />
            <Input name="adminName" placeholder="Admin name" required />
            <Input name="adminEmail" type="email" placeholder="Admin email" required />
            <Input name="password" type="password" placeholder="Password (8+ characters)" required />
            <Button>Add organization</Button>
          </form>
        </section>
      )}

      {can("user:manage") && (
        <section className="space-y-3">
          <h1 className="text-xl font-semibold">Users</h1>
          <Simple heads={["Name", "Email", "Role"]} rows={(users.data ?? []).map((u) => [u.name, u.email, u.role])} />
          <form onSubmit={(e) => create(e, "users", users.reload)} className="grid grid-cols-2 gap-2">
            <Input name="name" placeholder="Name" required />
            <Input name="email" type="email" placeholder="Email" required />
            <Input name="password" type="password" placeholder="Password (8+ characters)" required />
            <NativeSelect name="role" defaultValue="employee">
              <option value="employee">Employee</option>
              <option value="manager">Procurement Manager</option>
              <option value="approver">Approver</option>
              <option value="org_admin">Organization Admin</option>
            </NativeSelect>
            <Button>Add user</Button>
          </form>
        </section>
      )}

      {can("ai:logs") && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Latest AI calls</h2>
          <Simple
            heads={["Time", "Request", "Step", "Purpose", "Model", "Tokens in/out", "Cost $", "Latency", "Result"]}
            rows={(calls.data ?? []).map((c) => [
              new Date(c.created_at).toLocaleString(),
              c.request_id ? <Link key="r" href={`/requests/${c.request_id}`} className="underline">#{c.request_id}</Link> : "-",
              c.step ? `${c.step.replace("_", " ")} (try ${c.attempt})` : "-",
              c.purpose,
              c.model,
              `${c.input_tokens} / ${c.output_tokens}`,
              Number(c.cost_usd).toFixed(6),
              `${c.latency_ms} ms`,
              c.ok ? "ok" : c.error,
            ])}
          />
        </section>
      )}
    </>
  );
}

function Simple({ heads, rows }: { heads: string[]; rows: React.ReactNode[][] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {heads.map((head) => (
            <TableHead key={head}>{head}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, i) => (
          <TableRow key={i}>
            {row.map((cell, j) => (
              <TableCell key={j}>{cell}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
