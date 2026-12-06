// Every model call goes through this file: timeout, retry, output validation and usage logging.
import { AsyncLocalStorage } from "node:async_hooks";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { query } from "./db";
import * as mock from "./mock";

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-2";
const USD_PER_MILLION = { input: 0.3, output: 2.5, embedding: 0.2 }; // paid list price, for estimates
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;

// Says which request, workflow step and attempt a model call belongs to. The workflow sets it around each step,
// so every call made inside the step (including searches) is logged with it without passing it through each function.
type Trace = { requestId: number; step: string; attempt: number };
export const trace = new AsyncLocalStorage<Trace>();

export const isMock = () => process.env.AI_PROVIDER === "mock";

function client() {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set (or use AI_PROVIDER=mock)");
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

type Usage = { input: number; output: number };

function withTimeout<T>(promise: Promise<T>) {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("AI request timed out")), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Retry rate limits, server errors, timeouts and badly formed output. Other errors fail at once.
function canRetry(error: unknown) {
  const status = (error as { status?: number }).status;
  if (status) return status === 429 || status >= 500;
  const message = String((error as Error).message);
  return message.includes("timed out") || error instanceof SyntaxError || error instanceof z.ZodError;
}

// Only a short reason is stored, never the prompt or the document text.
function reason(error: unknown) {
  if (error instanceof SyntaxError || error instanceof z.ZodError) return "invalid structured output";
  const status = (error as { status?: number }).status;
  if (status === 429) return "rate limited";
  if (status) return `provider error ${status}`;
  return String((error as Error).message).slice(0, 120);
}

export async function runAi<T>(
  orgId: number,
  purpose: string,
  model: string,
  call: () => Promise<{ data: T; usage: Usage }>,
  waitMs = 1000,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const start = Date.now();
    try {
      const { data, usage } = await withTimeout(call());
      await log(orgId, purpose, model, usage, Date.now() - start, null);
      return data;
    } catch (error) {
      await log(orgId, purpose, model, { input: 0, output: 0 }, Date.now() - start, reason(error));
      if (attempt >= MAX_ATTEMPTS || !canRetry(error)) {
        throw new Error(`The AI step failed (${reason(error)}). Please try again.`);
      }
      const slower = (error as { status?: number }).status === 429 ? 5 : 1; // rate limits need longer
      await new Promise((resolve) => setTimeout(resolve, slower * waitMs * 2 ** (attempt - 1)));
    }
  }
}

async function log(orgId: number, purpose: string, model: string, usage: Usage, latency: number, error: string | null) {
  const price = model === EMBED_MODEL ? USD_PER_MILLION.embedding : USD_PER_MILLION.input;
  const cost = isMock() ? 0 : (usage.input * price + usage.output * USD_PER_MILLION.output) / 1_000_000;
  const where = trace.getStore();
  await query(
    `insert into ai_calls (org_id, purpose, model, input_tokens, output_tokens, cost_usd, latency_ms, ok, error,
                           request_id, step, attempt)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [orgId, purpose, isMock() ? "mock" : model, usage.input, usage.output, cost, latency, error === null, error,
      where?.requestId ?? null, where?.step ?? null, where?.attempt ?? null],
  );
}

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

type Interaction = { usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number } };

const usageOf = (response: Interaction): Usage => ({
  input: response.usage?.total_input_tokens ?? 0,
  output: (response.usage?.total_output_tokens ?? 0) + (response.usage?.total_thought_tokens ?? 0),
});

// Ask for JSON that matches a zod schema. The answer is parsed and validated before anyone uses it.
export function generateJson<S extends z.ZodType>(
  orgId: number,
  purpose: "extraction" | "contract" | "explanation" | "policy" | "answer",
  system: string,
  input: string,
  schema: S,
): Promise<z.infer<S>> {
  return runAi(orgId, purpose, MODEL, async () => {
    if (isMock()) {
      const data = schema.parse(mock.json(purpose, input));
      return { data, usage: { input: estimateTokens(system + input), output: estimateTokens(JSON.stringify(data)) } };
    }
    const jsonSchema = z.toJSONSchema(schema) as Record<string, unknown>;
    delete jsonSchema.$schema;
    const response = await client().interactions.create({
      model: MODEL,
      system_instruction: system,
      input,
      response_format: { type: "text", mime_type: "application/json", schema: jsonSchema },
      store: false,
    });
    return { data: schema.parse(JSON.parse(response.output_text ?? "")), usage: usageOf(response) };
  });
}

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { name: string; args: unknown };

// Let the model pick one of the allowed tools. It only proposes; the caller validates and runs it.
export function chooseTool(
  orgId: number,
  system: string,
  question: string,
  tools: ToolSpec[],
): Promise<{ call: ToolCall | null; text: string }> {
  return runAi(orgId, "tool_choice", MODEL, async () => {
    if (isMock()) {
      return { data: mock.chooseTool(question, tools), usage: { input: estimateTokens(question), output: 20 } };
    }
    const response = await client().interactions.create({
      model: MODEL,
      system_instruction: system,
      input: question,
      tools: tools.map((tool) => ({ type: "function" as const, ...tool })),
      store: false,
    });
    const step = response.steps?.find((item) => item.type === "function_call");
    const call = step && "name" in step && "arguments" in step ? { name: String(step.name), args: step.arguments } : null;
    return { data: { call, text: response.output_text ?? "" }, usage: usageOf(response) };
  });
}

export async function embed(orgId: number, texts: string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (const text of texts) {
    const vector = await runAi(orgId, "embedding", EMBED_MODEL, async () => {
      const usage = { input: estimateTokens(text), output: 0 };
      if (isMock()) return { data: mock.embed(text), usage };
      const response = await client().models.embedContent({
        model: EMBED_MODEL,
        contents: text,
        config: { outputDimensionality: 768 },
      });
      const values = response.embeddings?.[0]?.values;
      if (!values) throw new Error("No embedding returned");
      return { data: values, usage };
    });
    vectors.push(vector);
  }
  return vectors;
}
