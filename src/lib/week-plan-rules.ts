/**
 * Planning the week together (10 Dec, his picture of it): one card, four steps.
 *   1. Priorities: Tony suggests the two things left unfinished that matter most, and asks what is on his mind.
 *   2. What's left: last week's unfinished tasks. Shall we plan them together?
 *   3. One at a time: each task gets its own time. Only the steps of one piece of work on one platform go together
 *      (the script, the shoot and the upload of the same reel), at one start time, so they ring once. 10 Dec 16:29:
 *      "too much grouping … writing Telegram posts is a part of content creation, but it doesn't really relevant
 *      with the Instagram": a broad theme is never a group, and two platforms are two pieces of work.
 *   4. The week as set.
 * These are the pure parts (no database, no model, no Telegram), tested directly.
 */
import { estimateMinutes } from "./schedule";
import { kindOf } from "./routine-rules";

export type Stage = "priorities" | "left" | "group" | "done";

/**
 * What step 3 plans at one go: one task, or the few steps of one piece of work done in one sitting. Its name is
 * the task's own title, or (for several) the piece of work's ("Grammar reel"). The emoji of earlier plannings is
 * no longer shown.
 */
export type Group = { name: string; emoji?: string; ids: number[]; minutes: number; note?: string };

/** What the flow remembers between taps (kept in settings.week_review). */
export type Flow = {
  at: string;
  facts: string;
  mode: "replan";
  card?: number;
  stage: Stage;
  /** The Monday of the week being planned. */
  week: string;
  /** Up to two titles Tony suggests as the week's priorities. */
  suggestions: string[];
  groups?: Group[];
  /** Repeating tasks left overdue (workouts, stretching): they come round anyway. */
  routines?: number[];
  routinesMoved?: boolean;
  /** The group being planned (index into groups). */
  group?: number;
  sessions?: { group: number; at: string }[];
  someday?: number[];
  skipped?: number[];
};

type TaskLike = { id: number; title: string; priority: number; due_at: string | null; repeat_rule?: string | null; main_priority?: boolean | null; big3_on?: string | null; duration_minutes?: number | null; project_id?: number | null };

/** The most tasks one sitting holds. */
export const MAX_TOGETHER = 3;

const PLATFORMS: [string, RegExp][] = [
  ["telegram", /\btelegram\b/i],
  ["youtube", /\b(youtube|yt)\b/i],
  ["threads", /\bthreads\b/i],
  ["tiktok", /\btiktok\b/i],
  ["linkedin", /\blinkedin\b/i],
  ["instagram", /\b(instagram|insta|reels?|stories|story)\b/i],
];

/** The platform a task is for, if its title names one: "Write Telegram posts" is Telegram, "Upload reel" Instagram. */
export function platformOf(title: string): string | undefined {
  return PLATFORMS.find(([, pattern]) => pattern.test(title))?.[0];
}

/** A video or a podcast to watch is one thing on its own, never part of a sitting with others. */
const isWatch = (title: string) => /^\s*(watch|listen)\b/i.test(title) || kindOf(title) === "watch";

/** How long it takes: a task's own length (at least 15 minutes), or a sitting's together (45 minutes to 3 hours). */
export function sessionMinutes(tasks: Pick<TaskLike, "title" | "duration_minutes">[]): number {
  const total = tasks.reduce((sum, task) => sum + (task.duration_minutes || estimateMinutes(task.title)), 0);
  return Math.min(180, Math.max(tasks.length > 1 ? 45 : 15, Math.round(total / 15) * 15));
}

/** The order to go through them: his main priority, then by priority, then the oldest. */
const byWeight = (x: TaskLike, y: TaskLike) => Number(Boolean(y.main_priority)) - Number(Boolean(x.main_priority)) || (x.priority ?? 4) - (y.priority ?? 4) || String(x.due_at).localeCompare(String(y.due_at));

const alone = (task: TaskLike): Group => ({ name: task.title, ids: [task.id], minutes: sessionMinutes([task]) });

/** Without the model: every task on its own, the one that matters most first. */
export function fallbackGroups(tasks: TaskLike[]): Group[] {
  return [...tasks].sort(byWeight).map(alone);
}

/**
 * The rules a sitting keeps, whatever the model proposed: tasks for different platforms are apart, a video to
 * watch is on its own, and at most three go together. A task naming no platform ("Shoot this kind of b-roll")
 * stays with the sitting's one platform; where the model mixed several, it is on its own (no guessing which).
 */
export function splitSitting(ids: number[], titleOf: (id: number) => string): number[][] {
  const platforms = new Set(ids.filter((id) => !isWatch(titleOf(id))).map((id) => platformOf(titleOf(id))).filter(Boolean) as string[]);
  const buckets = new Map<string, number[]>();
  for (const id of ids) {
    const title = titleOf(id);
    const platform = platformOf(title);
    const key = isWatch(title) ? `alone:${id}` : platform ?? (platforms.size === 1 ? [...platforms][0] : platforms.size === 0 ? "" : `alone:${id}`);
    buckets.set(key, [...(buckets.get(key) ?? []), id]);
  }
  const parts: number[][] = [];
  for (const bucket of buckets.values()) for (let at = 0; at < bucket.length; at += MAX_TOGETHER) parts.push(bucket.slice(at, at + MAX_TOGETHER));
  return parts;
}

/**
 * The model's reading, made safe: every task once, unknown ids dropped, each proposed sitting kept to the rules
 * above, and any task it left out on its own at the end. A sitting of one is named by its task.
 */
export function settleGroups(proposed: { name?: unknown; ids?: unknown; note?: unknown }[], tasks: TaskLike[]): Group[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const seen = new Set<number>();
  const groups: Group[] = [];
  for (const entry of proposed) {
    const ids: number[] = [];
    for (const id of (Array.isArray(entry.ids) ? entry.ids : []).map(Number)) {
      if (!byId.has(id) || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    for (const part of splitSitting(ids, (id) => byId.get(id)!.title)) {
      const members = part.map((id) => byId.get(id)!);
      if (members.length === 1) {
        groups.push(alone(members[0]));
        continue;
      }
      const name = String(entry.name ?? "").trim().slice(0, 28) || members[0].title;
      const note = typeof entry.note === "string" && entry.note.trim() ? entry.note.trim().slice(0, 120) : undefined;
      groups.push({ name, ids: part, minutes: sessionMinutes(members), ...(note ? { note } : {}) });
    }
  }
  groups.push(...fallbackGroups(tasks.filter((task) => !seen.has(task.id))));
  return groups;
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
