import "server-only";
import { requireDb } from "./db";
import { currentCycle } from "./cycle";
import { cycleHeadline } from "./cycle-rules";
import type { HistoryEntry } from "./history-rules";
import { staleInbox, type OpenTask } from "./smart-rules";
import { inDayOrder, OPEN_STATUSES, type Task } from "./tasks";
import { getSettings, updateSettings } from "./settings";
import { formatTime, localDate, parseLocalDateTime } from "./time";
import { weekGoals } from "./week-goals";
import { shiftDay, weekStart } from "./week-rules";
import { factsForPrompt, historyFacts, opener, type WeekFacts } from "./week-review-rules";

const DAY_MS = 24 * 60 * 60_000;
/** How long the talk keeps its facts in Tony's view. */
const TALK_HOURS = 4;

/** The week's facts, from the task history and the lists. Every part tolerates a missing table. */
export async function gatherFacts(now = new Date()): Promise<WeekFacts> {
  const db = requireDb();
  const since = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const [done, added, open, history, goals, cycle] = await Promise.all([
    db.from("tasks").select("id", { count: "exact", head: true }).eq("status", "done").gte("completed_at", since),
    db.from("tasks").select("id", { count: "exact", head: true }).gte("created_at", since).neq("kind", "prayer"),
    db.from("tasks").select().in("status", OPEN_STATUSES).limit(500),
    db.from("task_history").select().gte("created_at", since).eq("action", "update").order("id").limit(3000),
    weekGoals(now).catch(() => []),
    currentCycle(now).catch(() => undefined),
  ]);
  const rows = (open.data ?? []) as unknown as (OpenTask & { kind: string | null })[];
  const overdue = rows.filter((row) => row.kind !== "prayer" && row.due_at && new Date(row.due_at).getTime() < now.getTime()).length;
  // The week just ending: on Sunday that is this week.
  const week = weekStart(localDate(now));
  const mine = goals.filter((goal) => goal.week_start === week);
  return {
    done: done.count ?? 0,
    added: added.count ?? 0,
    overdue,
    staleInbox: staleInbox(rows.filter((row) => row.kind !== "prayer"), now).length,
    ...historyFacts(history.error ? [] : ((history.data ?? []) as HistoryEntry[])),
    goalsDone: mine.filter((goal) => goal.done).length,
    goalsTotal: mine.length,
    cycle: cycle && cycle.status.state === "running" ? cycleHeadline(cycle.status) : undefined,
  };
}

/** Begins the talk: the opening message, and the facts kept in Tony's view for a few hours. */
export async function startWeekTalk(now = new Date()): Promise<{ text: string; rows: { text: string; data: string }[][] }> {
  const facts = await gatherFacts(now);
  await updateSettings({ week_review: { at: now.toISOString(), facts: factsForPrompt(facts) } } as never).catch(() => undefined);
  return { text: opener(facts), rows: [[{ text: "🗓 Plan next week", data: "wk:open" }]] };
}

const dayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", weekday: "short", day: "numeric", month: "short" }).format(parseLocalDateTime(`${day}T12:00`)!);

/**
 * The rest of his week as plain facts, for a talk about it (10 Dec 04:03: "I just wanted to replan my week …
 * by discussing with him, but he sent me just bunch of text"): his outcomes, what is overdue, and what each
 * day left already holds. Read by Tony, never sent to him as it is.
 */
export async function replanFacts(now = new Date()): Promise<string> {
  const db = requireDb();
  const today = localDate(now);
  const sunday = shiftDay(weekStart(today), 6);
  const [open, goals] = await Promise.all([db.from("tasks").select().in("status", OPEN_STATUSES).limit(500), weekGoals(now).catch(() => [])]);
  const tasks = ((open.data ?? []) as Task[]).filter((task) => task.kind !== "prayer");
  const mine = goals.filter((goal) => goal.week_start === weekStart(today));
  const overdue = tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) < today).sort((x, y) => x.due_at!.localeCompare(y.due_at!));
  const inbox = tasks.filter((task) => !task.due_at && task.status === "inbox" && !task.free_time);
  const lines = [
    `Today: ${dayName(today)}. The week runs to ${dayName(sunday)}.`,
    mine.length ? `His outcomes this week: ${mine.map((goal) => `${goal.title}${goal.done ? " (done)" : ""}`).join("; ")}.` : "He has chosen no outcomes for this week yet.",
    overdue.length ? `Overdue (${overdue.length}): ${overdue.slice(0, 15).map((task) => `#${task.id} ${task.title} (${dayName(localDate(new Date(task.due_at!)))})`).join("; ")}${overdue.length > 15 ? "; …" : ""}.` : "Nothing is overdue.",
  ];
  for (let day = today; day <= sunday; day = shiftDay(day, 1)) {
    const onDay = inDayOrder(tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) === day));
    lines.push(`${dayName(day)}: ${onDay.length ? onDay.slice(0, 10).map((task) => `${task.anytime ? "any time" : formatTime(new Date(task.due_at!))} #${task.id} ${task.title}`).join("; ") : "nothing yet"}${onDay.length > 10 ? `; +${onDay.length - 10} more` : ""}.`);
  }
  lines.push(`Inbox, no date: ${inbox.length}.`);
  return lines.join("\n");
}

/** The talk's opening card: built in code, so it always looks the same and uses Telegram's own pieces. */
export type TalkCard = { markdown: string; question: string; options: string[] };

const weekdayShort = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", weekday: "short" }).format(parseLocalDateTime(`${day}T12:00`)!);
/** A button's words: whole words only, about one line on a phone. */
const label = (text: string, max = 40) => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${(cut.lastIndexOf(" ") > max / 2 ? cut.slice(0, cut.lastIndexOf(" ")) : cut).trimEnd()}…`;
};

/**
 * The week at a glance, for the start of the talk (10 Dec 04:18: the first answer was two paragraphs of prose,
 * "where is the Telegram's feature here?"): a heading, the counts on one line, the overdue that matter most as a
 * ticking list (each gets ✓ Done), and one question with tappable answers.
 */
export async function replanCard(now = new Date()): Promise<TalkCard> {
  const db = requireDb();
  const today = localDate(now);
  const monday = weekStart(today);
  const sunday = shiftDay(monday, 6);
  const [open, goals, cycle] = await Promise.all([db.from("tasks").select().in("status", OPEN_STATUSES).limit(500), weekGoals(now).catch(() => []), currentCycle(now).catch(() => undefined)]);
  const tasks = ((open.data ?? []) as Task[]).filter((task) => task.kind !== "prayer");
  const on = (day: string) => tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) === day).length;
  const overdue = tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) < today);
  // What matters most: his main priorities, one-off tasks before the ones that come round anyway, urgent first, oldest first.
  const top = [...overdue]
    .sort((x, y) => Number(Boolean(y.main_priority)) - Number(Boolean(x.main_priority)) || Number(Boolean(x.repeat_rule)) - Number(Boolean(y.repeat_rule)) || x.priority - y.priority || x.due_at!.localeCompare(y.due_at!))
    .slice(0, 3);
  const outcomes = goals.filter((goal) => goal.week_start === monday && !goal.done);
  const twelve = cycle && cycle.status.state === "running" ? cycle.goals.filter((goal) => !goal.done) : [];

  const days: string[] = [];
  for (let day = today; day <= sunday; day = shiftDay(day, 1)) days.push(day);
  const counts = days.map((day) => `${day === today ? "Today" : weekdayShort(day)} **${on(day)}**`).join(" · ");
  const lines = [`### 🗓 Your week · ${today.slice(0, 7) === sunday.slice(0, 7) ? dayName(today).replace(/ \w+$/, "") : dayName(today)} – ${dayName(sunday)}`, `${overdue.length ? `⚠️ **${overdue.length} overdue** · ` : "✅ Nothing overdue · "}${counts}`];
  if (twelve.length) lines.push(`🎯 12 weeks: ${twelve.map((goal) => `**${goal.title}**`).join(" · ")}`);
  if (outcomes.length) lines.push(`🏁 This week: ${outcomes.map((goal) => `**${goal.title}**`).join(" · ")}`);
  if (top.length) lines.push("", "### Overdue that matter most", ...top.map((task) => `- [ ] ${task.title}`));

  // The answers he is likely to give, as buttons: his outcomes if he chose them; otherwise his 12-week goals and
  // the overdue things that matter most.
  const question = outcomes.length ? "Which of these comes first this week?" : "What would make this week a win?";
  const pool = outcomes.length ? outcomes.map((goal) => goal.title) : [...twelve.map((goal) => goal.title), ...top.filter((task) => !task.repeat_rule).map((task) => task.title)];
  const options = [...new Set(pool.map((title) => label(title)))].slice(0, 3);
  lines.push("", `**${question}** ${options.length ? "Tap one, or tell me." : "Tell me in a few words."}`);
  return { markdown: lines.join("\n"), question, options };
}

/** He wants to rethink the rest of the week by talking it through: the facts go into Tony's view for a few hours. */
export async function startReplanTalk(now = new Date()): Promise<{ facts: string; card: TalkCard }> {
  const [facts, card] = await Promise.all([replanFacts(now), replanCard(now)]);
  await updateSettings({ week_review: { at: now.toISOString(), facts, mode: "replan" } } as never);
  return { facts, card };
}

/** How Tony talks while he replans the week with him. */
export const REPLAN_RULES = [
  "REPLAN TALK is on: he is rethinking the rest of his week with you, by talking, like with a coach. You are not a scheduler printing a plan. He has already seen the week card (the counts, the overdue that matter most, and the question what would make the week a win).",
  "- Write for Telegram, never paragraphs: one point per line, at most five lines, bold only the key word or number. His tasks always as a task list (\"- [ ] Title\", one per line, by their titles; Tony adds ✓ Done to each), never inside a sentence. End with one question on its own line, in bold.",
  "- When the answers to your question can be guessed (do it this week, park it, drop it; a day; which of two tasks), call ask with two to four short options so he can tap. Only ask's question is shown, so put the one or two lines you want to say before the question inside it.",
  "- Go step by step: what matters most this week (his outcomes; if he names some, add them with week_goal), then the overdue pile (two or three at a time: this week, park, or drop?), then where the big things go.",
  "- Suggest concretely, with a reason (\"Friday morning is free: the IELTS study could go there\"), and change only what he agrees to. When he decides, do it at once with the task tools (update_task, big3, week_goal; drop only with his tap) and confirm in one line.",
  "- Never send the whole week, a table or a day-by-day list, and never call plan unless he hands it over in so many words (\"just plan it\", \"you decide\", \"fill the week\"). When the main points are settled, sum up in two or three lines.",
].join("\n");

/** Tony's prompt while a talk is on: the facts and how to talk. Nothing otherwise (and nothing before migration 0037). */
export async function weekTalkForPrompt(now = new Date()): Promise<string | undefined> {
  const state = (await getSettings().catch(() => undefined) as { week_review?: { at: string; facts: string; mode?: string } | null } | undefined)?.week_review;
  if (!state?.at || now.getTime() - new Date(state.at).getTime() > TALK_HOURS * 60 * 60_000) return undefined;
  // Mid-week replanning: the facts as they are now (he may have moved things since the talk began).
  if (state.mode === "replan") return [REPLAN_RULES, "The rest of his week (from the record; quote only these):", await replanFacts(now).catch(() => state.facts)].join("\n");
  return [
    "SUNDAY TALK is on: he and you are reviewing the week together, like a coach and a friend, not a scheduler.",
    "The week's facts (from the record; quote only these, never invent a number):",
    state.facts,
    "How to talk: answer what he says, one point at a time, in a few lines. Name patterns plainly and kindly (a task moved again and again, goals not reached) and ask what is behind them; suggest a clearer or smaller version when a task keeps slipping. Do not add, move or schedule tasks in this talk unless he asks. When he says he is ready to plan, tell him to tap Plan next week (or send /week).",
  ].join("\n");
}

/** The talk is over: planning has begun. */
export async function endWeekTalk(): Promise<void> {
  await updateSettings({ week_review: null } as never).catch(() => undefined);
}
