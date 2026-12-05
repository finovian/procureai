"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, type Row } from "@/lib/client";

const UserContext = createContext<Row>({ permissions: [] });
export const useUser = () => useContext(UserContext);
export const useCan = () => {
  const user = useUser();
  return (permission: string) => user.permissions.includes(permission);
};

const links = [
  ["/", "Dashboard", "dashboard:view"],
  ["/requests", "Requests", "request:view"],
  ["/suppliers", "Suppliers", "supplier:view"],
  ["/knowledge", "Knowledge", "knowledge:manage"],
  ["/assistant", "Assistant", "knowledge:manage"],
  ["/orders", "Orders", "order:view"],
  ["/admin", "Users", "user:manage"],
  ["/admin", "Organizations", "org:manage"],
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<Row | null>(null);
  const onLogin = path === "/login";

  useEffect(() => {
    if (onLogin) return;
    api("me").then(setUser, () => router.replace("/login"));
  }, [onLogin, router, path]);

  if (onLogin) return <>{children}</>;
  if (!user) return <p className="p-6">Loading...</p>;

  return (
    <UserContext.Provider value={user}>
      <header className="flex flex-wrap items-center gap-4 border-b px-6 py-3 text-sm">
        <strong>ProcureAI</strong>
        {links
          .filter(([, , permission]) => user.permissions.includes(permission))
          .map(([href, label]) => (
            <Link key={label} href={href} className={path === href ? "font-semibold underline" : "text-muted-foreground"}>
              {label}
            </Link>
          ))}
        <span className="ml-auto text-muted-foreground">
          {user.name} ({user.role})
        </span>
        {user.mockAi && <Badge variant="destructive">Mock AI</Badge>}
        <Button
          variant="outline"
          size="sm"
          onClick={() => api("logout", "POST").then(() => router.replace("/login"))}
        >
          Log out
        </Button>
      </header>
      <main className="mx-auto w-full max-w-5xl space-y-6 p-6">{children}</main>
    </UserContext.Provider>
  );
}
