/**
 * The permission matrix, in one file.
 *
 * The UI hides things; this decides them. Every rule here is enforced on the
 * server inside a route handler, and the client is free to be wrong — hiding a
 * button is a courtesy, not a control.
 *
 * Roles (phase 14 walls + the phase 48 chain + the 2026-09 restructure):
 *
 *   FOUNDER    the top of the chain. Sees and acts on everything; sets the
 *              project % by hand; records review outcomes. Exactly one.
 *   HOD        full authority over the projects filed in the department(s)
 *              they head, nothing beyond it.
 *   MANAGER    runs projects, SILOED to the ones they own or may manage.
 *   TEAM_LEAD  sees every project; gives tasks to anyone.
 *   RESOURCE   ("Team member") does the work; gives tasks to anyone on the
 *              projects they are on.
 *   ADMIN      runs ACCOUNTS only. Sees NO project, task, calendar or people
 *              placement.
 *   PERSON     the Well Being wall. Touches nothing here.
 */
import type { Role, User } from "@prisma/client";
import { HttpError } from "@/lib/session";
import {
  ROLE_RANK,
  canAdministerAccountsRole,
  isExecutiveRole,
  canSeeUserListRole,
  isAdminRole,
  isLeadOrAboveRole,
  isManagerRole,
} from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { ensureMember, isOnProject } from "@/lib/project-people";

export const CAN_LEAD: Role[] = ["FOUNDER", "CO_FOUNDER", "HOD", "MANAGER", "TEAM_LEAD"];

export function isManager(user: { role: Role }): boolean {
  return isManagerRole(user.role);
}

export function isAdmin(user: { role: Role }): boolean {
  return isAdminRole(user.role);
}

/** The chain and leads. Admin is NOT here (phase 14 — no project access). */
export function isLeadOrAbove(user: { role: Role }): boolean {
  return isLeadOrAboveRole(user.role);
}

export function assertManager(user: { role: Role }, what = "Managers only") {
  if (!isManager(user)) throw new HttpError(403, what);
}

export function assertAdmin(user: { role: Role }, what = "Admins only") {
  if (!isAdmin(user)) throw new HttpError(403, what);
}

/**
 * ONE assignment rule (restructure): anyone on a project may give a task to
 * anyone on it. The chain and leads may also give one to someone not yet on
 * the project — that person is added to it in the same breath. A team member
 * naming someone outside the project gets a plain answer, not a 403.
 *
 * Returns nothing; throws 400/403 with copy the founder would use. The caller
 * has already checked that the actor can SEE the project.
 */
export async function assertCanAssign(
  actor: Pick<User, "id" | "role">,
  projectId: string,
  nextAssigneeId: string | null,
): Promise<void> {
  const actorOn = isLeadOrAbove(actor) || (await isOnProject(actor.id, projectId));
  if (!actorOn) throw new HttpError(403, "You're not on this project.");
  if (nextAssigneeId === null) return;

  const target = await prisma.user.findUnique({
    where: { id: nextAssigneeId },
    select: { id: true, role: true, disabledAt: true, status: true },
  });
  // Phase 35: a PERSON is not a work account and can never be assigned work.
  if (!target || target.disabledAt || target.status !== "ACTIVE" || target.role === "PERSON" || target.role === "ADMIN") {
    throw new HttpError(400, "Pick someone who is active on Orbit.");
  }
  if (await isOnProject(target.id, projectId)) return;
  if (isLeadOrAbove(actor)) {
    await ensureMember(projectId, target.id);
    return;
  }
  throw new HttpError(400, "Pick someone on this project, or ask a manager to add them.");
}

/** Who may READ the people list. */
export function assertCanListUsers(user: { role: Role }) {
  if (!canSeeUserListRole(user.role)) throw new HttpError(403, "Not allowed");
}

/**
 * Who may create/invite an account, and with which role (phase 21; phase 48
 * adds the rank rule). Chain actors create strictly below their own rank —
 * The ADMIN actor keeps manager-and-below. FOUNDER and PERSON are
 * never mintable here.
 */
export function assertCanCreateUserWithRole(actor: { role: Role }, newRole: Role) {
  if (!canAdministerAccountsRole(actor.role)) {
    throw new HttpError(403, "You don't have permission to create accounts");
  }
  if (newRole === "FOUNDER") {
    throw new HttpError(403, "A founder account can't be created from here.");
  }
  // A co-founder shares the CEO's sight, so only the CEO may appoint one.
  if (newRole === "CO_FOUNDER" && actor.role !== "FOUNDER") {
    throw new HttpError(403, "Only the CEO can appoint an associate.");
  }
  if (newRole === "ADMIN" && !isAdmin(actor)) {
    throw new HttpError(403, "Only an admin can create an admin account.");
  }
  if (newRole === "PERSON") {
    throw new HttpError(403, "A person account is created from the Well Being tab.");
  }
  if (newRole === "HOD" || newRole === "MANAGER" || newRole === "TEAM_LEAD" || newRole === "RESOURCE") {
    const ceiling = isAdmin(actor)
      ? ROLE_RANK.MANAGER
      : isExecutiveRole(actor.role)
        ? ROLE_RANK.FOUNDER
        : ROLE_RANK[actor.role] - 1;
    if (ROLE_RANK[newRole] > ceiling) {
      throw new HttpError(403, "You can only create accounts below your own level.");
    }
  }
}

/**
 * The rank a role may be GRANTED by this actor (work model, closes the hole
 * where PATCH role checked the target's OLD rank only): the same ceiling as
 * creating an account — strictly below your own level; the admin up to manager.
 */
export function assertCanGrantRole(actor: { role: Role }, newRole: Role) {
  assertCanCreateUserWithRole(actor, newRole);
}

/**
 * Who may change how a CEO-role account signs in — its password (set by hand or
 * reset) or its sign-in email? The account itself (from Account) or a super
 * admin. Before 2026-12-01 a second CEO-role account could "Reset password" on
 * the CEO although "Set a password" refused it, or move the CEO's email to its
 * own inbox and use Forgot password: one rule now closes every door.
 */
export function assertCanChangeSignInOf(actor: { id: string; superAdmin: boolean }, target: { id: string; role: Role }, what: "password" | "sign-in email") {
  if (target.role === "FOUNDER" && actor.id !== target.id && !actor.superAdmin) {
    throw new HttpError(403, `Only the CEO can change the CEO's ${what}.`);
  }
}

/**
 * Who may disable/enable, reset, re-role, place or delete a GIVEN account.
 * A super admin may do all of it to anyone; only a super admin to a super admin.
 * Only an ADMIN may touch the ADMIN account; only the FOUNDER the FOUNDER
 * account; chain actors administer strictly lower ranks; the admin keeps
 * manager-and-below. Work model: a head or manager reaches only the people
 * in their OWN department (or one they head) — an HOD of Accounts cannot set
 * a password in Operations — and nobody administers a Well Being PERSON here.
 */
export async function assertCanAdministerTarget(
  actor: { id: string; role: Role; departmentId?: string | null; superAdmin: boolean },
  target: { id: string; role: Role; departmentId?: string | null; superAdmin: boolean },
): Promise<void> {
  if (!canAdministerAccountsRole(actor.role)) {
    throw new HttpError(403, "You don't have permission to manage accounts");
  }
  if (target.role === "PERSON") {
    throw new HttpError(403, "A person account is managed from Well Being.");
  }
  // The super admin (2026-12-01) runs every account and answers only to another super admin.
  if (target.superAdmin && !actor.superAdmin) {
    throw new HttpError(403, "Only a super admin can change this account.");
  }
  if (actor.superAdmin) return;
  if (actor.role === "HOD" || actor.role === "MANAGER") {
    const headed = actor.role === "HOD" ? await prisma.department.findMany({ where: { hodId: actor.id }, select: { id: true } }) : [];
    const mine = new Set<string>([...(actor.departmentId ? [actor.departmentId] : []), ...headed.map((d) => d.id)]);
    // An unplaced person may be placed by any account admin; a placed one only by their own chain.
    if (target.departmentId && !mine.has(target.departmentId) && target.id !== actor.id) {
      throw new HttpError(403, "You can only manage accounts in your own department.");
    }
  }
  if (isAdminRole(target.role) && !isAdmin(actor)) {
    throw new HttpError(403, "Only an admin can manage the admin account.");
  }
  if (target.role === "FOUNDER" && actor.role !== "FOUNDER") {
    throw new HttpError(403, "Only the founder can manage the founder account.");
  }
  if (!isAdminRole(target.role) && !isAdmin(actor)) {
    const actorRank = ROLE_RANK[actor.role];
    const targetRank = ROLE_RANK[target.role];
    if (targetRank >= actorRank && target.role !== "FOUNDER") {
      throw new HttpError(403, "You can only manage accounts below your own level.");
    }
  }
  if (!isAdminRole(target.role) && isAdmin(actor)) {
    if (ROLE_RANK[target.role] > ROLE_RANK.MANAGER) {
      throw new HttpError(403, "Department head accounts are managed by the CEO.");
    }
  }
}

/**
 * Where may this actor place someone (2026-09-11)? The CEO, a co-founder and the
 * admin anywhere, or not yet. A head or a manager only in their own department
 * or one they head — and not "not placed", because an unplaced person drops out
 * of their People list, so they could no longer reshare the link or change them.
 */
export async function assertCanPlaceInDepartment(
  actor: { id: string; role: Role; departmentId?: string | null },
  departmentId: string | null | undefined,
): Promise<void> {
  if (actor.role !== "HOD" && actor.role !== "MANAGER") return;
  const headed = actor.role === "HOD" ? await prisma.department.findMany({ where: { hodId: actor.id }, select: { id: true } }) : [];
  const mine = new Set<string>([...(actor.departmentId ? [actor.departmentId] : []), ...headed.map((d) => d.id)]);
  if (!departmentId) {
    if (mine.size) throw new HttpError(400, "Pick their department — one you run.");
    return;
  }
  if (!mine.has(departmentId)) throw new HttpError(403, "You can only place people in a department you run.");
}
