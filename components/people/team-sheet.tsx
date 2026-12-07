"use client";

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Field, Sheet, inputClass } from "@/components/ui/sheet";
import { cn } from "@/lib/cn";
import { useGroupMutations } from "@/lib/hooks/use-work";
import type { AssignmentGroupDTO, UserDTO } from "@/lib/types";

/**
 * Make or change one team. `departments` (People → Teams, 2026-12-01) lets a new
 * team pick its department first; without it the team belongs to `departmentId`.
 * `peopleOf` gives who may be on a team in a department.
 */
export function TeamSheet({
  open,
  onClose,
  departmentId: initialDepartmentId,
  departments,
  peopleOf,
  group,
  onSaved,
  onRemoved,
  membersOnly = false,
}: {
  open: boolean;
  onClose: () => void;
  departmentId: string;
  departments?: { id: string; name: string }[];
  peopleOf: (departmentId: string) => UserDTO[];
  group: AssignmentGroupDTO | null;
  onSaved?: (team: AssignmentGroupDTO) => void;
  onRemoved?: () => void;
  /** The team's own lead (2026-12-01): may change who is on it, not its name, lead or existence. */
  membersOnly?: boolean;
}) {
  const { createGroup, updateGroup, addMembers, removeMembers, deleteGroup } = useGroupMutations();
  const { show: toast } = useToast();
  const [name, setName] = useState("");
  const [leadId, setLeadId] = useState("");
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [departmentId, setDepartmentId] = useState(initialDepartmentId);
  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? "");
    setLeadId(group?.leadId ?? "");
    setMembers(new Set(group?.members.map((m) => m.id) ?? []));
    setDepartmentId(group?.departmentId ?? initialDepartmentId);
  }, [open, group, initialDepartmentId]);
  const people = useMemo(() => (departmentId ? peopleOf(departmentId) : []), [departmentId, peopleOf]);
  const choosesDepartment = !group && Boolean(departments);

  // Anyone in the department, invited people too (a new organisation builds its
  // teams before everyone has signed in, 2026-09-11), plus whoever is already on the team.
  const candidates = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const p of people) if ((p.status === "ACTIVE" || p.status === "PENDING") && !p.disabledAt && p.role !== "ADMIN" && p.role !== "PERSON") map.set(p.id, { id: p.id, name: p.status === "PENDING" ? `${p.name} (invited)` : p.name });
    for (const m of group?.members ?? []) map.set(m.id, { id: m.id, name: m.name });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [people, group]);

  const fail = (e: unknown) => toast({ message: (e as Error).message, tone: "danger" });
  const busy = createGroup.isPending || updateGroup.isPending || addMembers.isPending || removeMembers.isPending || deleteGroup.isPending;

  const save = async () => {
    const n = name.trim();
    if (!n || !departmentId) return;
    try {
      let saved: AssignmentGroupDTO | null = null;
      if (!group) {
        saved = await createGroup.mutateAsync({ departmentId, name: n, leadId: leadId || null, memberIds: [...members] });
      } else {
        if (n !== group.name || (leadId || null) !== group.leadId) saved = await updateGroup.mutateAsync({ id: group.id, patch: { name: n, leadId: leadId || null } });
        const had = new Set(group.members.map((m) => m.id));
        const add = [...members].filter((id) => !had.has(id));
        const drop = [...had].filter((id) => !members.has(id));
        if (add.length) saved = await addMembers.mutateAsync({ id: group.id, userIds: add });
        if (drop.length) saved = await removeMembers.mutateAsync({ id: group.id, userIds: drop });
      }
      if (saved) onSaved?.(saved);
      onClose();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={group ? group.name : "New team"}
      footer={
        <div className="flex gap-2">
          {group && !membersOnly ? (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                deleteGroup.mutate(group.id, {
                  onSuccess: () => {
                    onRemoved?.();
                    onClose();
                  },
                  onError: fail,
                })
              }
            >
              Remove
            </Button>
          ) : null}
          <Button variant="primary" full loading={busy} disabled={!name.trim() || !departmentId} onClick={() => void save()}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {choosesDepartment ? (
          <Field label="Department">
            <select
              value={departmentId}
              onChange={(e) => {
                setDepartmentId(e.target.value);
                // Who may be on it depends on the department: start the picks again.
                setLeadId("");
                setMembers(new Set());
              }}
              className={inputClass}
              aria-label="Department"
            >
              <option value="">Pick a department</option>
              {(departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label="Team name">
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Team name" autoFocus={!group} disabled={membersOnly} className={cn(inputClass, "disabled:opacity-60")} />
        </Field>
        <Field label="Lead">
          <select value={leadId} onChange={(e) => setLeadId(e.target.value)} disabled={membersOnly} className={cn(inputClass, "disabled:opacity-60")} aria-label="Lead">
            <option value="">Nobody yet</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Who is on it">
          <ul className="divide-y divide-line rounded-input border border-line">
            {candidates.map((p) => {
              const on = members.has(p.id);
              return (
                <li key={p.id}>
                  <label className="flex min-h-[48px] cursor-pointer items-center gap-3 px-3">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setMembers((prev) => {
                          const next = new Set(prev);
                          if (on) next.delete(p.id);
                          else next.add(p.id);
                          return next;
                        })
                      }
                      className="h-5 w-5 accent-[var(--primary)]"
                    />
                    <span className="text-sm text-ink">{p.name}</span>
                  </label>
                </li>
              );
            })}
            {candidates.length === 0 ? <li className="px-3 py-4 text-sm text-muted">{departmentId ? "Nobody is placed in this department yet." : "Pick a department first."}</li> : null}
          </ul>
        </Field>
      </div>
    </Sheet>
  );
}
