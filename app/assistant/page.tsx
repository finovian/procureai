"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api, useAction, type Row } from "@/lib/client";

export default function Assistant() {
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<Row | null>(null);
  const [done, setDone] = useState("");
  const action = useAction();

  const ask = () =>
    action.run(async () => {
      setReply(null);
      setDone("");
      setReply(await api("assistant", "POST", { question }));
    });

  const confirm = () =>
    action.run(async () => {
      const order = await api(`assistant/confirm/${reply!.confirmId}`, "POST");
      setDone(`Draft order #${order.id} created.`);
    });

  return (
    <>
      <h1 className="text-xl font-semibold">Assistant</h1>
      <p className="text-sm text-muted-foreground">
        Ask about company rules or a supplier. It asks you to confirm before it creates anything. Try: &quot;How many quotations are required?&quot;, &quot;Tell me about supplier Western Metals&quot; or &quot;Draft an order
        for request 12 from supplier 2&quot;.
      </p>
      <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask a question" />
      <Button onClick={ask} disabled={action.busy || question.trim().length < 3}>
        {action.busy ? "Working..." : "Ask"}
      </Button>
      {action.error && <p className="text-sm text-destructive">{action.error}</p>}

      {reply && (
        <div className="space-y-3 rounded border p-4 text-sm">
          {reply.tool && <p className="text-muted-foreground">Tool used: {reply.tool}</p>}
          <p className="whitespace-pre-wrap">{reply.answer}</p>
          {reply.confirmId && !done && (
            <div className="flex gap-2">
              <Button onClick={confirm} disabled={action.busy}>
                Confirm
              </Button>
              <Button variant="outline" onClick={() => setReply(null)}>
                Cancel
              </Button>
            </div>
          )}
          {done && <p>{done}</p>}
          {reply.sources.map((s: Row) => (
            <details key={s.id}>
              <summary className="cursor-pointer text-muted-foreground">Source: {s.title}</summary>
              <p className="whitespace-pre-wrap">{s.content}</p>
            </details>
          ))}
        </div>
      )}
    </>
  );
}
