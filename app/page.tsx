"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useCan } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { money, useApi } from "@/lib/client";

export default function Dashboard() {
  const can = useCan();
  const router = useRouter();
  const allowed = can("dashboard:view");
  const home = can("org:manage") ? "/admin" : "/requests";
  const { data, error } = useApi(allowed ? "dashboard" : null);

  // Employees and the super admin have no dashboard, so they start on their own page.
  useEffect(() => {
    if (!allowed) router.replace(home);
  }, [allowed, home, router]);

  if (!allowed) return null;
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
