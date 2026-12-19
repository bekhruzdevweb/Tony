import { localDate } from "./time";

/**
 * Something he already did, said afterwards ("I finished my lesson with Group A", "I watched the masterclass";
 * 19 Dec: "I have conducted a lesson, added as a task, and I have completed so that my discipline can increase"):
 * the task on his list it means, if there is one, so that one is ticked (full points) instead of a second copy.
 */

const OPEN = new Set(["inbox", "todo", "in_progress"]);
/** Little words that say nothing about which task it is. */
const FILLER = new Set(["the", "my", "with", "for", "of", "to", "and", "in", "on", "at", "an", "today", "bilan", "с", "со", "и"]);

/** A title's words, without filler, a plural "s" dropped ("lessons" is "lesson"). */
export function titleWords(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
  return new Set(words.filter((word) => !FILLER.has(word)));
}

/** All the words of the shorter title are in the longer one: "lesson" fits "Group A lesson"; "Group B lesson" does not. */
export function sameThing(a: string, b: string): boolean {
  const [small, large] = [titleWords(a), titleWords(b)].sort((x, y) => x.size - y.size);
  if (small.size === 0) return false;
  for (const word of small) if (!large.has(word)) return false;
  return true;
}

type Listed = { id: number; title: string; due_at: string | null; status: string; kind?: string | null };

/**
 * The open task he means: today's first (the one whose time is nearest to now), then an overdue one, then one with
 * no date. Never a task of a later day, never a prayer (prayers have their own tool).
 */
export function plannedMatch<T extends Listed>(title: string, tasks: T[], now: Date): T | undefined {
  const today = localDate(now);
  const rank = (task: T): number => {
    if (!task.due_at) return 2;
    const day = localDate(new Date(task.due_at));
    return day === today ? 0 : day < today ? 1 : 3;
  };
  const fits = tasks.filter((task) => OPEN.has(task.status) && task.kind !== "prayer" && rank(task) < 3 && sameThing(title, task.title));
  const distance = (task: T) => (task.due_at ? Math.abs(Date.parse(task.due_at) - now.getTime()) : Number.MAX_SAFE_INTEGER);
  return fits.sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b))[0];
}
