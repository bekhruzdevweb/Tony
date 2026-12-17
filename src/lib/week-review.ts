import "server-only";
import { requireDb } from "./db";
import { currentCycle } from "./cycle";
import { cycleHeadline } from "./cycle-rules";
import type { HistoryEntry } from "./history-rules";
import { staleInbox, type OpenTask } from "./smart-rules";
import { OPEN_STATUSES } from "./tasks";
import { getSettings, updateSettings } from "./settings";
import { localDate } from "./time";
import { weekGoals } from "./week-goals";
import { cardFlow, flowPrompt, planFacts } from "./week-plan";
import { weekStart } from "./week-rules";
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

/** Tony's prompt while a talk is on: the facts and how to talk. Nothing otherwise (and nothing before migration 0037). */
export async function weekTalkForPrompt(now = new Date()): Promise<string | undefined> {
  const state = (await getSettings().catch(() => undefined) as { week_review?: { at: string; facts: string; mode?: string } | null } | undefined)?.week_review;
  if (!state?.at || now.getTime() - new Date(state.at).getTime() > TALK_HOURS * 60 * 60_000) return undefined;
  // Planning the week together (10 Dec): the card leads; Tony's words only move it on.
  if (state.mode === "replan") {
    // Only a planning with its card in the chat steers his chat; one begun in the app does not (phase 4).
    const flow = await cardFlow(now);
    return flow ? flowPrompt({ ...flow, facts: await planFacts(now).catch(() => flow.facts) }) : undefined;
  }
  return [
    "SUNDAY TALK is on: he and you are reviewing the week together, like a coach and a friend, not a scheduler.",
    "The week's facts (from the record; quote only these, never invent a number):",
    state.facts,
    "How to talk: answer what he says, one point at a time, in a few lines. Name patterns plainly and kindly (a task moved again and again, goals not reached) and ask what is behind them; suggest a clearer or smaller version when a task keeps slipping. Do not add, move or schedule tasks in this talk unless he asks. When he says he is ready to plan, tell him to tap Plan next week (or send /week).",
  ].join("\n");
}

/** The talk is over (or planning has begun): returns the planning card's message, if there was one. */
export async function endWeekTalk(): Promise<number | undefined> {
  const state = ((await getSettings().catch(() => undefined)) as { week_review?: { mode?: string; card?: number } | null } | undefined)?.week_review;
  await updateSettings({ week_review: null } as never).catch(() => undefined);
  return state?.mode === "replan" && state.card ? state.card : undefined;
}
