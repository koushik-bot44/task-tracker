/**
 * The super admin (2026-12-01), proven through the running app on the LOCAL
 * clone. It makes its own throwaway accounts — a super admin, two CEO-role
 * accounts and a head of department, all invented — so no real password is
 * ever changed, and removes them at the end.
 *   SCREEN_BASE=http://localhost:3010 npx tsx --env-file=.env.local scripts/check-super-admin.ts   (dev server up)
 *
 *  1. The super admin sets and resets ANY account's password, a CEO-role one included.
 *  2. Nobody else — not a CEO-role account, not a head — sets, resets, disables
 *     or deletes a super admin.
 *  3. A CEO-role account no longer resets another CEO-role account's password
 *     or moves its sign-in email (the doors left open before this change).
 *  4. /api/users shows the flag; the app has no way to grant it.
 */
import { randomBytes } from "node:crypto";
import { PrismaClient, type Role } from "@prisma/client";
import { hashPassword } from "../lib/password";

const BASE = process.env.SCREEN_BASE ?? "http://localhost:3000";
if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? "") || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("This check runs against the local clone and this machine's dev server only. Refusing.");
  process.exit(1);
}

const prisma = new PrismaClient();
const tag = randomBytes(3).toString("hex");
const PASSWORD = `rig-${randomBytes(6).toString("hex")}`;
let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, note = "") => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `  (${note})` : ""}`);
};

type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<{ status: number; body: { error?: string; superAdmin?: boolean; tempPassword?: string } & Record<string, unknown> }>;
async function signIn(email: string, password = PASSWORD): Promise<Api> {
  const r = await fetch(`${BASE}/api/auth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  const cookie = /orbit_session=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1];
  if (!cookie) throw new Error(`${email} could not sign in (${r.status})`);
  return async (path, init = {}) => {
    const res = await fetch(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: { "content-type": "application/json", cookie: `orbit_session=${cookie}` },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}

async function main() {
  const passwordHash = await hashPassword(PASSWORD);
  const make = (name: string, role: Role, superAdmin = false) =>
    prisma.user.create({ data: { email: `rig-sa-${name.toLowerCase().replace(/\s+/g, "-")}-${tag}@orbit.local`, name: `Rig ${name}`, role, superAdmin, passwordHash, status: "ACTIVE" } });
  const made: string[] = [];
  try {
    const sa = await make("Super", "FOUNDER", true);
    const ceoA = await make("Ceo A", "FOUNDER");
    const ceoB = await make("Ceo B", "FOUNDER");
    const head = await make("Head", "HOD");
    const member = await make("Member", "RESOURCE");
    made.push(sa.id, ceoA.id, ceoB.id, head.id, member.id);

    const asSuper = await signIn(sa.email);

    // 1. Powers
    const me = await asSuper("/api/users/me");
    check("the super admin's /api/users/me carries the flag", me.status === 200 && me.body.superAdmin === true);
    for (const [label, target] of [["a CEO-role account", ceoA], ["a head of department", head], ["a team member", member]] as const) {
      const set = await asSuper(`/api/users/${target.id}/password`, { method: "POST", body: { password: PASSWORD } });
      check(`the super admin sets ${label}'s password`, set.status === 200, String(set.status));
    }
    const reset = await asSuper(`/api/users/${ceoB.id}`, { method: "PATCH", body: { reset: true } });
    check("the super admin resets a CEO-role account's password", reset.status === 200 && typeof reset.body.tempPassword === "string", String(reset.status));
    await prisma.user.update({ where: { id: ceoB.id }, data: { passwordHash } });

    // A password set by someone else ends that account's sessions, so sign them in only now.
    const asCeo = await signIn(ceoA.email);
    const asHead = await signIn(head.email);

    // 2. Protection
    const tries: [string, Api, string, { method: string; body?: unknown }][] = [
      ["a CEO-role account cannot set the super admin's password", asCeo, `/api/users/${sa.id}/password`, { method: "POST", body: { password: "taken-over-1" } }],
      ["a CEO-role account cannot reset the super admin's password", asCeo, `/api/users/${sa.id}`, { method: "PATCH", body: { reset: true } }],
      ["a CEO-role account cannot disable the super admin", asCeo, `/api/users/${sa.id}`, { method: "PATCH", body: { disable: true } }],
      ["a CEO-role account cannot rename the super admin", asCeo, `/api/users/${sa.id}`, { method: "PATCH", body: { name: "Taken over" } }],
      ["a CEO-role account cannot delete the super admin", asCeo, `/api/users/${sa.id}`, { method: "DELETE" }],
      ["a head of department cannot set the super admin's password", asHead, `/api/users/${sa.id}/password`, { method: "POST", body: { password: "taken-over-1" } }],
    ];
    for (const [name, api, path, init] of tries) {
      const r = await api(path, init);
      check(name, r.status === 403, `${r.status} ${r.body.error ?? ""}`);
    }
    const after = await prisma.user.findUnique({ where: { id: sa.id }, select: { name: true, disabledAt: true, superAdmin: true } });
    check("the super admin is untouched after all of that", after?.name === "Rig Super" && after.disabledAt === null && after.superAdmin === true);
    await signIn(sa.email).then(
      () => check("the super admin still signs in with its own password", true),
      () => check("the super admin still signs in with its own password", false),
    );

    // 3. The closed hole
    const hole = await asCeo(`/api/users/${ceoB.id}`, { method: "PATCH", body: { reset: true } });
    check("a CEO-role account cannot reset another CEO-role account's password", hole.status === 403, `${hole.status} ${hole.body.error ?? ""}`);
    // ...nor move its sign-in email to an inbox it reads and use Forgot password there.
    const move = await asCeo(`/api/users/${ceoB.id}`, { method: "PATCH", body: { email: `rig-sa-taken-${tag}@orbit.local` } });
    check("a CEO-role account cannot change another CEO-role account's sign-in email", move.status === 403, `${move.status} ${move.body.error ?? ""}`);
    const moved = await asSuper(`/api/users/${ceoB.id}`, { method: "PATCH", body: { email: `rig-sa-moved-${tag}@orbit.local` } });
    check("the super admin can change a CEO-role account's sign-in email", moved.status === 200, String(moved.status));

    // 4. Visible, never grantable
    const list = await asCeo("/api/users");
    const rows = (list.body as unknown as { id: string; superAdmin: boolean }[]) ?? [];
    check("People's list carries the flag", rows.find((u) => u.id === sa.id)?.superAdmin === true && rows.find((u) => u.id === ceoA.id)?.superAdmin === false);
    const grant = await asSuper(`/api/users/${ceoA.id}`, { method: "PATCH", body: { superAdmin: true } });
    const still = await prisma.user.findUnique({ where: { id: ceoA.id }, select: { superAdmin: true } });
    check("the app cannot grant the flag, not even a super admin", still?.superAdmin === false, `PATCH answered ${grant.status}`);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: made } } });
  }
  console.log(`${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

main()
  .catch((e) => {
    console.error(String(e));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
