"use client";

import Link from "next/link";
import { useCan } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { money, useApi } from "@/lib/client";

export default function Dashboard() {
  const can = useCan();
  const { data, error } = useApi(can("dashboard:view") ? "dashboard" : null);

  if (!can("dashboard:view")) {
    return (
      <p>
        Go to <Link href="/admin" className="underline">Organizations</Link>.
      </p>
    );
  }
  if (!data) return <p>{error || "Loading..."}</p>;

  const cards = [
    ["Purchase requests", data.purchaseRequests],
    ["Active suppliers", data.activeSuppliers],
    ["Pending approvals", data.pendingApprovals],
    ["Approved purchase orders", data.approvedOrders],
    ["Total procurement spend", money(data.totalSpend)],
    ["Estimated savings (budget minus order)", money(data.estimatedSavings)],
    ["AI requests", data.aiRequests],
    ["Tokens used", data.tokensUsed],
    ["Estimated AI cost", `$${Number(data.aiCostUsd).toFixed(4)}`],
    ["Average processing time", `${data.avgProcessingSeconds} s`],
  ];

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
      {cards.map(([label, value]) => (
        <Card key={label}>
          <CardHeader>
            <CardTitle className="text-sm font-normal text-muted-foreground">{label}</CardTitle>
          </CardHeader>
          <CardContent className="text-xl font-semibold">{value}</CardContent>
        </Card>
      ))}
    </div>
  );
}
