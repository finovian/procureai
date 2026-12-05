"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RequestForm } from "@/components/request-form";
import { useCan } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money, useApi, type Row } from "@/lib/client";

export default function Requests() {
  const router = useRouter();
  const can = useCan();
  const { data = [], error } = useApi<Row[]>("requests");
  const [creating, setCreating] = useState(false);

  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Purchase requests</h1>
        {can("request:create") && <Button onClick={() => setCreating(!creating)}>{creating ? "Close" : "New request"}</Button>}
      </div>
      {creating && <RequestForm onSaved={(id) => router.push(`/requests/${id}`)} />}
      {error && <p className="text-destructive">{error}</p>}
      <Table>
        <TableHeader>
          <TableRow>
            {["#", "Title", "Department", "Priority", "Budget", "Requester", "Status", "Analysis"].map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{r.id}</TableCell>
              <TableCell>
                <Link href={`/requests/${r.id}`} className="underline">
                  {r.title}
                </Link>
              </TableCell>
              <TableCell>{r.department}</TableCell>
              <TableCell>{r.priority}</TableCell>
              <TableCell>{money(r.budget)}</TableCell>
              <TableCell>{r.requester}</TableCell>
              <TableCell>
                <Badge variant="secondary">{r.status}</Badge>
              </TableCell>
              <TableCell>{r.workflow_status?.replace("_", " ")}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
