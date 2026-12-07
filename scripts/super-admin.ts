/* The super admin (2026-12-01): a CEO-role login that also runs EVERY account —
   sets anyone's password (the CEO's included), and only another super admin can
   change, disable or delete it (lib/permissions.ts assertCanAdministerTarget).
   The app never grants it; this script does.

   No address lives in this file (never commit one). Local clone by default;
   production only with --prod.
     npx tsx --env-file=.env.local scripts/super-admin.ts --email you@x.com --name "Your name"
     npx tsx --env-file=.env scripts/super-admin.ts --prod --email you@x.com
     npx tsx --env-file=.env scripts/super-admin.ts --prod --revoke --email you@x.com

   - A new address makes a new CEO-role account with the flag.
   - An existing CEO-role account whose MAIN address this is (the dev account) keeps its
     name and data and gains the flag.
   - The password is SUPER_PASSWORD if set (10+ characters); otherwise a new
     account gets a generated one, printed once, and an existing account keeps
     its own.
   - --revoke takes the flag away and keeps the account. */
import { randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "@/lib/password";
import { findUserIdByEmail, isEmailShaped, normalizeEmail } from "@/lib/user-emails";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = process.env.DATABASE_URL ?? "";
const local = /127\.0\.0\.1|localhost/.test(url);
if (!local && !flag("--prod")) throw new Error("DATABASE_URL is not the local clone; pass --prod to change production on purpose.");
const host = url.replace(/^[^@]*@/, "").replace(/[/?].*$/, "");

const prisma = new PrismaClient();

/** 18 characters from an alphabet without look-alikes (no 0/O, 1/l/I), in three groups. */
function generatePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const chars = Array.from({ length: 18 }, () => alphabet[randomInt(alphabet.length)]);
  return [chars.slice(0, 6), chars.slice(6, 12), chars.slice(12, 18)].map((g) => g.join("")).join("-");
}

async function main() {
  const email = normalizeEmail(value("--email") ?? "");
  if (!isEmailShaped(email)) throw new Error("--email is missing or not an address");
  const existingId = await findUserIdByEmail(email);
  const existing = existingId
    ? await prisma.user.findUnique({
        where: { id: existingId },
        select: { id: true, role: true, email: true, superAdmin: true, passwordHash: true },
      })
    : null;
  if (existing && existing.email !== email) throw new Error("that address is another account's extra sign-in email; use its main address");
  if (existing && existing.role !== "FOUNDER") throw new Error(`that address belongs to a ${existing.role} account; only a CEO-role account can be the super admin`);

  if (flag("--revoke")) {
    if (!existing?.superAdmin) return console.log(`${host}: that account is not a super admin`);
    await prisma.user.update({
      where: { id: existing.id },
      data: { superAdmin: false },
    });
    return console.log(`${host}: super admin taken away (the account stays, CEO role)`);
  }

  const given = process.env.SUPER_PASSWORD ?? "";
  if (given && given.length < 10) throw new Error("SUPER_PASSWORD must be 10 characters or more");
  // An account that never set a password (an invite) gets one, or it could not sign in.
  const password = given || (existing?.passwordHash ? "" : generatePassword());
  const passwordData = password
    ? {
        passwordHash: await hashPassword(password),
        sessionVersion: { increment: 1 },
      }
    : {};

  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        superAdmin: true,
        disabledAt: null,
        status: "ACTIVE",
        ...passwordData,
      },
    });
    console.log(`${host}: ${existing.superAdmin ? "already the super admin" : "now the super admin"}${password ? "; password set" : "; password unchanged"}`);
  } else {
    const name = (value("--name") ?? "Super admin").trim();
    await prisma.user.create({
      data: {
        email,
        name,
        role: "FOUNDER",
        status: "ACTIVE",
        superAdmin: true,
        passwordHash: (passwordData as { passwordHash: string }).passwordHash,
      },
    });
    console.log(`${host}: super admin created`);
  }
  if (password && !given) console.log(`password (shown once, store it now): ${password}`);
}

main()
  .catch((e) => {
    console.error(String(e));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
