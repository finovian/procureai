import { Pool, types } from "pg";

types.setTypeParser(1700, Number); // numeric columns as numbers
types.setTypeParser(20, Number); // count(*) as a number
types.setTypeParser(1082, (value) => value); // dates as "YYYY-MM-DD"

const globalForPool = globalThis as unknown as { pool?: Pool };

function pool() {
  globalForPool.pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return globalForPool.pool;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool().query(sql, params);
  return result.rows as T[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(sql, params);
  return rows[0];
}

export async function closePool() {
  await globalForPool.pool?.end();
  globalForPool.pool = undefined;
}
