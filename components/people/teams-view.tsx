"use client";

import { LayoutGrid, List, Pencil, Plus, Search } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TeamSheet } from "@/components/people/team-sheet";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { DepartmentMark } from "@/components/ui/department-mark";
import { EmptyState, ErrorState } from "@/components/ui/empty-state";
import { Face } from "@/components/ui/face";
import { inputClass } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { useGroups } from "@/lib/hooks/use-work";
import { ROLE_RANK, isExecutiveRole, wearsNoDesignation } from "@/lib/roles";
import { ROLE_LABEL, type AssignmentGroupDTO, type DepartmentDTO, type UserDTO, type UserRole } from "@/lib/types";

type Layout = "grid" | "list";
const LAYOUT_KEY = "orbit.people.teams.layout";
/** Past this many, a box of people folds behind "Show all". */
const FOLD_AT = 12;
/** The selected card: a flush ring, so it never reads as the keyboard focus ring (offset 2px). */
const SELECTED_RING = { boxShadow: "0 0 0 2px var(--primary), var(--shadow-1)" };

/** Someone on the chart: what the team record says, filled in from the people list when we have them. */
type Member = { id: string; name: string; role: UserRole; pending: boolean; superAdmin: boolean };

/**
 * One thing to pick at the top: a team, or the people of a department who are on
 * no team yet (`team` null), or everyone not placed in a department (`departmentId` null).
 */
type Entry = {
  key: string;
  team: AssignmentGroupDTO | null;
  name: string;
  departmentId: string | null;
  departmentName: string;
  head: Member | null;
  lead: Member | null;
  /** Everyone in the box under the lead (the lead is not repeated here). */
  members: Member[];
};

const looseKey = (departmentId: string | null) => `loose-${departmentId ?? "none"}`;

/**
 * People → Teams (2026-12-01), what People opens on: every team at the top, as
 * cards or as a list, then whoever is on no team yet, so nobody is missing; under
 * it the chosen one's structure — the department and its head, the team's lead,
 * the people on it. Only real relationships are drawn. Picking, searching and
 * switching cards/list never leave the page.
 */
export function TeamsView({
  me,
  users,
  departments,
  canOpenPerson,
  onOpenPerson,
}: {
  me: UserDTO;
  users: UserDTO[];
  departments: DepartmentDTO[];
  canOpenPerson: (person: { role: UserRole; superAdmin: boolean }) => boolean;
  onOpenPerson: (id: string) => void;
}) {
  const { data: groups, isLoading, isError, refetch } = useGroups();
  const pathname = usePathname();
  const params = useSearchParams();
  const chartRef = useRef<HTMLElement>(null);

  const [layout, setLayout] = useState<Layout>("grid");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(LAYOUT_KEY) === "list") setLayout("list");
    } catch {
      // Storage blocked (private mode): cards it is.
    }
  }, []);
  const chooseLayout = (next: Layout) => {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Not remembered this time; the switch still works.
    }
  };

  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<{ group: AssignmentGroupDTO | null; departmentId: string; membersOnly: boolean } | null>(null);

  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const deptById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);
  const teams = useMemo(() => groups ?? [], [groups]);

  const entries = useMemo<Entry[]>(() => {
    const memberOf = (m: { id: string; name: string; role: UserRole }): Member => {
      const u = byId.get(m.id);
      return { id: m.id, name: u?.name ?? m.name, role: u?.role ?? m.role, pending: u?.status === "PENDING", superAdmin: u?.superAdmin ?? false };
    };
    const headOf = (id: string | null, name: string | null): Member | null => {
      if (!id) return null;
      const u = byId.get(id);
      return u ? memberOf(u) : name ? { id, name, role: "HOD", pending: false, superAdmin: false } : null;
    };

    // Departments in the company's order: the list the caller sees, then any a team names.
    const order = new Map<string, { name: string; headId: string | null; headName: string | null }>();
    for (const d of departments) order.set(d.id, { name: d.name, headId: d.hodId, headName: d.hodName });
    for (const g of teams) if (!order.has(g.departmentId)) order.set(g.departmentId, { name: g.departmentName, headId: g.departmentHeadId, headName: g.departmentHeadName });

    // Whoever is on no team: placed people who are not a head (a head is on every chart of
    // their department). The CEO and co-founders sit above the departments, so an unplaced
    // one is not "missing"; anyone else unplaced is.
    const onATeam = new Set<string>();
    for (const g of teams) {
      for (const m of g.members) onATeam.add(m.id);
      if (g.leadId) onATeam.add(g.leadId);
    }
    const heads = new Set([...order.values()].map((d) => d.headId).filter((id): id is string => Boolean(id)));
    const loose = new Map<string | null, Member[]>();
    for (const u of users) {
      if (u.disabledAt || onATeam.has(u.id) || heads.has(u.id)) continue;
      if (!u.departmentId && wearsNoDesignation(u.role)) continue;
      const k = u.departmentId ?? null;
      if (k && !order.has(k)) order.set(k, { name: u.departmentName ?? "Department", headId: null, headName: null });
      loose.set(k, [...(loose.get(k) ?? []), memberOf(u)]);
    }

    const out: Entry[] = [];
    for (const [departmentId, d] of order) {
      for (const g of teams.filter((t) => t.departmentId === departmentId)) {
        const leadRow = g.leadId ? (g.members.find((m) => m.id === g.leadId) ?? (g.leadName ? { id: g.leadId, name: g.leadName, role: "TEAM_LEAD" as UserRole } : null)) : null;
        out.push({
          key: g.id,
          team: g,
          name: g.name,
          departmentId,
          departmentName: g.departmentName,
          head: headOf(g.departmentHeadId, g.departmentHeadName),
          lead: leadRow ? memberOf(leadRow) : null,
          members: g.members.filter((m) => m.id !== g.leadId).map(memberOf),
        });
      }
      const rest = loose.get(departmentId);
      if (rest?.length) out.push({ key: looseKey(departmentId), team: null, name: "Not on a team", departmentId, departmentName: d.name, head: headOf(d.headId, d.headName), lead: null, members: rest });
    }
    const unplaced = loose.get(null);
    if (unplaced?.length) out.push({ key: looseKey(null), team: null, name: "Not placed yet", departmentId: null, departmentName: "", head: null, lead: null, members: unplaced });
    return out;
  }, [teams, users, departments, byId]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => (!q ? entries : entries.filter((e) => [e.name, e.departmentName, e.lead?.name ?? "", ...e.members.map((m) => m.name)].some((t) => t.toLowerCase().includes(q)))),
    [entries, q],
  );

  // The choice lives in the address, so a reload or a shared link keeps it. While a
  // search runs, the chart follows what the list shows — never a hidden team.
  const selectedKey = params.get("team");
  const pool = q ? shown : entries;
  const selected = pool.find((e) => e.key === selectedKey) ?? pool[0] ?? null;

  const select = useCallback(
    (key: string | null, reveal: boolean) => {
      const next = new URLSearchParams(window.location.search);
      next.delete("view");
      if (key) next.set("team", key);
      else next.delete("team");
      const qs = next.toString();
      // In place, no server round trip: the highlight moves on the tap (Next keeps useSearchParams in step).
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
      if (!reveal) return;
      // On a phone the structure is below the fold: bring it up once, gently.
      requestAnimationFrame(() => {
        const el = chartRef.current;
        if (!el || el.getBoundingClientRect().top < window.innerHeight * 0.7) return;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      });
    },
    [pathname],
  );

  const otherTeams = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const g of teams) for (const m of g.members) map.set(m.id, [...(map.get(m.id) ?? []), g.id]);
    const names = new Map(teams.map((g) => [g.id, g.name]));
    return (personId: string, except: string | null) => (map.get(personId) ?? []).filter((id) => id !== except).map((id) => names.get(id) ?? "");
  }, [teams]);

  // Who may shape teams: the CEO anywhere, a head in the departments they head
  // (server: assertCanShapeDepartment); a team's own lead may change who is on it.
  const executive = isExecutiveRole(me.role);
  const headed = useMemo(() => departments.filter((d) => d.hodId === me.id), [departments, me.id]);
  const shapes = (departmentId: string | null) => Boolean(departmentId) && (executive || (me.role === "HOD" && headed.some((d) => d.id === departmentId)));
  const createIn = executive ? departments : me.role === "HOD" ? headed : [];

  // Anyone placed in the department may be on its teams, its head too (wherever the head is placed).
  const peopleOf = useCallback(
    (departmentId: string) => {
      const hodId = deptById.get(departmentId)?.hodId ?? teams.find((g) => g.departmentId === departmentId)?.departmentHeadId ?? null;
      return users.filter((u) => !u.disabledAt && (u.departmentId === departmentId || u.id === hodId));
    },
    [users, deptById, teams],
  );

  const teamCount = teams.length;
  const looseCount = entries.filter((e) => !e.team).reduce((n, e) => n + e.members.length, 0);

  const editFor = (e: Entry) => {
    if (!e.team) return shapes(e.departmentId) ? () => setSheet({ group: null, departmentId: e.departmentId!, membersOnly: false }) : null;
    if (shapes(e.departmentId)) return () => setSheet({ group: e.team, departmentId: e.team!.departmentId, membersOnly: false });
    if (e.team.leadId === me.id) return () => setSheet({ group: e.team, departmentId: e.team!.departmentId, membersOnly: true });
    return null;
  };
  const selectedEdit = selected ? editFor(selected) : null;

  return (
    <div>
      <div className="flex items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" strokeWidth={2} aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Find a team or a person" className={cn(inputClass, "pl-10")} />
        </label>
        <div role="group" aria-label="Show teams as" className="flex h-11 shrink-0 items-center gap-1 rounded-input bg-hover p-1">
          {(
            [
              ["grid", "Cards", LayoutGrid],
              ["list", "List", List],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={layout === value}
              aria-label={label}
              title={label}
              onClick={() => chooseLayout(value)}
              className={cn("press grid h-9 w-9 place-items-center rounded-[10px]", layout === value ? "bg-surface text-ink shadow-e1" : "text-muted hover:text-ink")}
            >
              <Icon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
            </button>
          ))}
        </div>
        {createIn.length > 0 ? (
          <Button
            variant="primary"
            icon={<Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />}
            onClick={() => setSheet({ group: null, departmentId: createIn.length === 1 ? createIn[0].id : "", membersOnly: false })}
          >
            Team
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2" aria-hidden>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : isError && !groups ? (
        <div className="mt-5">
          <ErrorState onRetry={() => void refetch()} />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          className="mt-5"
          title="No teams yet"
          body={createIn.length > 0 ? "A team sits inside a department: a name, a lead and the people on it." : "Teams appear here once the CEO or a head of department makes one."}
        />
      ) : (
        <>
          <p className="mb-2 mt-5 px-1 text-micro font-semibold uppercase tracking-wider text-muted" aria-live="polite">
            {q
              ? `${shown.length} of ${entries.length} shown`
              : `${teamCount} ${teamCount === 1 ? "team" : "teams"}${looseCount ? ` · ${looseCount} ${looseCount === 1 ? "person" : "people"} on no team` : ""}`}
          </p>
          {shown.length === 0 ? (
            <p className="px-1 text-sm text-muted">No team or person matches “{query.trim()}”.</p>
          ) : layout === "grid" ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {shown.map((e) => (
                <li key={e.key}>
                  <EntryCard entry={e} selected={e.key === selected?.key} onSelect={() => select(e.key, true)} />
                </li>
              ))}
            </ul>
          ) : (
            <EntryList entries={shown} selectedKey={selected?.key ?? null} onSelect={(key) => select(key, true)} />
          )}

          {selected ? (
            <section ref={chartRef} aria-labelledby="team-structure-title" className="mt-8 scroll-mt-4">
              <h2 className="mb-2 px-1 text-micro font-semibold uppercase tracking-wider text-muted">Team structure</h2>
              <Card className="p-4 sm:p-6">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 id="team-structure-title" className="truncate text-section font-semibold text-ink">
                      {selected.name}
                    </h3>
                    {selected.departmentName ? <p className="mt-0.5 text-micro text-muted">{selected.departmentName}</p> : null}
                  </div>
                  {selected.team && !selected.team.active ? <Chip>Paused</Chip> : null}
                  {selectedEdit ? (
                    <Button variant="secondary" icon={selected.team ? <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden /> : <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />} onClick={selectedEdit}>
                      {!selected.team ? "Make a team" : shapes(selected.departmentId) ? "Edit" : "Edit members"}
                    </Button>
                  ) : null}
                </div>
                <StructureChart
                  key={selected.key}
                  entry={selected}
                  otherTeams={(id) => otherTeams(id, selected.team?.id ?? null)}
                  canOpen={(m) => byId.has(m.id) && canOpenPerson(m)}
                  onOpen={onOpenPerson}
                  onEdit={selected.team ? selectedEdit : null}
                />
              </Card>
            </section>
          ) : null}
        </>
      )}

      {sheet ? (
        <TeamSheet
          open
          onClose={() => setSheet(null)}
          group={sheet.group}
          departmentId={sheet.departmentId}
          departments={createIn.map((d) => ({ id: d.id, name: d.name }))}
          peopleOf={peopleOf}
          membersOnly={sheet.membersOnly}
          onSaved={(t) => select(t.id, false)}
          onRemoved={() => select(null, false)}
        />
      ) : null}
    </div>
  );
}

function countPeople(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

/** Faces side by side, then "+N". Not overlapped: an overlap hides the second initial ("AM" reads "AN"). */
function FaceRow({ names, max, countRest = true }: { names: string[]; max: number; countRest?: boolean }) {
  if (names.length === 0) return null;
  const rest = countRest ? names.length - max : 0;
  return (
    <span className="flex items-center gap-1">
      {names.slice(0, max).map((n, i) => (
        <Face key={`${n}-${i}`} name={n} size="sm" />
      ))}
      {rest > 0 ? <span className="ml-0.5 text-micro font-medium text-muted">+{rest}</span> : null}
    </span>
  );
}

const everyone = (e: Entry) => [...(e.lead ? [e.lead] : []), ...e.members];

/** A team as a card: where it sits, who leads it, who is on it. People on no team get a dashed card. */
function EntryCard({ entry, selected, onSelect }: { entry: Entry; selected: boolean; onSelect: () => void }) {
  const people = everyone(entry);
  const loose = !entry.team;
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      style={selected && !loose ? SELECTED_RING : undefined}
      className={cn(
        "press flex h-full w-full flex-col gap-3 p-4 text-left",
        loose ? cn("rounded-card border-2 border-dashed", selected ? "border-primary bg-primary-soft" : "border-line") : "card",
      )}
    >
      <span className="flex w-full items-start gap-3">
        {entry.departmentName ? <DepartmentMark name={entry.departmentName} size="sm" /> : null}
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-row font-semibold", loose ? "text-muted" : "text-ink")}>{entry.name}</span>
          {entry.departmentName ? <span className="block truncate text-micro text-muted">{entry.departmentName}</span> : null}
        </span>
        {entry.team && !entry.team.active ? <Chip>Paused</Chip> : null}
      </span>
      {loose ? null : (
        <span className="flex w-full items-center gap-2">
          {entry.lead ? (
            <>
              <Face name={entry.lead.name} size="sm" />
              <span className="min-w-0 truncate text-sm text-ink">{entry.lead.name}</span>
              <span className="shrink-0 text-micro text-muted">Lead</span>
            </>
          ) : (
            <span className="text-sm text-muted">No lead yet</span>
          )}
        </span>
      )}
      <span className="mt-auto flex w-full items-center justify-between gap-2">
        <FaceRow names={people.map((m) => m.name)} max={4} />
        <span className="shrink-0 text-micro tabular-nums text-muted">{countPeople(people.length)}</span>
      </span>
    </button>
  );
}

/** Every team as one row each: compact for many teams, columns on a wide screen. */
function EntryList({ entries, selectedKey, onSelect }: { entries: Entry[]; selectedKey: string | null; onSelect: (key: string) => void }) {
  const cols = "sm:grid sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_10rem] sm:items-center sm:gap-3";
  return (
    <Card className="overflow-hidden">
      <div aria-hidden className={cn("hidden border-b border-line px-4 py-2 text-micro font-medium text-muted", cols)}>
        <span>Team</span>
        <span>Lead</span>
        <span>People</span>
      </div>
      <ul className="divide-y divide-line">
        {entries.map((e) => {
          const on = e.key === selectedKey;
          const people = everyone(e);
          return (
            <li key={e.key}>
              <button
                type="button"
                aria-current={on ? "true" : undefined}
                onClick={() => onSelect(e.key)}
                className={cn("press flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left", cols, on && "bg-primary-soft shadow-[inset_3px_0_0_var(--primary)]")}
              >
                <span className="flex min-w-0 flex-1 items-center gap-3">
                  {e.departmentName ? <DepartmentMark name={e.departmentName} size="sm" /> : <span className="h-7 w-7 shrink-0 rounded-lg border-2 border-dashed border-line" aria-hidden />}
                  <span className="min-w-0">
                    <span className={cn("block truncate text-row font-medium", e.team ? "text-ink" : "text-muted")}>
                      {e.name}
                      {e.team && !e.team.active ? <span className="ml-2 text-micro font-normal text-muted">paused</span> : null}
                    </span>
                    <span className="block truncate text-micro text-muted">
                      {e.departmentName || "No department"}
                      {/* On a phone the other columns fold into this line. */}
                      <span className="sm:hidden">
                        {e.lead ? ` · Lead: ${e.lead.name}` : ""} · {countPeople(people.length)}
                      </span>
                    </span>
                  </span>
                </span>
                <span className="hidden min-w-0 items-center gap-2 sm:flex">
                  {e.lead ? (
                    <>
                      <Face name={e.lead.name} size="sm" />
                      <span className="truncate text-sm text-ink">{e.lead.name}</span>
                    </>
                  ) : (
                    <span className="text-sm text-muted">{e.team ? "No lead yet" : "–"}</span>
                  )}
                </span>
                <span className="hidden items-center gap-2 sm:flex">
                  <FaceRow names={people.map((m) => m.name)} max={3} countRest={false} />
                  <span className="text-micro tabular-nums text-muted">{people.length}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** The vertical line between two levels of the chart. */
function Stem() {
  return <span aria-hidden className="mx-auto block h-6 w-0.5 rounded-full bg-guide" />;
}

/** What a person is, in a few words: rank from a head down; nothing for the CEO (owner, 2026-09-09). */
function describe(m: Member): string {
  if (m.superAdmin) return "Super admin";
  return wearsNoDesignation(m.role) ? "" : ROLE_LABEL[m.role];
}

const textAction = "press min-h-[44px] rounded-chip px-3 text-micro font-semibold text-primary-ink";

/**
 * The chosen entry, top down: the department and its head, the team's lead, the
 * people on the team. Nothing is drawn that the data does not hold — no rank
 * among members is implied, so they sit side by side in one box.
 */
function StructureChart({
  entry,
  otherTeams,
  canOpen,
  onOpen,
  onEdit,
}: {
  entry: Entry;
  otherTeams: (id: string) => string[];
  canOpen: (m: Member) => boolean;
  onOpen: (id: string) => void;
  onEdit: (() => void) | null;
}) {
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => [...entry.members].sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.name.localeCompare(b.name)), [entry.members]);
  const visible = all || sorted.length <= FOLD_AT ? sorted : sorted.slice(0, FOLD_AT - 1);
  const team = entry.team;
  const boxTitle = team ? "Members" : entry.departmentId ? "Not on a team yet" : "Not placed in a department yet";

  const box = (
    <div className="rounded-card border border-line p-3 sm:p-4">
      <p className="mb-2 px-1 text-micro font-medium text-muted">{sorted.length === 0 ? boxTitle : `${boxTitle} · ${sorted.length}`}</p>
      {sorted.length === 0 ? (
        <div className="flex items-center gap-3 px-1">
          <span className="min-w-0 flex-1 py-2 text-sm text-muted">{entry.lead ? "Only the lead so far." : "Nobody on this team yet."}</span>
          {onEdit ? (
            <button type="button" onClick={onEdit} className={textAction}>
              Add people
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          {visible.map((m) => (
            <li key={m.id}>
              <PersonNode person={m} note={describe(m)} canOpen={canOpen(m)} onOpen={() => onOpen(m.id)} other={otherTeams(m.id)} className="h-full" />
            </li>
          ))}
          {visible.length < sorted.length ? (
            <li>
              <button type="button" onClick={() => setAll(true)} className="press flex h-full min-h-[60px] w-full items-center justify-center rounded-input border border-dashed border-line text-sm font-medium text-primary-ink">
                Show all {sorted.length}
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );

  return (
    <div className="mt-6 motion-safe:animate-[tip_220ms_cubic-bezier(0.16,1,0.3,1)]">
      {entry.departmentId ? (
        <ul aria-label={`How ${team ? team.name : `${entry.departmentName}'s people on no team`} sit`} className="flex flex-col items-stretch">
          <li className="flex flex-col items-stretch">
            {/* Level 1 — where it sits. A department is never drawn as a person (owner, 2026-09-04). */}
            <div className="mx-auto w-full max-w-[300px] rounded-card border border-line bg-surface-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <DepartmentMark name={entry.departmentName} size="sm" />
                <span className="min-w-0 truncate text-sm font-semibold text-ink">{entry.departmentName}</span>
              </div>
              {entry.head ? (
                <PersonLine person={entry.head} note="Head of department" canOpen={canOpen(entry.head)} onOpen={() => onOpen(entry.head!.id)} className="mt-2" />
              ) : (
                <p className="mt-2 text-micro text-muted">No head of department yet</p>
              )}
            </div>
            <Stem />
            {team ? (
              <ul className="flex flex-col items-stretch">
                <li className="flex flex-col items-stretch">
                  {/* Level 2 — the team's lead. */}
                  {entry.lead ? (
                    <PersonNode person={entry.lead} note={`Leads ${team.name}`} emphasis canOpen={canOpen(entry.lead)} onOpen={() => onOpen(entry.lead!.id)} other={otherTeams(entry.lead.id)} className="mx-auto w-full max-w-[300px]" />
                  ) : (
                    <div className="mx-auto flex w-full max-w-[300px] items-center gap-3 rounded-card border-2 border-dashed border-line py-1 pl-4 pr-2">
                      <span className="min-w-0 flex-1 text-sm text-muted">No lead yet</span>
                      {onEdit ? (
                        <button type="button" onClick={onEdit} className={textAction}>
                          Choose a lead
                        </button>
                      ) : null}
                    </div>
                  )}
                  <Stem />
                  {/* Level 3 — the people on the team, side by side. */}
                  {box}
                </li>
              </ul>
            ) : (
              box
            )}
          </li>
        </ul>
      ) : (
        box
      )}
    </div>
  );
}

/** One person on the chart: a card that opens their account for those allowed to run it. */
function PersonNode({
  person,
  note,
  emphasis = false,
  canOpen,
  onOpen,
  other,
  className,
}: {
  person: Member;
  note: string;
  emphasis?: boolean;
  canOpen: boolean;
  onOpen: () => void;
  other: string[];
  className?: string;
}) {
  const inner = (
    <>
      <Face name={person.name} size={emphasis ? "lg" : "md"} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-ink", emphasis ? "text-row font-semibold" : "text-sm font-medium")}>{person.name}</span>
        {note ? <span className="block truncate text-micro text-muted">{note}</span> : null}
        {other.length > 0 ? (
          <span className="block truncate text-micro text-muted" title={`Also in ${other.join(", ")}`}>
            Also in {other[0]}
            {other.length > 1 ? ` +${other.length - 1}` : ""}
          </span>
        ) : null}
      </span>
      {person.pending ? <Chip>Invited</Chip> : null}
    </>
  );
  const cls = cn("flex min-h-[60px] w-full items-center gap-3 rounded-input bg-surface px-3 py-2 text-left", emphasis ? "card" : "border border-line", className);
  return canOpen ? (
    <button type="button" onClick={onOpen} className={cn(cls, "press")} aria-label={`Open ${person.name}`}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/** The head, inside the department's box: smaller than a node, still a person. */
function PersonLine({ person, note, canOpen, onOpen, className }: { person: Member; note: string; canOpen: boolean; onOpen: () => void; className?: string }) {
  const inner = (
    <>
      <Face name={person.name} size="sm" />
      <span className="min-w-0 truncate text-sm text-ink">{person.name}</span>
      <span className="shrink-0 text-micro text-muted">{note}</span>
    </>
  );
  const cls = cn("flex min-h-[44px] w-full items-center gap-2 rounded-chip text-left", className);
  return canOpen ? (
    <button type="button" onClick={onOpen} className={cn(cls, "press -mx-1 px-1")} aria-label={`Open ${person.name}`}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
