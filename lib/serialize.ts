import type { Comment, Milestone, Project, Task, User } from "@prisma/client";
import type {
  AttachmentDTO,
  CalendarEventDTO,
  CommentDTO,
  DepartmentDTO,
  MeetingResponse,
  MilestoneDTO,
  ProjectDTO,
  ProjectPersonDTO,
  TaskDTO,
  UserDTO,
} from "./types";
import { workRef } from "./types";

/**
 * Task rows are read back with their people joined so every list can print
 * names without a second lookup.
 */
export type TaskRow = Task & {
  completedBy?: { id: string; name: string } | null;
  assignee?: { id: string; name: string } | null;
  givenBy?: { id: string; name: string } | null;
  requester?: { id: string; name: string } | null;
  resolvedBy?: { id: string; name: string } | null;
  department?: { id: string; name: string } | null;
  assignmentGroup?: { id: string; name: string } | null;
  category?: { id: string; name: string } | null;
  project?: { id: string; name: string; slug: string } | null;
  _count?: { children?: number };
  /** Steps done, computed by the caller when it has the sibling list. */
  stepsDone?: number;
  stepCount?: number;
  noteCount?: number;
};

/** Joined onto every task read. */
export const TASK_INCLUDE = {
  completedBy: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  givenBy: { select: { id: true, name: true } },
  requester: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  assignmentGroup: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  project: { select: { id: true, name: true, slug: true } },
} as const;
/** Back-compat name for the few callers that still use it. */
export const COMPLETED_BY_SELECT = TASK_INCLUDE;

export function serializeTask(task: TaskRow): TaskDTO {
  return {
    id: task.id,
    projectId: task.projectId,
    isPrivate: task.isPrivate,
    ownerId: task.ownerId,
    personalProjectId: task.personalProjectId,
    parentId: task.parentId,
    milestoneId: task.milestoneId,
    title: task.title,
    descriptionMd: task.descriptionMd,
    status: task.status,
    dueDate: task.dueDate ? task.dueDate.toISOString() : null,
    dueProvisional: task.dueProvisional,
    repeats: task.repeats ?? null,
    orderKey: task.orderKey,
    important: task.important,
    archived: task.archived,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    completedAt: task.completedAt ? task.completedAt.toISOString() : null,
    deletedAt: task.deletedAt ? task.deletedAt.toISOString() : null,
    deliverableUrl: task.deliverableUrl,
    completedById: task.completedById,
    completedByName: task.completedBy?.name ?? null,
    assigneeId: task.assigneeId,
    assigneeName: task.assignee?.name ?? null,
    givenById: task.givenById,
    givenByName: task.givenBy?.name ?? null,
    /* "Assigned by" — who the work came FROM, which is what a reader wants.
       Normally whoever handed it over. But somebody who picks up an unassigned
       task hands it to themselves, and "assigned by koushik to koushik" says
       nothing; in that case the person who raised it is the answer. */
    assignedByName:
      task.givenById && task.givenById !== task.assigneeId
        ? task.givenBy?.name ?? null
        : task.requester?.name ?? task.givenBy?.name ?? null,
    hasDescription: task.descriptionMd.trim().length > 0,
    noteCount: task.noteCount ?? 0,
    stepCount: task.stepCount ?? task._count?.children ?? 0,
    stepsDone: task.stepsDone ?? 0,
    number: task.number,
    ref: workRef(task.type, task.number),
    type: task.type,
    state: task.state,
    priority: task.priority,
    categoryId: task.categoryId,
    categoryName: task.category?.name ?? null,
    requesterId: task.requesterId,
    requesterName: task.requester?.name ?? null,
    siblingKey: task.siblingKey ?? null,
    assignedAt: task.assignedAt ? task.assignedAt.toISOString() : null,
    // Filled by whoever loads the record; a list row does not need it.
    alsoWith: [],
    departmentId: task.departmentId,
    departmentName: task.department?.name ?? null,
    assignmentGroupId: task.assignmentGroupId,
    assignmentGroupName: task.assignmentGroup?.name ?? null,
    waitingReason: task.waitingReason,
    waitingNote: task.waitingNote,
    resolutionCode: task.resolutionCode,
    resolutionNotes: task.resolutionNotes,
    rootCause: task.rootCause,
    resolvedById: task.resolvedById,
    resolvedByName: task.resolvedBy?.name ?? null,
    resolvedAt: task.resolvedAt ? task.resolvedAt.toISOString() : null,
    closedAt: task.closedAt ? task.closedAt.toISOString() : null,
    escalatedAt: task.escalatedAt ? task.escalatedAt.toISOString() : null,
    projectName: task.project?.name ?? null,
    projectSlug: task.project?.slug ?? null,
    progress: task.progress ?? null,
    // Filled by the lists that show it; a single record reads its meetings itself.
    nextMeeting: null,
  };
}

/**
 * Fill stepCount / stepsDone / noteCount across a list in one pass. Steps are
 * the live children of each root; notes come from a grouped Comment count.
 */
export function withCounts(rows: TaskRow[], noteCounts: Map<string, number>): TaskRow[] {
  const steps = new Map<string, { total: number; done: number }>();
  for (const r of rows) {
    if (!r.parentId || r.deletedAt) continue;
    const s = steps.get(r.parentId) ?? { total: 0, done: 0 };
    s.total++;
    if (r.status === "DONE") s.done++;
    steps.set(r.parentId, s);
  }
  return rows.map((r) => ({
    ...r,
    stepCount: steps.get(r.id)?.total ?? 0,
    stepsDone: steps.get(r.id)?.done ?? 0,
    noteCount: noteCounts.get(r.id) ?? 0,
  }));
}

/** Never carries passwordHash. There is no shape of this that includes it. */
export function serializeUser(
  user: User & { department?: { name: string } | null; otherEmails?: { email: string }[] },
  ownedProjectCount = 0,
): UserDTO {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    // Main address first, then the person's other inboxes. A caller that did not
    // ask for the relation still gets a correct one-address list.
    emails: [user.email, ...(user.otherEmails ?? []).map((e) => e.email)],
    role: user.role,
    status: user.status === "PENDING" ? "PENDING" : "ACTIVE",
    createdAt: user.createdAt.toISOString(),
    disabledAt: user.disabledAt ? user.disabledAt.toISOString() : null,
    emailOptIn: user.emailOptIn,
    phone: user.phone ?? null,
    whatsappOptIn: user.whatsappOptIn,
    departmentId: user.departmentId ?? null,
    departmentName: user.department?.name ?? null,
    ownedProjectCount,
    superAdmin: user.superAdmin,
  };
}

export type ProjectRow = Project & {
  lead?: { id: string; name: string } | null;
  /** Filled by lib/project-people; empty when a caller has no people to show. */
  people?: ProjectPersonDTO[];
  nextMilestone?: { id: string; name: string; reviewDate: Date } | null;
  openTasks?: number;
  doneTasks?: number;
  overdueTasks?: number;
  behind?: boolean;
};

export const PROJECT_LEAD_SELECT = {
  lead: { select: { id: true, name: true } },
} as const;

export function serializeProject(project: ProjectRow, taskCount = 0): ProjectDTO {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    color: project.color,
    icon: project.icon,
    logoUrl: project.logoUrl ?? null,
    status: project.status,
    orderKey: project.orderKey,
    createdAt: project.createdAt.toISOString(),
    startDate: project.startDate ? project.startDate.toISOString() : null,
    deadline: project.deadline ? project.deadline.toISOString() : null,
    progress: project.progress,
    progressManual: project.progressManual ?? null,
    priority: project.priority,
    pinned: project.pinned ?? false,
    taskCount,
    openTasks: project.openTasks ?? 0,
    doneTasks: project.doneTasks ?? 0,
    overdueTasks: project.overdueTasks ?? 0,
    description: project.description,
    leadId: project.leadId,
    leadName: project.lead?.name ?? null,
    departmentId: project.departmentId,
    ownerId: project.ownerId,
    people: project.people ?? [],
    nextMilestone: project.nextMilestone
      ? { id: project.nextMilestone.id, name: project.nextMilestone.name, reviewDate: project.nextMilestone.reviewDate.toISOString() }
      : null,
    behind: project.behind ?? false,
  };
}

export const DEPARTMENT_HOD_SELECT = {
  hod: { select: { id: true, name: true } },
} as const;

export function serializeDepartment(
  department: {
    id: string;
    name: string;
    color: string;
    icon: string | null;
    orderKey: string;
    createdAt: Date;
    description?: string;
    hodId?: string | null;
    hod?: { id: string; name: string } | null;
  },
  projectCount = 0,
): DepartmentDTO {
  return {
    id: department.id,
    name: department.name,
    color: department.color,
    icon: department.icon,
    orderKey: department.orderKey,
    createdAt: department.createdAt.toISOString(),
    description: department.description ?? "",
    hodId: department.hodId ?? null,
    hodName: department.hod?.name ?? null,
    projectCount,
  };
}

export const COMMENT_INCLUDE = {
  author: { select: { id: true, name: true, role: true } },
  attachments: { orderBy: { orderKey: "asc" } },
} as const;

/** A note's own single-file columns, and its rows of files when they were read with it. */
type FileCarrier = {
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentType: string | null;
  attachments?: { id: string; url: string; name: string; type: string; size: number | null }[];
};

/**
 * Every file on a note, in order (2026-09-10). A note from before notes could
 * carry several — or one read without its rows — still shows its one file.
 */
export function attachmentsOf(note: FileCarrier): AttachmentDTO[] {
  if (note.attachments?.length) return note.attachments.map((a) => ({ id: a.id, url: a.url, name: a.name, type: a.type, size: a.size }));
  if (!note.attachmentUrl) return [];
  return [{ id: "first", url: note.attachmentUrl, name: note.attachmentName ?? "File", type: note.attachmentType ?? "application/octet-stream", size: null }];
}

/** A note whose author's account was deleted keeps its words under this name (work model). */
export const DEPARTED_AUTHOR = { id: "", name: "Someone who left", role: "RESOURCE" as UserDTO["role"] };

export function serializeComment(c: Comment & { author: { id: string; name: string; role: UserDTO["role"] } | null; attachments?: FileCarrier["attachments"] }): CommentDTO {
  return {
    id: c.id,
    targetType: c.targetType,
    targetId: c.targetId,
    body: c.body,
    attachmentUrl: c.attachmentUrl,
    attachmentName: c.attachmentName,
    attachmentType: c.attachmentType,
    attachments: attachmentsOf(c),
    createdAt: c.createdAt.toISOString(),
    author: c.author ?? DEPARTED_AUTHOR,
  };
}

export type MilestoneRow = Milestone & {
  taskCount?: number;
  doneCount?: number;
  noteCount?: number;
  latestNote?: CommentDTO | null;
};

export function serializeMilestone(m: MilestoneRow): MilestoneDTO {
  return {
    id: m.id,
    projectId: m.projectId,
    name: m.name,
    reviewDate: m.reviewDate.toISOString(),
    orderKey: m.orderKey,
    reviewEventId: m.reviewEventId,
    outcome: m.outcome,
    outcomeNote: m.outcomeNote,
    outcomeAt: m.outcomeAt ? m.outcomeAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    taskCount: m.taskCount ?? 0,
    doneCount: m.doneCount ?? 0,
    noteCount: m.noteCount ?? 0,
    latestNote: m.latestNote ?? null,
  };
}

/** The relations eventToDTO needs — one include, shared by every event handler. */
export const eventInclude = {
  project: { select: { name: true, color: true, slug: true } },
  milestone: { select: { name: true } },
  task: { select: { number: true, type: true, title: true } },
  createdBy: { select: { name: true } },
  attendees: { select: { userId: true, response: true, respondedAt: true, user: { select: { name: true } } } },
} as const;

export function eventToDTO(
  e: {
    id: string;
    title: string;
    description: string;
    date: Date;
    startTime: string | null;
    endTime: string | null;
    isMeeting: boolean;
    projectId: string | null;
    milestoneId: string | null;
    createdById: string;
    createdAt: Date;
    project: { name: string; color: string; slug: string } | null;
    milestone?: { name: string } | null;
    taskId?: string | null;
    task?: { number: number; type: Task["type"]; title: string } | null;
    createdBy: { name: string };
    attendees?: { userId: string; response: string | null; respondedAt: Date | null; user: { name: string } }[];
  },
  viewer?: { id: string; canReschedule: boolean },
): CalendarEventDTO {
  const attendees = (e.attendees ?? []).map((a) => ({
    userId: a.userId,
    name: a.user.name,
    response: (a.response === "YES" || a.response === "NO" ? a.response : null) as MeetingResponse | null,
    respondedAt: a.respondedAt ? a.respondedAt.toISOString() : null,
  }));
  const mine = viewer ? attendees.find((a) => a.userId === viewer.id) : undefined;
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    date: e.date.toISOString(),
    startTime: e.startTime,
    endTime: e.endTime,
    isMeeting: e.isMeeting,
    projectId: e.projectId,
    projectName: e.project?.name ?? null,
    projectColor: e.project?.color ?? null,
    projectSlug: e.project?.slug ?? null,
    milestoneId: e.milestoneId,
    milestoneName: e.milestone?.name ?? null,
    taskId: e.taskId ?? null,
    taskNumber: e.task?.number ?? null,
    taskRef: e.task ? workRef(e.task.type, e.task.number) : null,
    taskTitle: e.task?.title ?? null,
    isGlobal: e.projectId === null,
    attendees,
    myResponse: mine?.response ?? null,
    isAttendee: Boolean(mine),
    canReschedule: viewer ? viewer.canReschedule || viewer.id === e.createdById : false,
    createdById: e.createdById,
    createdByName: e.createdBy.name,
    createdAt: e.createdAt.toISOString(),
  };
}
