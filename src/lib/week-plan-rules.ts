/**
 * Planning the week together (10 Dec, his picture of it): one card, four steps.
 *   1. Priorities: Tony suggests the two things left unfinished that matter most, and asks what is on his mind.
 *   2. What's left: last week's unfinished tasks, grouped by theme ("shooting video, writing scripts and uploading
 *      reels … all part of content creation"). Shall we plan them together?
 *   3. One group at a time: the whole group in one session, at one start time, so it rings once.
 *   4. The week as set.
 * These are the pure parts (no database, no model, no Telegram), tested directly.
 */
import { estimateMinutes } from "./schedule";
import { kindOf, type Kind } from "./routine-rules";

export type Stage = "priorities" | "left" | "group" | "done";

/** A theme of tasks that are done in one sitting. */
export type Group = { name: string; emoji: string; ids: number[]; minutes: number; note?: string };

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

const THEME: Record<Kind, { name: string; emoji: string }> = {
  content: { name: "Content creation", emoji: "📸" },
  watch: { name: "Watch list", emoji: "🎧" },
  study: { name: "Study", emoji: "📚" },
  coding: { name: "Coding", emoji: "💻" },
  prep: { name: "Teaching", emoji: "🎓" },
  teaching: { name: "Teaching", emoji: "🎓" },
  workout: { name: "Workouts", emoji: "🏋️" },
  errand: { name: "Errands", emoji: "🛒" },
  other: { name: "Other", emoji: "🗂" },
};

/** The theme a task belongs to, from its title (and area), when the model cannot be asked. */
export function themeOf(title: string, project?: string | null): { name: string; emoji: string } {
  if (/\bielts\b/i.test(title)) return { name: "IELTS", emoji: "📚" };
  // A written post is content, even when the word "write" makes it look like study.
  if (/\b(telegram|instagram|threads|linkedin|tiktok|youtube)\b/i.test(title) && !/^(watch|listen)\b/i.test(title)) return THEME.content;
  return THEME[kindOf(title, project)];
}

/** How long a group's session takes: its tasks' lengths together, between 45 minutes and 3 hours. */
export function sessionMinutes(tasks: Pick<TaskLike, "title" | "duration_minutes">[]): number {
  const total = tasks.reduce((sum, task) => sum + (task.duration_minutes || estimateMinutes(task.title)), 0);
  return Math.min(180, Math.max(45, Math.round(total / 15) * 15));
}

/** Groups by theme, largest first: the stand-in when the model cannot group them. */
export function fallbackGroups(tasks: TaskLike[], projectName: (id: number | null | undefined) => string | undefined = () => undefined): Group[] {
  const byTheme = new Map<string, { emoji: string; tasks: TaskLike[] }>();
  for (const task of tasks) {
    const theme = themeOf(task.title, projectName(task.project_id));
    const entry = byTheme.get(theme.name) ?? { emoji: theme.emoji, tasks: [] };
    entry.tasks.push(task);
    byTheme.set(theme.name, entry);
  }
  return [...byTheme]
    .map(([name, entry]) => ({ name, emoji: entry.emoji, ids: entry.tasks.map((task) => task.id), minutes: sessionMinutes(entry.tasks) }))
    .sort((x, y) => y.ids.length - x.ids.length || x.name.localeCompare(y.name));
}

/**
 * The model's grouping, made safe: every task once, in the group the model gave it, unknown ids dropped, and any
 * task it left out placed by theme. Groups keep the model's order; empty ones go.
 */
export function settleGroups(proposed: { name?: unknown; emoji?: unknown; ids?: unknown; note?: unknown }[], tasks: TaskLike[]): Group[] {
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
    if (!ids.length) continue;
    const name = String(entry.name ?? "").trim().slice(0, 28) || "Other";
    const emoji = [...String(entry.emoji ?? "").trim()].slice(0, 2).join("") || "🗂";
    const note = typeof entry.note === "string" && entry.note.trim() ? entry.note.trim().slice(0, 120) : undefined;
    groups.push({ name, emoji, ids, minutes: sessionMinutes(ids.map((id) => byId.get(id)!)), ...(note ? { note } : {}) });
  }
  const missing = tasks.filter((task) => !seen.has(task.id));
  for (const extra of fallbackGroups(missing)) {
    const same = groups.find((group) => group.name === extra.name);
    if (same) {
      same.ids.push(...extra.ids);
      same.minutes = sessionMinutes(same.ids.map((id) => byId.get(id)!));
    } else groups.push(extra);
  }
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
