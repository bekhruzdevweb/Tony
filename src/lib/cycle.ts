import "server-only";
import { requireDb } from "./db";
import { CYCLE_DAYS, MAX_CYCLE_GOALS, cycleMorning, cyclePrompt, cycleStatus, type CycleGoalLine, type CycleStatus } from "./cycle-rules";
import { localDate } from "./time";

/** The 12-week year (Phase T). Before migration 0037 the tables are missing: there is no cycle, and nothing fails. */
export type Cycle = { id: number; start_on: string; goals: (CycleGoalLine & { cycle_id: number })[]; status: CycleStatus };

export async function currentCycle(now = new Date()): Promise<Cycle | undefined> {
  const db = requireDb();
  const found = await db.from("cycles").select().order("id", { ascending: false }).limit(1).maybeSingle();
  if (found.error || !found.data) return undefined;
  const cycle = found.data as { id: number; start_on: string };
  const goals = await db.from("cycle_goals").select().eq("cycle_id", cycle.id).order("id");
  return { id: cycle.id, start_on: cycle.start_on, goals: (goals.data ?? []) as Cycle["goals"], status: cycleStatus(cycle.start_on, localDate(now)) };
}

/** Starts a new cycle on a day (today by default): the goals of the one before stay with it. */
export async function startCycle(startOn: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startOn)) return { ok: false, error: "A start day looks like 2026-12-07" };
  const { error } = await requireDb().from("cycles").insert({ start_on: startOn });
  return error ? { ok: false, error: "Could not start the 12 weeks (is migration 0037 applied?)" } : { ok: true };
}

export async function addCycleGoal(title: string, now = new Date()): Promise<{ ok: true; goal: string } | { ok: false; error: string }> {
  const text = title.replace(/\s+/g, " ").trim().slice(0, 140);
  if (!text) return { ok: false, error: "A goal needs a few words" };
  const cycle = await currentCycle(now);
  if (!cycle) return { ok: false, error: "Start the 12 weeks first" };
  if (cycle.goals.length >= MAX_CYCLE_GOALS) return { ok: false, error: `The 12 weeks hold ${MAX_CYCLE_GOALS} goals at most: remove one first` };
  if (cycle.goals.some((goal) => goal.title.toLowerCase() === text.toLowerCase())) return { ok: false, error: "That goal is already there" };
  const { error } = await requireDb().from("cycle_goals").insert({ cycle_id: cycle.id, title: text });
  return error ? { ok: false, error: "Could not save the goal" } : { ok: true, goal: text };
}

export async function setCycleGoalDone(id: number, done: boolean): Promise<boolean> {
  const { data, error } = await requireDb().from("cycle_goals").update({ done }).eq("id", id).select("id");
  return !error && (data ?? []).length > 0;
}

export async function removeCycleGoal(id: number): Promise<boolean> {
  const { data, error } = await requireDb().from("cycle_goals").delete().eq("id", id).select("id");
  return !error && (data ?? []).length > 0;
}

export async function cycleForPrompt(now = new Date()): Promise<string> {
  const cycle = await currentCycle(now).catch(() => undefined);
  return cyclePrompt(cycle?.start_on, cycle?.goals ?? [], localDate(now));
}

/** The line for the morning message; nothing when no cycle runs. */
export async function cycleMorningLine(now = new Date()): Promise<string | undefined> {
  const cycle = await currentCycle(now).catch(() => undefined);
  if (!cycle || cycle.status.state === "ahead" && cycle.status.startsIn > 7) return undefined;
  return cycleMorning(cycle.status, cycle.goals);
}

export { CYCLE_DAYS, MAX_CYCLE_GOALS };
