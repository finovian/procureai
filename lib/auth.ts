import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { one } from "./db";

export type Role = "super_admin" | "org_admin" | "manager" | "employee" | "approver";

// orgId is 0 for the super admin, who belongs to no organization and so matches no organization data.
export type User = { id: number; orgId: number; name: string; email: string; role: Role };

const everyone: Role[] = ["org_admin", "manager", "employee", "approver"];

// The one place that says who can do what.
const permissions = {
  "dashboard:view": ["org_admin", "manager", "approver"],
  "request:view": everyone,
  "request:view_all": ["org_admin", "manager", "approver"],
  "request:create": ["org_admin", "manager", "employee"],
  "request:review": ["org_admin", "manager"],
  "request:approve": ["org_admin", "approver"],
  "request:reject": ["org_admin", "manager", "approver"],
  "supplier:view": ["org_admin", "manager", "approver"],
  "supplier:manage": ["org_admin", "manager"],
  "knowledge:view": everyone,
  "knowledge:manage": ["org_admin", "manager"],
  "order:view": ["org_admin", "manager", "approver"],
  "order:manage": ["org_admin", "manager"],
  "user:manage": ["org_admin"],
  "ai:logs": ["org_admin"],
  "org:manage": ["super_admin"],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof permissions;

export function can(user: User, permission: Permission) {
  return (permissions[permission] as Role[]).includes(user.role);
}

// Sent to the browser so it can hide buttons. The API still checks every call.
export function permissionsOf(user: User) {
  return (Object.keys(permissions) as Permission[]).filter((permission) => can(user, permission));
}

function secret() {
  if (!process.env.AUTH_SECRET) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(process.env.AUTH_SECRET);
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}

export async function login(email: string, password: string) {
  const row = await one("select id, password_hash from users where email = $1", [email.toLowerCase()]);
  if (!row || !(await bcrypt.compare(password, row.password_hash))) return null;
  return createToken(row.id);
}

export function createToken(userId: number) {
  return new SignJWT({ userId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("8h").sign(secret());
}

// The user is read from the database on every request, so a role change applies at once.
export async function userFromToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const row = await one<User>('select id, coalesce(org_id, 0) as "orgId", name, email, role from users where id = $1', [payload.userId]);
    return row ?? null;
  } catch {
    return null;
  }
}
