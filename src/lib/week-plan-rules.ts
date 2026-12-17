/**
 * Planning the week together (10 Dec, his picture of it): one card, three steps.
 *   1. Priorities: Tony suggests the two things left unfinished that matter most, and asks what is on his mind.
 *   2. When for each: last week's unfinished as one list, in the pinned list's style, each with "When?". He says
 *      the times (several at once) or taps a task for two free times. Tony objects when two land on the same time,
 *      plainly when both are urgent (17:28: "he might be sending me a list … and he might ask like when to plan
 *      each one of them, and he might be criticizing like if both tasks goes into the same time … especially both
 *      of them are really urgent tasks"). Nothing is grouped (16:29: "too much grouping").
 *   3. The week as set.
 * These are the pure parts (no database, no model, no Telegram), tested directly.
 */
import { estimateMinutes } from "./schedule";

/** "group" is the step-at-a-time planning of earlier the same day; such a planning is read as the list. */
export type Stage = "priorities" | "left" | "group" | "done";

/** A theme of tasks, from the planning of earlier on 10 Dec: kept only so such a planning can be read. */
export type Group = { name: string; emoji?: string; ids: number[]; minutes: number; note?: string };

/** A time he set that overlaps another task: what the card says about it, and the free time it offers. */
export type Clash = { id: number; with: string; at: string; urgent: boolean; free?: string };

/** What the flow remembers between taps (kept in settings.week_review). */
export type Flow = {
  at: string;
  facts: string;
  mode: "replan";
  card?: number;
  /** Begun in the app (phase 4): it has no card in the chat until he opens the planning there. */
  source?: "app";
  stage: Stage;
  /** The Monday of the week being planned. */
  week: string;
  /** Up to two titles Tony suggests as the week's priorities. */
  suggestions: string[];
  /** Last week's unfinished one-off tasks, in the order the list shows them. */
  items?: number[];
  /** The times he set in this planning: task id → ISO time. */
  planned?: Record<string, string>;
  /** Task ids parked for someday, and left unplanned. */
  someday?: number[];
  skipped?: number[];
  /** The task whose choices are open on the card. */
  asking?: number;
  /** The last time he set that clashes with another task, until he moves it or keeps both. */
  clash?: Clash;
  /** Repeating tasks left overdue (workouts, stretching): they come round anyway. */
  routines?: number[];
  routinesMoved?: boolean;
  /** Earlier the same day: the themes, the one being planned, and the sessions set (group indexes). */
  groups?: Group[];
  group?: number;
  sessions?: { group: number; at: string }[];
};

type TaskLike = { id: number; title: string; priority: number; due_at: string | null; repeat_rule?: string | null; main_priority?: boolean | null; big3_on?: string | null; duration_minutes?: number | null };

/** Urgent: his main priority, or priority 1 or 2. */
export const isUrgent = (task: Pick<TaskLike, "priority" | "main_priority">) => Boolean(task.main_priority) || (task.priority ?? 4) <= 2;

/** How long a task takes: its own length, or a guess from its title; between 15 minutes and 3 hours. */
export function taskMinutes(task: Pick<TaskLike, "title" | "duration_minutes">): number {
  return Math.min(180, Math.max(15, Math.round((task.duration_minutes || estimateMinutes(task.title)) / 15) * 15));
}

/** The order the list shows them in: his main priority, then by priority, then the oldest. */
export function planningOrder<T extends TaskLike>(tasks: T[]): T[] {
  return [...tasks].sort((x, y) => Number(Boolean(y.main_priority)) - Number(Boolean(x.main_priority)) || (x.priority ?? 4) - (y.priority ?? 4) || String(x.due_at).localeCompare(String(y.due_at)));
}

/**
 * A planning begun as themes (earlier on 10 Dec) read as the list: every task of every theme, in the same order;
 * a theme given a time gives it to each of its tasks; parked and skipped themes park and skip their tasks.
 */
export function upgradeFlow(flow: Flow): Flow {
  if (!flow.groups || flow.items) return flow;
  const groups = flow.groups;
  const idsOf = (indexes: number[] | undefined) => (indexes ?? []).flatMap((index) => groups[index]?.ids ?? []);
  const planned: Record<string, string> = {};
  for (const session of flow.sessions ?? []) for (const id of groups[session.group]?.ids ?? []) planned[String(id)] = session.at;
  const next: Flow = { ...flow, stage: flow.stage === "group" ? "left" : flow.stage, items: groups.flatMap((group) => group.ids), planned, someday: idsOf(flow.someday), skipped: idsOf(flow.skipped) };
  delete next.groups;
  delete next.group;
  delete next.sessions;
  return next;
}

/**
 * The two priorities Tony suggests: last week's outcomes left unfinished first, then the unfinished one-off tasks
 * that matter most (his main priority, urgent, chosen for a day's three, moved again and again, oldest).
 */
export function suggestPriorities(input: { unfinishedGoals: string[]; overdue: TaskLike[]; moved?: Map<number, number>; chosen?: string[]; focus?: string[] }): string[] {
  const chosen = new Set((input.chosen ?? []).map((title) => title.toLowerCase()));
  const moved = input.moved ?? new Map<number, number>();
  // A task that serves one of his bigger goals ("IELTS 8.0" and "IELTS line graph study") comes before others.
  const focusWords = new Set((input.focus ?? []).flatMap((goal) => goal.toLowerCase().match(/[\p{L}]{4,}|\b[A-Z]{3,}\b/giu) ?? []).map((word) => word.toLowerCase()));
  const serves = (title: string) => (title.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).some((word) => focusWords.has(word));
  const ranked = input.overdue
    .filter((task) => !task.repeat_rule)
    .sort(
      (x, y) =>
        Number(Boolean(y.main_priority)) - Number(Boolean(x.main_priority)) ||
        (x.priority ?? 4) - (y.priority ?? 4) ||
        Number(serves(y.title)) - Number(serves(x.title)) ||
        Number(Boolean(y.big3_on)) - Number(Boolean(x.big3_on)) ||
        (moved.get(y.id) ?? 0) - (moved.get(x.id) ?? 0) ||
        String(x.due_at).localeCompare(String(y.due_at)),
    )
    .map((task) => task.title);
  const out: string[] = [];
  for (const title of [...input.unfinishedGoals, ...ranked]) {
    if (out.length === 2) break;
    if (chosen.has(title.toLowerCase()) || out.some((kept) => kept.toLowerCase() === title.toLowerCase())) continue;
    out.push(title);
  }
  return out;
}

/** A button's words: whole words, about one line on a phone. */
export function buttonLabel(text: string, max = 40): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${(cut.lastIndexOf(" ") > max / 2 ? cut.slice(0, cut.lastIndexOf(" ")) : cut).trimEnd()}…`;
}
