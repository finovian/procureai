// Reading uploaded files, splitting them into chunks and searching them (RAG).
import { extractText, getDocumentProxy } from "unpdf";
import { embed } from "./ai";
import { one, query } from "./db";
import { HttpError } from "./errors";

const MAX_BYTES = 2 * 1024 * 1024;

export async function readUpload(file: unknown) {
  if (!(file instanceof File)) throw new HttpError(400, "Choose a file");
  if (file.size > MAX_BYTES) throw new HttpError(400, "File is larger than 2 MB");
  const name = file.name.toLowerCase();
  let text: string;
  if (name.endsWith(".pdf")) {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    text = (await extractText(pdf, { mergePages: false })).text.join("\n\n"); // keeps line breaks
  } else if (name.endsWith(".txt") || name.endsWith(".md")) {
    text = await file.text();
  } else {
    throw new HttpError(400, "Only PDF, TXT and Markdown files are allowed");
  }
  text = text.replaceAll("\u0000", "").trim();
  if (!text) throw new HttpError(400, "No text found in the file");
  return { title: file.name, text };
}

export function chunk(text: string, size = 700) {
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (current && current.length + paragraph.length > size) {
      chunks.push(current);
      current = "";
    }
    current += (current ? "\n\n" : "") + paragraph.trim();
    while (current.length > size * 2) {
      chunks.push(current.slice(0, size));
      current = current.slice(size);
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export async function saveDocument(
  orgId: number,
  kind: string,
  title: string,
  content: string,
  requestId: number | null = null,
) {
  const document = await one<{ id: number }>(
    "insert into documents (org_id, kind, title, content, request_id) values ($1,$2,$3,$4,$5) returning id",
    [orgId, kind, title, content, requestId],
  );
  return document!.id;
}

// Only knowledge documents are indexed for search.
export async function indexDocument(orgId: number, documentId: number, title: string, content: string) {
  const parts = chunk(content);
  const vectors = await embed(orgId, parts.map((part) => `title: ${title} | text: ${part}`));
  for (let i = 0; i < parts.length; i++) {
    await query("insert into chunks (org_id, document_id, content, embedding) values ($1,$2,$3,$4)", [
      orgId,
      documentId,
      parts[i],
      JSON.stringify(vectors[i]),
    ]);
  }
}

export type Source = { id: number; documentId: number; title: string; kind: string; content: string };

// The organization filter is part of the SQL, so another organization's text is never even read.
export async function search(orgId: number, question: string, kinds: string[], limit = 4) {
  const [vector] = await embed(orgId, [`task: search result | query: ${question}`]);
  return query<Source>(
    `select c.id, d.id as "documentId", d.title, d.kind, c.content
       from chunks c join documents d on d.id = c.document_id
      where c.org_id = $1 and d.org_id = $1 and d.kind = any($2)
      order by c.embedding <=> $3
      limit $4`,
    [orgId, kinds, JSON.stringify(vector), limit],
  );
}
