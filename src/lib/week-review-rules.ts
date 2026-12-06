import { same, type HistoryEntry } from "./history-rules";

/**
 * The Sunday talk (Phase U, 7 Dec): the week's facts, worked out in code from the task history, so Tony
 * opens with what really happened and never with a guess. Pure, tested without a database.
 */
export type WeekFacts = {
  done: number;
  added: number;
  overdue: number;
  staleInbox: number;
  /** Tasks moved to another time three times or more this week, most first. */
  moved: { title: string; times: number }[];
  /** Tasks whose time was moved at least once. */
  movedTasks: number;
  skipped: string[];
  dropped: number;
  goalsDone: number;
  goalsTotal: number;
  /** "47 days left (week 7 of 12)", when a cycle runs. */
  cycle?: string;
};

const title = (entry: HistoryEntry) => String((entry.after ?? entry.before ?? {}).title ?? "A task");

/** Counts the week's moves, skips and drops from the change history (workouts that stay put are not "moved"). */
export function historyFacts(entries: HistoryEntry[]): Pick<WeekFacts, "moved" | "movedTasks" | "skipped" | "dropped"> {
  const moves = new Map<number, { title: string; times: number }>();
  const skipped = new Map<number, string>();
  const dropped = new Set<number>();
  for (const entry of entries) {
    if (entry.action !== "update" || !entry.before || !entry.after) continue;
    const { before, after } = entry;
    if (before.due_at && after.due_at && !same(before.due_at, after.due_at) && after.status !== "done") {
      const known = moves.get(entry.task_id) ?? { title: title(entry), times: 0 };
      known.times += 1;
      moves.set(entry.task_id, known);
    }
    if (after.status === "skipped" && before.status !== "skipped") skipped.set(entry.task_id, title(entry));
    if (after.status === "dropped" && before.status !== "dropped") dropped.add(entry.task_id);
  }
  const all = [...moves.values()];
  return { moved: all.filter((move) => move.times >= 3).sort((a, b) => b.times - a.times), movedTasks: all.length, skipped: [...skipped.values()], dropped: dropped.size };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The facts as lines for Tony's prompt while the talk lasts. */
export function factsForPrompt(facts: WeekFacts): string {
  return [
    `Done ${facts.done}, added ${facts.added}, overdue now ${facts.overdue}, inbox items untouched a week or more ${facts.staleInbox}.`,
    facts.moved.length ? `Moved to another time 3+ times: ${facts.moved.map((move) => `${move.title} (${move.times}x)`).join("; ")}.` : `Tasks moved at least once: ${facts.movedTasks}.`,
    facts.skipped.length ? `Skipped: ${facts.skipped.join("; ")}.` : "Nothing skipped.",
    facts.dropped ? `Dropped: ${facts.dropped}.` : "",
    facts.goalsTotal ? `Weekly goals: ${facts.goalsDone} of ${facts.goalsTotal} done.` : "No weekly goals were set.",
    facts.cycle ? `12-week year: ${facts.cycle}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Tony's first message of the talk, in code: two or three of the most telling facts, then one open question. */
export function opener(facts: WeekFacts): string {
  const lines: string[] = [];
  if (facts.moved.length) {
    const top = facts.moved[0];
    lines.push(`You moved **${top.title}** ${top.times} times this week${facts.moved.length > 1 ? `, and ${plural(facts.moved.length - 1, "other task")} three times or more` : ""}.`);
  }
  if (facts.skipped.length) lines.push(`You skipped ${facts.skipped.length === 1 ? `**${facts.skipped[0]}**` : `${facts.skipped.length} tasks, among them **${facts.skipped[0]}**`}.`);
  if (facts.goalsTotal) lines.push(`Weekly goals: ${facts.goalsDone} of ${facts.goalsTotal} done.`);
  else lines.push("No weekly goals were set for this week.");
  lines.push(`${plural(facts.done, "task")} done, ${facts.added} added${facts.overdue ? `, ${facts.overdue} overdue now` : ""}.`);
  if (facts.staleInbox > 2 && lines.length < 4) lines.push(`${plural(facts.staleInbox, "inbox item")} have waited a week or more.`);
  if (facts.cycle) lines.push(`Your 12 weeks: ${facts.cycle}.`);
  const question = facts.moved.length ? "What is really in the way of that one, sir?" : facts.goalsTotal && facts.goalsDone < facts.goalsTotal ? "What stopped the rest, sir?" : "What went well this week, and what got in your way?";
  return ["📊 **Sir, let's look at the week before we plan the next.**", "", ...lines, "", question, "", "_Talk to me as long as you like. When you are ready, tap Plan next week._"].join("\n");
}
