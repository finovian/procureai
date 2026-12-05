"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, useAction } from "@/lib/client";

export default function Login() {
  const router = useRouter();
  const { run, busy, error } = useAction();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      await api("login", "POST", { email: form.get("email"), password: form.get("password") });
      router.replace("/");
    });
  }

  return (
    <Card className="mx-auto mt-24 w-96">
      <CardHeader>
        <CardTitle>ProcureAI</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="password">Password</Label>
            <Input id="password" name="password" type="password" required />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button className="w-full" disabled={busy}>
            Log in
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
