import "server-only";
import { InlineKeyboard, type Bot } from "grammy";
import { retire, sendHtml, track } from "./chat-log";
import { cycleStatus } from "./cycle-rules";
import type { AppGame, AppGrowth, AppMoney } from "./app-types";
import { requireDb } from "./db";
import { logEvent } from "./events";
import { esc, i } from "./html";
import { getSettings, updateSettings, type Settings } from "./settings";
import { isPrayer, OPEN_STATUSES, type Task } from "./tasks";
import { addMinutes, dayBounds, formatTime, hisDate, localDate, minuteOfDay, parseClock, parseLocalDateTime } from "./time";
import * as R from "./game-rules";
import type { Category, GameEvent, GameState, Totals } from "./game-rules";

type RichMessage = Parameters<Bot["api"]["sendRichMessage"]>[1];
type RichBlock = NonNullable<RichMessage["blocks"]>[number];
type RichText = Extract<RichBlock, { type: "paragraph" }>["text"];
const cell = (text: RichText | undefined, align: "left" | "center" | "right" = "left") => ({ ...(text === undefined || text === "" ? {} : { text }), align, valign: "middle" as const });
const listOf = (lines: string[]) => ({ type: "list", items: lines.map((line) => ({ blocks: [{ type: "paragraph", text: line }] })) }) as RichBlock;

/**
 * Tony 2.0's game engine (phase 1, 16 Dec), on top of the rules in game-rules.ts. Every gain and loss is a row in
 * xp_events written once under a key that names what happened; levels come from the sums. Taps and his words award
 * points as they happen (a task done, a prayer marked, a bedtime); the minute tick judges what was missed (prayers,
 * unanswered reminders, the 23:00 settlement with the night report) and announces level changes. Until migration
 * 0038 is applied, or before the game has started, every function here does nothing and never throws into the
 * caller's work.
 */

export type Xp = {
  points: number;
  category: Category;
  label: string;
  /** A prayer told after its time ended, within the grace: how many minutes after, and whether its −15 was taken back. */
  minutesLate?: number;
  missTakenBack?: boolean;
};

const db = () => requireDb();

// ── State ───────────────────────────────────────────────────────────────

/** The game's state, or undefined before it has started (or before migration 0038). */
export async function gameState(): Promise<GameState | undefined> {
  try {
    const game = ((await getSettings()) as { game?: GameState | null }).game;
    return game && typeof game.start === "string" && typeof game.started_at === "string" ? game : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Starts Season 1 the first time it is called with the database ready: the game goes live now, at Level 1.
 * Returns the state, or undefined while migration 0038 is not applied.
 */
export async function startGame(now = new Date()): Promise<GameState | undefined> {
  const settings = (await getSettings()) as { game?: GameState | null };
  // No game column at all: the database update has not been applied yet.
  if (!("game" in settings)) return undefined;
  const game = settings.game;
  if (game && typeof game.start === "string" && typeof game.started_at === "string") return game;
  const fresh: GameState = { start: localDate(now), started_at: now.toISOString(), level: 1, levels: {} };
  await updateSettings({ game: fresh });
  await logEvent("game_started", { start: fresh.start });
  return fresh;
}

async function saveState(state: GameState): Promise<void> {
  await updateSettings({ game: state });
}

// ── Events ──────────────────────────────────────────────────────────────

type Award = { key: string; day: string; category: Category; points: number; reason: string; taskId?: number | null };

/** Writes one gain or loss. False when that thing has already been counted (its key is taken). */
async function award(event: Award): Promise<boolean> {
  const write = (category: string) =>
    db()
      .from("xp_events")
      .insert({ key: event.key, day: event.day, category, points: Math.round(event.points), reason: event.reason.slice(0, 200), task_id: event.taskId ?? null });
  let { error } = await write(event.category);
  // Health (17 Dec) before its database update is run: written under the old names, which that update turns into
  // Health and which every read already counts as Health.
  if (error && (error as { code?: string }).code === "23514" && event.category === "health") ({ error } = await write(/^(bed|up):/.test(event.key) ? "sleep" : "body"));
  if (!error) return true;
  if ((error as { code?: string }).code === "23505") return false;
  throw new Error(`award: ${error.message}`);
}

async function exists(key: string): Promise<boolean> {
  const { count, error } = await db().from("xp_events").select("id", { count: "exact", head: true }).eq("key", key);
  if (error) throw new Error(`exists: ${error.message}`);
  return (count ?? 0) > 0;
}

async function countLike(pattern: string, filter: { day?: string; taskId?: number; positive?: boolean } = {}): Promise<number> {
  let query = db().from("xp_events").select("id", { count: "exact", head: true }).like("key", pattern);
  if (filter.day) query = query.eq("day", filter.day);
  if (filter.taskId !== undefined) query = query.eq("task_id", filter.taskId);
  if (filter.positive) query = query.gt("points", 0);
  const { count, error } = await query;
  if (error) throw new Error(`countLike: ${error.message}`);
  return count ?? 0;
}

/** Sums per category, between two days when given: one call to the database's own sum, or page by page without it. */
export async function totals(fromDay?: string, toDay?: string): Promise<Totals> {
  const sums = R.emptyTotals();
  let rpc: { data: unknown; error: unknown } = { data: null, error: "not called" };
  try {
    rpc = await db().rpc("xp_totals", { from_day: fromDay ?? null, to_day: toDay ?? null });
  } catch {
    // No such function here (an older database, or the evals' stand-in): the rows are summed below.
  }
  if (!rpc.error && Array.isArray(rpc.data)) {
    for (const row of rpc.data as { category: string; points: number | string }[]) {
      const category = R.asCategory(row.category);
      if (category) sums[category] += Number(row.points);
    }
    return sums;
  }
  for (let offset = 0; ; offset += 1000) {
    let query = db().from("xp_events").select("category, points").order("id").range(offset, offset + 999);
    if (fromDay) query = query.gte("day", fromDay);
    if (toDay) query = query.lte("day", toDay);
    const { data, error } = await query;
    if (error) throw new Error(`totals: ${error.message}`);
    const rows = (data ?? []) as { category: string; points: number }[];
    for (const row of rows) {
      const category = R.asCategory(row.category);
      if (category) sums[category] += Number(row.points);
    }
    if (rows.length < 1000) break;
  }
  return sums;
}

/**
 * The season, in step with his 12-week year: Season 1 is the 12 weeks running when the game began, and its day is
 * the cycle's. Without a running cycle, seasons of 84 days are counted from the day the game began.
 */
export async function seasonOf(state: GameState, now = new Date()): Promise<{ season: number; day: number; start: string }> {
  const today = localDate(now);
  const { data } = await db().from("cycles").select("start_on").order("start_on");
  const starts = ((data ?? []) as { start_on: string }[]).map((row) => String(row.start_on).slice(0, 10));
  const running = [...starts].reverse().find((start) => cycleStatus(start, today).state === "running");
  if (running) {
    const first = starts.findIndex((start) => start <= state.start && cycleStatus(start, state.start).state === "running");
    const season = first >= 0 ? starts.indexOf(running) - first + 1 : 1;
    return { season: Math.max(1, season), day: cycleStatus(running, today).day, start: running };
  }
  const days = Math.max(1, R.daysBetween(state.start, today) + 1);
  const season = Math.floor((days - 1) / 84) + 1;
  return { season, day: ((days - 1) % 84) + 1, start: R.addDays(state.start, (season - 1) * 84) };
}

async function eventsOf(day: string): Promise<GameEvent[]> {
  const { data, error } = await db().from("xp_events").select("key, day, category, points, reason, task_id, created_at").eq("day", day).order("created_at");
  if (error) throw new Error(`eventsOf: ${error.message}`);
  return ((data ?? []) as GameEvent[]).map((event) => ({ ...event, category: R.asCategory(event.category) ?? event.category, day: String(event.day).slice(0, 10) }));
}

// ── Tasks ───────────────────────────────────────────────────────────────

async function areaOf(projectId: number | null | undefined): Promise<string | undefined> {
  if (!projectId) return undefined;
  const { data } = await db().from("projects").select("name").eq("id", projectId).maybeSingle();
  return (data as { name?: string } | null)?.name;
}

const categoryFor = async (task: Task) => R.categoryOf(task, await areaOf(task.project_id));

/** The days of the last month with something done in a category, before today. */
async function activeDays(category: Category, today: string): Promise<string[]> {
  const { data, error } = await db().from("xp_events").select("day").eq("category", category).gt("points", 0).like("key", "done:%").gte("day", R.addDays(today, -30)).lt("day", today);
  if (error) throw new Error(`activeDays: ${error.message}`);
  return ((data ?? []) as { day: string }[]).map((row) => String(row.day).slice(0, 10));
}

async function earnedToday(category: Category, day: string): Promise<number> {
  const { data, error } = await db().from("xp_events").select("points").eq("category", category).eq("day", day).gt("points", 0);
  if (error) throw new Error(`earnedToday: ${error.message}`);
  return ((data ?? []) as { points: number }[]).reduce((sum, row) => sum + Number(row.points), 0);
}

/** A finished task's points (and the main priority's bonus), once per occurrence. */
async function doneAward(task: Task, now: Date, logged = false, onTime = false): Promise<Xp | undefined> {
  const today = localDate(now);
  const dueDay = task.due_at ? localDate(new Date(task.due_at)) : today;
  const category = await categoryFor(task);
  const lateDays = onTime ? 0 : Math.max(0, R.daysBetween(dueDay, today));
  const quick = now.getTime() - new Date(task.created_at).getTime() < R.QUICK_MINUTES * 60_000;
  const streak = R.streakDays(await activeDays(category, today), today);
  const raw = R.taskPoints({ minutes: task.duration_minutes, anytime: task.anytime, priority: task.priority, lateDays, streak, quick, logged });
  const points = R.capped(raw, await earnedToday(category, today));
  const reason = logged ? `${task.title} (done, not planned)` : lateDays > 0 ? `${task.title} (late)` : task.title;
  const counted = await award({ key: `done:${task.id}:${dueDay}`, day: today, category, points, reason, taskId: task.id });
  if (!counted) return undefined;
  if (task.main_priority) await award({ key: `main:${task.id}:${today}`, day: today, category: "discipline", points: R.POINTS.main, reason: `Main priority done: ${task.title}`, taskId: task.id });
  return { points, category, label: R.pointsLabel(points, category) };
}

/**
 * Done or Skip, from any path (a button, his words, the app): called by finishTask with the task as it was. A skip
 * costs what the task would have earned, but nothing from Discipline. Never throws.
 */
export async function onFinish(task: Task, how: "done" | "skipped", now = new Date(), options: { logged?: boolean; onTime?: boolean } = {}): Promise<Xp | undefined> {
  try {
    if (task.status === "draft") return undefined;
    const state = await gameState();
    if (!state || localDate(now) < state.start) return undefined;
    if (isPrayer(task)) return how === "done" ? await prayed(task, state, now) : undefined;
    if (how === "done") return await doneAward(task, now, options.logged, options.onTime);
    const dueDay = task.due_at ? localDate(new Date(task.due_at)) : localDate(now);
    // From before the game, or already counted as missed: skipping it now loses nothing more.
    if (task.due_at && new Date(task.due_at).getTime() < new Date(state.started_at).getTime()) return undefined;
    if (await exists(`miss:${task.id}:${dueDay}`)) return undefined;
    const category = await categoryFor(task);
    const points = R.missedPoints(task);
    const counted = await award({ key: `skip:${task.id}:${dueDay}`, day: localDate(now), category, points, reason: `Skipped: ${task.title}`, taskId: task.id });
    return counted ? { points, category, label: R.pointsLabel(points, category) } : undefined;
  } catch (error) {
    console.error("Game: could not count a finished task:", error);
    return undefined;
  }
}

/** ↩ Undo on a task ticked today: its points go again (it was not done after all). */
export async function revokeDone(taskId: number, now = new Date()): Promise<void> {
  try {
    const today = localDate(now);
    for (const pattern of ["done:%", "main:%"]) await db().from("xp_events").delete().eq("task_id", taskId).eq("day", today).like("key", pattern);
    // A prayer unmarked (the app's tick, tapped again): its +10 goes, and the all-five bonus with it. A miss stays.
    await db().from("xp_events").delete().eq("task_id", taskId).eq("day", today).like("key", "prayer:%").gt("points", 0);
    if ((await countLike(`prayer:${today}:%`, { positive: true })) < 5) await db().from("xp_events").delete().eq("key", `prayers:${today}`);
  } catch (error) {
    console.error("Game: could not take back a tick:", error);
  }
}

/**
 * He moved a task (a button or his words; never Tony's own placing). The first move by its time (or within ten minutes,
 * as when he answers its reminder) is free; a later move (not yet counted as missed) or any move after the first costs
 * 5 Discipline. Call with the task as it was. Never throws.
 */
export async function onMove(task: Task, now = new Date()): Promise<void> {
  try {
    if (!task.due_at || isPrayer(task) || !OPEN_STATUSES.includes(task.status)) return;
    const state = await gameState();
    if (!state || new Date(task.due_at).getTime() < new Date(state.started_at).getTime()) return;
    const dueDay = localDate(new Date(task.due_at));
    const again = (await countLike("move:%", { taskId: task.id })) > 0;
    // Answering its reminder ("Later" → Tomorrow) within a few minutes is still moving it at its time.
    const late = new Date(task.due_at).getTime() + R.POINTS.moveGrace * 60_000 < now.getTime() && !(await exists(`miss:${task.id}:${dueDay}`));
    const points = again || late ? R.POINTS.move : 0;
    const reason = again ? `Moved again: ${task.title}` : late ? `Moved after its time: ${task.title}` : `Moved: ${task.title}`;
    await award({ key: `move:${task.id}:${now.getTime()}`, day: localDate(now), category: "discipline", points, reason, taskId: task.id });
  } catch (error) {
    console.error("Game: could not count a move:", error);
  }
}

// ── Prayers ─────────────────────────────────────────────────────────────

type PrayerRow = { id: number; title: string; due_at: string; status: string };

async function prayersOf(day: string): Promise<PrayerRow[]> {
  const { start, end } = dayBounds(parseLocalDateTime(`${day}T12:00`)!);
  const { data, error } = await db().from("tasks").select("id, title, due_at, status").eq("kind", "prayer").gte("due_at", start.toISOString()).lt("due_at", end.toISOString()).order("due_at");
  if (error) throw new Error(`prayersOf: ${error.message}`);
  return (data ?? []) as PrayerRow[];
}

/** A prayer can be marked until the next one starts; Isha until 05:00. */
function closesAt(prayer: { due_at: string }, sameDay: PrayerRow[], day: string): Date {
  const at = new Date(prayer.due_at).getTime();
  const next = sameDay.find((row) => new Date(row.due_at).getTime() > at);
  return next ? new Date(next.due_at) : parseLocalDateTime(`${R.addDays(day, 1)}T05:00`)!;
}

async function prayed(task: Task, state: GameState, now: Date): Promise<Xp | undefined> {
  if (!task.due_at || new Date(task.due_at).getTime() < new Date(state.started_at).getTime()) return undefined;
  const day = localDate(new Date(task.due_at));
  const closes = closesAt(task as { due_at: string }, await prayersOf(day), day).getTime();
  const minutesLate = Math.max(0, Math.round((now.getTime() - closes) / 60_000));
  // Told within the grace after its time ended (19 Dec: "I prayed asr broo" four minutes into Maghrib): it still
  // counts in full, and the −15 the tick gave when its time ended is taken back. Later than that, it earns nothing.
  if (now.getTime() >= closes + R.POINTS.prayerGrace * 60_000) return undefined;
  const key = `prayer:${day}:${task.title}`;
  let missTakenBack = false;
  if (now.getTime() >= closes) {
    const removed = await db().from("xp_events").delete().eq("key", key).lt("points", 0).select("id");
    missTakenBack = ((removed.data ?? []) as unknown[]).length > 0;
  }
  const counted = await award({ key, day, category: "faith", points: R.POINTS.prayer, reason: now.getTime() >= closes ? `Prayed ${task.title} (told ${minutesLate} min after)` : `Prayed ${task.title}`, taskId: task.id });
  if (!counted) return undefined;
  if ((await countLike(`prayer:${day}:%`, { positive: true })) >= 5) await award({ key: `prayers:${day}`, day, category: "faith", points: R.POINTS.allPrayers, reason: "All five prayers on time" });
  return { points: R.POINTS.prayer, category: "faith", label: R.pointsLabel(R.POINTS.prayer, "faith"), ...(now.getTime() >= closes ? { minutesLate, missTakenBack } : {}) };
}

/** When a prayer's time ends (the next one starts; Isha's at 05:00), and the prayer that comes next. */
export async function prayerWindow(task: { title: string; due_at: string }): Promise<{ closes: Date; next?: string }> {
  const day = localDate(new Date(task.due_at));
  const rows = await prayersOf(day);
  const at = new Date(task.due_at).getTime();
  const next = rows.find((row) => new Date(row.due_at).getTime() > at);
  return { closes: closesAt(task, rows, day), ...(next ? { next: next.title } : {}) };
}

/** Yesterday's and today's prayers whose time to be marked has passed without a mark: −15 Faith each. */
export async function settlePrayers(state: GameState, now = new Date()): Promise<number> {
  let missed = 0;
  const today = localDate(now);
  for (const day of [R.addDays(today, -1), today]) {
    if (day < state.start) continue;
    const rows = await prayersOf(day);
    for (const prayer of rows) {
      if (prayer.status === "dropped" || new Date(prayer.due_at).getTime() < new Date(state.started_at).getTime()) continue;
      if (now.getTime() < closesAt(prayer, rows, day).getTime()) continue;
      if (await award({ key: `prayer:${day}:${prayer.title}`, day, category: "faith", points: R.POINTS.prayerMiss, reason: `${prayer.title} not marked`, taskId: prayer.id })) missed++;
    }
  }
  return missed;
}

// ── Reminders left unanswered ───────────────────────────────────────────

/** A reminder sent two hours ago and still not answered, its task still open: −5 Discipline, once a task a day. */
export async function settleUnanswered(state: GameState, now = new Date()): Promise<number> {
  const since = new Date(Math.max(new Date(state.started_at).getTime(), addMinutes(now, -26 * 60).getTime()));
  const before = addMinutes(now, -R.POINTS.unansweredMinutes);
  if (before.getTime() <= since.getTime()) return 0;
  const { data, error } = await db()
    .from("reminders")
    .select("id, task_id, sent_at, kind, task:tasks(*)")
    .eq("state", "sent")
    .in("kind", ["due", "nudge"])
    .gte("sent_at", since.toISOString())
    .lte("sent_at", before.toISOString());
  if (error) throw new Error(`settleUnanswered: ${error.message}`);
  let counted = 0;
  for (const row of (data ?? []) as unknown as { task_id: number | null; sent_at: string; task: Task | null }[]) {
    const task = row.task;
    if (!task || isPrayer(task) || !OPEN_STATUSES.includes(task.status)) continue;
    const day = localDate(new Date(row.sent_at));
    if (await award({ key: `unanswered:${task.id}:${day}`, day, category: "discipline", points: R.POINTS.unanswered, reason: `Reminder left unanswered: ${task.title}`, taskId: task.id })) counted++;
  }
  return counted;
}

// ── Planning ────────────────────────────────────────────────────────────

async function big3Count(day: string): Promise<number> {
  const { count, error } = await db().from("tasks").select("id", { count: "exact", head: true }).eq("big3_on", day).neq("status", "dropped");
  if (error) throw new Error(`big3Count: ${error.message}`);
  return count ?? 0;
}

/**
 * The nights in a row he planned the next day, before `day` (17 Dec: "if I keep it consistent, my discipline should
 * improve"): plan:<d> earned for d = day − 1, day − 2, … until a night that was not.
 */
export async function plannedNights(day: string): Promise<number> {
  const { data, error } = await db().from("xp_events").select("key").like("key", "plan:%").gt("points", 0).gte("day", R.addDays(day, -60));
  if (error) throw new Error(`plannedNights: ${error.message}`);
  const planned = new Set(((data ?? []) as { key: string }[]).map((row) => row.key.slice(5)));
  let nights = 0;
  while (planned.has(R.addDays(day, -(nights + 1)))) nights += 1;
  return nights;
}

/** What planning `day` the night before pays: +20 Discipline, more with each night in a row (the streak's bonus). */
async function planPoints(day: string): Promise<number> {
  return Math.round(R.POINTS.plan * R.streakFactor((await plannedNights(day)) + 1));
}

/** Tomorrow's Big 3 complete before 23:00: tomorrow is planned, +20 Discipline at once (more on a streak). Never throws. */
export async function onBig3(day: string, now = new Date()): Promise<Xp | undefined> {
  try {
    const state = await gameState();
    if (!state) return undefined;
    const today = localDate(now);
    if (day !== R.addDays(today, 1) || minuteOfDay(now) >= 23 * 60 || today < state.start) return undefined;
    if ((await big3Count(day)) < R.POINTS.planMin) return undefined;
    const points = await planPoints(day);
    const counted = await award({ key: `plan:${day}`, day: today, category: "discipline", points, reason: `${R.weekdayName(day)} planned the night before` });
    return counted ? { points, category: "discipline", label: R.pointsLabel(points, "discipline") } : undefined;
  } catch (error) {
    console.error("Game: could not count tomorrow's plan:", error);
    return undefined;
  }
}

/** The week planned (the card reached its end) by Monday 12:00: +80 Discipline. Never throws. */
export async function onWeekPlanned(now = new Date()): Promise<Xp | undefined> {
  try {
    const state = await gameState();
    if (!state) return undefined;
    const today = localDate(now);
    const monday = R.plannedWeek(today);
    if (now.getTime() > parseLocalDateTime(`${monday}T12:00`)!.getTime() || today < state.start) return undefined;
    const counted = await award({ key: `week:${monday}`, day: today, category: "discipline", points: R.POINTS.week, reason: `Week of ${R.shortDayName(monday)} planned` });
    return counted ? { points: R.POINTS.week, category: "discipline", label: R.pointsLabel(R.POINTS.week, "discipline") } : undefined;
  } catch (error) {
    console.error("Game: could not count the week's plan:", error);
    return undefined;
  }
}

// ── Sleep ───────────────────────────────────────────────────────────────

/** Which sleep button belongs on the board now: Going to bed from 21:00, I'm up from 04:00, until tapped. */
async function sleepButton(state: GameState, now: Date): Promise<"bed" | "up" | undefined> {
  const minute = minuteOfDay(now);
  if (minute >= 21 * 60 || minute < 4 * 60) {
    const night = hisDate(now);
    return night >= state.start && !(await exists(`bed:${night}`)) ? "bed" : undefined;
  }
  if (minute < 14 * 60) {
    const day = localDate(now);
    return day >= state.start && !(await exists(`up:${day}`)) ? "up" : undefined;
  }
  return undefined;
}

/** Going to bed / I'm up: the time, scored against his targets (23:30 and 07:00). Returns what Tony says. */
export async function tapSleep(kind: "bed" | "up", now = new Date()): Promise<string> {
  const state = await gameState();
  if (!state) return kind === "bed" ? "Good night, sir." : "Good morning, sir.";
  const minute = minuteOfDay(now);
  if (kind === "bed" && minute >= 5 * 60 && minute < 18 * 60) return "Bedtime is noted from 18:00, sir.";
  if (kind === "up" && (minute < 4 * 60 || minute >= 14 * 60)) return "Getting up is noted between 04:00 and 14:00, sir.";
  const day = kind === "bed" ? hisDate(now) : localDate(now);
  const target = kind === "bed" ? (state.bed ?? R.BED_TARGET) : (state.up ?? R.UP_TARGET);
  const late = R.lateBy(kind, minute, target);
  const points = R.sleepPoints(late);
  const clock = formatTime(now);
  const counted = await award({ key: `${kind}:${day}`, day, category: "health", points, reason: kind === "bed" ? `In bed ${clock}` : `Up at ${clock}` });
  if (!counted) return kind === "bed" ? "Already noted for tonight, sir." : "Already noted this morning, sir.";
  const score = points === 0 ? `${late} min late, no points` : points > 0 ? R.pointsLabel(points, "health") : `${R.pointsLabel(points, "health")}, ${late} min late`;
  return kind === "bed" ? `In bed ${clock} · ${score}. Good night, sir.` : `Up at ${clock} · ${score}. Good morning, sir.`;
}

/** No tap at all: last night's bedtime (judged at 04:00) or this morning's (judged at 14:00), −10 Sleep. */
async function sleepMiss(kind: "bed" | "up", state: GameState, now: Date): Promise<void> {
  const day = kind === "bed" ? R.addDays(localDate(now), -1) : localDate(now);
  if (day < state.start) return;
  const target = parseLocalDateTime(`${day}T${kind === "bed" ? (state.bed ?? R.BED_TARGET) : (state.up ?? R.UP_TARGET)}`)!;
  if (target.getTime() < new Date(state.started_at).getTime()) return;
  await award({ key: `${kind}:${day}`, day, category: "health", points: R.POINTS.sleepNoTap, reason: kind === "bed" ? "No bedtime tap" : "No wake-up tap" });
}

// ── Money ───────────────────────────────────────────────────────────────

export type ExpenseRow = { id: number; amount: number; category: R.ExpenseCategory; note: string | null; spent_on: string; created_at: string };

/** "Spent 45k on taxi": one expense, in so'm. The day's first earns +5 Finance. */
export async function logExpense(
  input: { amount: number; category: string; note?: string | null; day?: string | null },
  now = new Date(),
): Promise<{ ok: true; id: number; day: string; today: number; month: number; xp?: Xp } | { ok: false; error: string }> {
  const amount = R.parseAmount(input.amount);
  if (amount === undefined) return { ok: false, error: "amount must be a number of so'm" };
  const category = (R.EXPENSE_CATEGORIES as readonly string[]).includes(input.category) ? (input.category as R.ExpenseCategory) : "other";
  const today = localDate(now);
  const day = typeof input.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : today;
  if (day > today) return { ok: false, error: "that day has not come yet" };
  const { data, error } = await db()
    .from("expenses")
    .insert({ amount, category, note: input.note?.trim().slice(0, 200) || null, spent_on: day })
    .select("id")
    .single();
  if (error) return { ok: false, error: /expenses/i.test(error.message) ? "the spending log needs its database update (migration 0038) first" : error.message };
  let xp: Xp | undefined;
  const state = await gameState();
  if (state && day === today && day >= state.start) {
    if (await award({ key: `spend:${day}`, day, category: "finance", points: R.POINTS.spend, reason: "Spending logged" }).catch(() => false)) {
      xp = { points: R.POINTS.spend, category: "finance", label: R.pointsLabel(R.POINTS.spend, "finance") };
    }
  }
  const spent = await spending(now);
  return { ok: true, id: (data as { id: number }).id, day, today: spent.today, month: spent.month, ...(xp ? { xp } : {}) };
}

/** What he spent today, this week and this month, by category, with the latest few. */
export async function spending(now = new Date()): Promise<{ today: number; week: number; month: number; byCategory: Record<R.ExpenseCategory, number>; recent: ExpenseRow[] }> {
  const today = localDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const weekStart = R.mondayOf(today);
  const from = weekStart < monthStart ? weekStart : monthStart;
  const { data, error } = await db().from("expenses").select().gte("spent_on", from).lte("spent_on", today).order("created_at", { ascending: false });
  if (error) throw new Error(`spending: ${error.message}`);
  const rows = ((data ?? []) as ExpenseRow[]).map((row) => ({ ...row, amount: Number(row.amount), spent_on: String(row.spent_on).slice(0, 10) }));
  const byCategory = Object.fromEntries(R.EXPENSE_CATEGORIES.map((category) => [category, 0])) as Record<R.ExpenseCategory, number>;
  let month = 0;
  let week = 0;
  let day = 0;
  for (const row of rows) {
    if (row.spent_on >= monthStart) {
      month += row.amount;
      byCategory[row.category] = (byCategory[row.category] ?? 0) + row.amount;
    }
    if (row.spent_on >= weekStart) week += row.amount;
    if (row.spent_on === today) day += row.amount;
  }
  return { today: day, week, month, byCategory, recent: rows.slice(0, 5) };
}

// ── What comes in, and fixing lines (17 Dec, "I would like to track not just my expenses") ──────────

export type IncomeRow = { id: number; amount: number; source: string; note: string | null; received_on: string; created_at: string };

const NEEDS_MONEY_UPDATE = "income and the budget need their database update (migration 0040) first";
const soms = (value: number) => `${Math.round(value).toLocaleString("en-US")} so'm`;
const dayOf = (value: unknown, today: string) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today);

/** "+4.5m salary": money that came in, in so'm, by source (salary, groups, lessons, content, other). */
export async function logIncome(
  input: { amount: number | string; source: string; note?: string | null; day?: string | null },
  now = new Date(),
): Promise<{ ok: true; id: number; day: string; month: number } | { ok: false; error: string }> {
  const amount = R.parseAmount(input.amount);
  if (!amount) return { ok: false, error: "amount must be a number of so'm" };
  const source = (R.INCOME_SOURCES as readonly string[]).includes(input.source) ? input.source : "other";
  const today = localDate(now);
  const day = dayOf(input.day, today);
  if (day > today) return { ok: false, error: "that day has not come yet" };
  const { data, error } = await db()
    .from("income")
    .insert({ amount, source, note: input.note?.trim().slice(0, 200) || null, received_on: day })
    .select("id")
    .single();
  if (error) return { ok: false, error: /income/i.test(error.message) ? NEEDS_MONEY_UPDATE : error.message };
  return { ok: true, id: (data as { id: number }).id, day, month: await earnedBetween(`${today.slice(0, 7)}-01`, today) };
}

async function earnedBetween(from: string, to: string): Promise<number> {
  const { data, error } = await db().from("income").select("amount").gte("received_on", from).lte("received_on", to);
  if (error) throw new Error(`earnedBetween: ${error.message}`);
  return ((data ?? []) as { amount: number }[]).reduce((total, row) => total + Number(row.amount), 0);
}

type LinePatch = { amount?: unknown; category?: unknown; source?: unknown; note?: unknown; day?: unknown };

/** Fixes a line he logged, spent ("expenses") or earned ("income"): its amount, category or source, words or day. */
export async function updateLine(table: "expenses" | "income", id: number, patch: LinePatch, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Number.isFinite(id)) return { ok: false, error: "which line?" };
  const change: Record<string, unknown> = {};
  if (patch.amount !== undefined) {
    const amount = R.parseAmount(patch.amount as string | number);
    if (!amount) return { ok: false, error: "amount must be a number of so'm" };
    change.amount = amount;
  }
  if (table === "expenses" && typeof patch.category === "string") change.category = (R.EXPENSE_CATEGORIES as readonly string[]).includes(patch.category) ? patch.category : "other";
  if (table === "income" && typeof patch.source === "string") change.source = (R.INCOME_SOURCES as readonly string[]).includes(patch.source) ? patch.source : "other";
  if (patch.note !== undefined) change.note = typeof patch.note === "string" ? patch.note.trim().slice(0, 200) || null : null;
  if (typeof patch.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patch.day)) {
    if (patch.day > localDate(now)) return { ok: false, error: "that day has not come yet" };
    change[table === "expenses" ? "spent_on" : "received_on"] = patch.day;
  }
  if (Object.keys(change).length === 0) return { ok: true };
  const { error } = await db().from(table).update(change).eq("id", id);
  if (error) return { ok: false, error: table === "income" && /income/i.test(error.message) ? NEEDS_MONEY_UPDATE : error.message };
  return { ok: true };
}

/**
 * Takes a line back (Undo, Delete). The day's first expense earned +5 Finance; when none is left that day, those
 * points go too, so logging and undoing earns nothing.
 */
export async function deleteLine(table: "expenses" | "income", id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Number.isFinite(id)) return { ok: false, error: "which line?" };
  const dayColumn = table === "expenses" ? "spent_on" : "received_on";
  const found = await db().from(table).select(`id, ${dayColumn}`).eq("id", id).maybeSingle();
  if (found.error) return { ok: false, error: table === "income" && /income/i.test(found.error.message) ? NEEDS_MONEY_UPDATE : found.error.message };
  if (!found.data) return { ok: true };
  const { error } = await db().from(table).delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (table === "expenses") {
    const day = String((found.data as Record<string, unknown>)[dayColumn]).slice(0, 10);
    const left = await db().from("expenses").select("id", { count: "exact", head: true }).eq("spent_on", day);
    if (!left.error && (left.count ?? 0) === 0) await db().from("xp_events").delete().eq("key", `spend:${day}`);
  }
  return { ok: true };
}

/** The month's budget and each category's limit (the Money page's Budget sheet). */
export async function setBudget(input: { month?: unknown; limits?: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  const month = R.parseAmount(input.month as string | number);
  if (!month) return { ok: false, error: "the month's budget must be an amount of so'm" };
  const given = input.limits && typeof input.limits === "object" ? (input.limits as Record<string, unknown>) : {};
  const limits = Object.fromEntries(R.EXPENSE_CATEGORIES.map((id) => [id, R.parseAmount((given[id] ?? 0) as string | number) ?? 0]));
  return saveBudget({ month, limits });
}

/** Stores part of settings.budget (the budget, the repeats or the goal), keeping the rest as it is. */
async function saveBudget(change: NonNullable<Settings["budget"]>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await updateSettings({ budget: { ...((await getSettings()).budget ?? {}), ...change } });
  } catch (error) {
    return { ok: false, error: /budget/i.test(String(error)) ? NEEDS_MONEY_UPDATE : String(error) };
  }
  return { ok: true };
}

/**
 * Money that comes round each month (idea 7, 17 Dec): "Repeats monthly" on a line he logs. Its words, amount, category
 * or source and its day of the month; the same words again change the one there is.
 */
export async function addRepeat(input: { earned: boolean; amount: unknown; note: unknown; group: unknown; day: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  const amount = R.parseAmount(input.amount as string | number);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 60) : "";
  const day = Math.round(Number(input.day));
  if (!amount) return { ok: false, error: "amount must be a number of so'm" };
  if (!note) return { ok: false, error: "a line that repeats needs its words (Rent, Salary…)" };
  if (!(day >= 1 && day <= 31)) return { ok: false, error: "which day of the month?" };
  const groups: readonly string[] = input.earned ? R.INCOME_SOURCES : R.EXPENSE_CATEGORIES;
  const group = typeof input.group === "string" && groups.includes(input.group) ? input.group : "other";
  const repeats = (await getSettings()).budget?.repeats ?? [];
  const same = repeats.find((repeat) => repeat.earned === input.earned && repeat.note.toLowerCase() === note.toLowerCase());
  const fresh = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let id = same?.id ?? fresh();
  while (!same && repeats.some((repeat) => repeat.id === id)) id = fresh();
  const next: R.MoneyRepeat = { id, earned: input.earned, amount, note, group, day };
  return saveBudget({ repeats: [...repeats.filter((repeat) => repeat !== same), next] });
}

/** A repeat passed over for one month (YYYY-MM), or stopped for good. */
export async function changeRepeat(id: string, change: { skip?: string; stop?: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  const repeats = (await getSettings()).budget?.repeats ?? [];
  if (!repeats.some((repeat) => repeat.id === id)) return { ok: false, error: "That one no longer repeats" };
  if (change.stop) return saveBudget({ repeats: repeats.filter((repeat) => repeat.id !== id) });
  const month = typeof change.skip === "string" && /^\d{4}-\d{2}$/.test(change.skip) ? change.skip : undefined;
  if (!month) return { ok: false, error: "Which month?" };
  return saveBudget({ repeats: repeats.map((repeat) => (repeat.id === id ? { ...repeat, skips: [...new Set([...(repeat.skips ?? []), month])].slice(-6) } : repeat)) });
}

/** The savings goal (idea 8, 17 Dec): the share of what comes in to keep by the month's end (+50 Finance), or none. */
export async function setGoal(keep: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (keep === null || keep === 0) return saveBudget({ goal: null });
  const share = Number(keep);
  if (!(share > 0 && share < 1)) return { ok: false, error: "the goal is a share of what comes in, 10% to 50%" };
  return saveBudget({ goal: { keep: Math.round(share * 100) / 100 } });
}

/**
 * The savings goal at the month's end (its last day, 23:00): kept at least the share he set of what came in, +50
 * Finance. Nothing came in, or no goal: nothing. Never throws.
 */
async function settleGoal(day: string): Promise<void> {
  try {
    const keep = (await getSettings()).budget?.goal?.keep;
    if (!keep) return;
    const monthStart = `${day.slice(0, 7)}-01`;
    const [earned, spentRows] = await Promise.all([earnedBetween(monthStart, day), db().from("expenses").select("amount").gte("spent_on", monthStart).lte("spent_on", day)]);
    if (spentRows.error) throw new Error(spentRows.error.message);
    const spent = ((spentRows.data ?? []) as { amount: number }[]).reduce((total, row) => total + Number(row.amount), 0);
    const share = R.keptShare(earned, spent);
    if (share === undefined || share < keep) return;
    const month = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }).format(new Date(`${day}T12:00:00Z`));
    await award({ key: `goal:${day.slice(0, 7)}`, day, category: "finance", points: R.GOAL_POINTS, reason: `Kept ${Math.round(share * 100)}% of ${month}'s income (goal ${Math.round(keep * 100)}%)` });
  } catch (error) {
    console.error("Game: could not count the savings goal:", error);
  }
}

/** Logs a one-line money message from Telegram ("45k taxi", "+4.5m salary"; game-rules moneyLine), in plain code. */
export async function logMoneyLine(line: R.MoneyLine, now = new Date()): Promise<{ ok: true; table: "expenses" | "income"; id: number; points?: string } | { ok: false; error: string }> {
  const day = line.yesterday ? R.addDays(localDate(now), -1) : null;
  if (line.earned) {
    const logged = await logIncome({ amount: line.amount, source: line.source ?? "other", note: line.note || null, day }, now);
    return logged.ok ? { ok: true, table: "income", id: logged.id } : logged;
  }
  const logged = await logExpense({ amount: line.amount, category: line.category ?? "other", note: line.note || null, day }, now);
  return logged.ok ? { ok: true, table: "expenses", id: logged.id, ...(logged.xp ? { points: logged.xp.label } : {}) } : logged;
}

/**
 * Tony's line for a logged one in Telegram: "✓ Logged Taxi · 45,000 so'm", and under it its category and where the
 * month stands (left of the budget, or what came in). Undefined when the line is gone.
 */
export async function moneyLogged(table: "expenses" | "income", id: number, now = new Date(), points?: string): Promise<string | undefined> {
  const { data, error } = await db().from(table).select().eq("id", id).maybeSingle();
  if (error || !data) return undefined;
  const row = data as { amount: number; note: string | null; category?: string; source?: string; spent_on?: string; received_on?: string };
  const today = localDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const earned = table === "income";
  const group = earned ? (R.INCOME_NAMES[row.source as R.IncomeSource] ?? "Other") : (R.EXPENSE_NAMES[row.category as R.ExpenseCategory] ?? "Other");
  const day = String(row.spent_on ?? row.received_on).slice(0, 10);
  const when = day === today ? "" : day === R.addDays(today, -1) ? " · yesterday" : ` · ${day}`;
  let where: string;
  if (earned) where = `${Math.round(await earnedBetween(monthStart, today)).toLocaleString("en-US")} came in this month`;
  else {
    const [spent, settings] = await Promise.all([spending(now), getSettings()]);
    const budget = settings.budget?.month ?? 0;
    const number = (value: number) => Math.round(value).toLocaleString("en-US");
    where = !budget ? `${number(spent.month)} spent this month` : spent.month <= budget ? `${number(budget - spent.month)} left this month` : `${number(spent.month - budget)} over this month's budget`;
  }
  return `✓ <b>Logged</b> ${esc(row.note ?? group)} · ${earned ? "+" : ""}${soms(Number(row.amount))}${when}${points ? ` · ${esc(points)}` : ""}\n<i>${esc(group)} · ${where}</i>`;
}

async function spentBetween(from: string, to: string): Promise<number> {
  const { count, error } = await db().from("expenses").select("id", { count: "exact", head: true }).gte("spent_on", from).lte("spent_on", to);
  if (error) throw new Error(`spentBetween: ${error.message}`);
  return count ?? 0;
}

// ── The day's settlement (23:00) ────────────────────────────────────────

/**
 * 23:00: what was missed today (and in the last week since the game began) is counted, a clean day is rewarded,
 * tomorrow's plan is judged, two days without logged spending and three days with nothing done in Body, Mind or Work
 * cost points, and any finished task the taps missed is counted.
 */
export async function settleDay(state: GameState, now = new Date()): Promise<void> {
  const day = localDate(now);
  if (day < state.start) return;
  const startedAt = new Date(state.started_at);

  // Missed: still open past its time.
  const since = new Date(Math.max(startedAt.getTime(), addMinutes(now, -7 * 24 * 60).getTime()));
  const open = await db().from("tasks").select().in("status", ["todo", "in_progress"]).gte("due_at", since.toISOString()).lt("due_at", now.toISOString());
  if (open.error) throw new Error(`settleDay: ${open.error.message}`);
  for (const task of (open.data ?? []) as Task[]) {
    if (isPrayer(task) || !task.due_at) continue;
    const dueDay = localDate(new Date(task.due_at));
    const category = await categoryFor(task);
    const first = await award({ key: `miss:${task.id}:${dueDay}`, day: dueDay, category, points: R.missedPoints(task), reason: `Missed: ${task.title}`, taskId: task.id });
    if (first) await award({ key: `late:${task.id}:${dueDay}`, day: dueDay, category: "discipline", points: R.POINTS.missDiscipline, reason: `Missed: ${task.title}`, taskId: task.id });
  }

  // Finished today but not counted by a tap (a change made some other way).
  const { start, end } = dayBounds(now);
  const finished = await db().from("tasks").select().eq("status", "done").gte("completed_at", start.toISOString()).lt("completed_at", end.toISOString());
  if (finished.error) throw new Error(`settleDay: ${finished.error.message}`);
  for (const task of (finished.data ?? []) as Task[]) {
    if (isPrayer(task) || new Date(task.created_at).getTime() > now.getTime()) continue;
    if ((await countLike("done:%", { taskId: task.id })) === 0) await doneAward(task, new Date(task.completed_at ?? now.toISOString()));
  }

  // A clean day: everything due today done, at least three of them.
  const done = await countLike(`done:%:${day}`);
  const misses = await countLike(`miss:%:${day}`);
  const skips = await countLike(`skip:%:${day}`);
  if (done >= R.POINTS.cleanMin && misses === 0 && skips === 0) await award({ key: `clean:${day}`, day, category: "discipline", points: R.POINTS.clean, reason: "Clean day: every task done" });

  // Tomorrow planned by now (its Big 3 chosen), when the game was already on at 20:00.
  const tomorrow = R.addDays(day, 1);
  if (startedAt.getTime() <= parseLocalDateTime(`${day}T20:00`)!.getTime()) {
    const planned = (await big3Count(tomorrow)) >= R.POINTS.planMin;
    await award(
      planned
        ? { key: `plan:${tomorrow}`, day, category: "discipline", points: await planPoints(tomorrow), reason: `${R.weekdayName(tomorrow)} planned the night before` }
        : { key: `plan:${tomorrow}`, day, category: "discipline", points: R.POINTS.noPlan, reason: `${R.weekdayName(tomorrow)} not planned the night before` },
    );
  }

  // Two days in a row with no spending logged.
  const yesterday = R.addDays(day, -1);
  if (yesterday >= state.start && (await spentBetween(yesterday, day)) === 0) await award({ key: `nospend:${day}`, day, category: "finance", points: R.POINTS.noSpend, reason: "No spending logged for 2 days" });

  // Three days with nothing done in Health, Mind or Work. Health's sleep taps are not something done: only its tasks count.
  const first = R.addDays(day, 1 - R.POINTS.idleDays);
  if (first >= state.start) {
    for (const category of R.IDLE_CATEGORIES) {
      const { data, error } = await db().from("xp_events").select("key").eq("category", category).gt("points", 0).gte("day", first).lte("day", day);
      if (error) throw new Error(`settleDay: ${error.message}`);
      const done = ((data ?? []) as { key: string }[]).filter((row) => !/^(bed|up):/.test(row.key)).length;
      if (done === 0) await award({ key: `idle:${category}:${day}`, day, category, points: R.POINTS.idle, reason: `${R.CATEGORY_NAMES[category]}: nothing done for ${R.POINTS.idleDays} days` });
    }
  }

  // The savings goal (idea 8): on the month's last day, what he kept of what came in.
  if (R.addDays(day, 1).endsWith("-01")) await settleGoal(day);

  // The inbox (his rule, 17 Dec): what sits there undone more than three days costs Discipline every night.
  const inbox = await db().from("tasks").select("id, status, created_at").eq("status", "inbox");
  if (inbox.error) throw new Error(`settleDay: ${inbox.error.message}`);
  const stale = R.staleInbox((inbox.data ?? []) as { id: number; status: string; created_at: string }[], state.started_at, now);
  if (stale.length > 0) {
    const reason = `${stale.length} inbox ${stale.length === 1 ? "item" : "items"} left undone over ${R.POINTS.inboxDays} days`;
    await award({ key: `inbox:${day}`, day, category: "discipline", points: R.inboxPoints(stale.length), reason });
  }
}

/** Monday 12:00: no weekly plan for this week yet, −150 Discipline. */
async function settleWeek(state: GameState, now: Date): Promise<void> {
  const monday = localDate(now);
  // The game must have been on since the day before, so there was time to plan.
  if (new Date(state.started_at).getTime() > parseLocalDateTime(`${R.addDays(monday, -1)}T12:00`)!.getTime()) return;
  if (!(await exists(`week:${monday}`))) await award({ key: `week:${monday}`, day: monday, category: "discipline", points: R.POINTS.noWeek, reason: "Week not planned by Monday 12:00" });
}

// ── What he sees ────────────────────────────────────────────────────────

/**
 * The night report: the day's total and level, each category that moved, every loss with its reason, the gains
 * folded away, and [Going to bed] until he has tapped it. A rich message, with Telegram HTML as the fallback.
 */
export async function nightReportView(state: GameState, now = new Date(), day = localDate(now)): Promise<{ rich: RichMessage; html: string; keyboard?: InlineKeyboard }> {
  const [events, all, before] = await Promise.all([eventsOf(day), totals(), totals(undefined, R.addDays(day, -1))]);
  const report = R.nightReport({ day, events, xp: R.totalOf(all), reached: state.level, levelsBefore: R.categoryLevels(before), levelsNow: R.categoryLevels(all) });
  const bedDone = await exists(`bed:${hisDate(now)}`);
  const html = [
    `<b>${esc(report.title)}</b>`,
    i(report.lines[0]),
    "",
    ...report.lines.slice(1).map(esc),
    ...(report.losses.length ? ["", "<b>Lost</b>", ...report.losses.map(esc)] : []),
    ...(bedDone ? [] : ["", `Bed by ${esc(state.bed ?? R.BED_TARGET)}, sir.`]),
  ].join("\n");
  const moved = R.CATEGORIES.map((category) => [category, events.filter((event) => event.category === category).reduce((sum, event) => sum + event.points, 0)] as const).filter(([, points]) => points !== 0);
  const parts = R.levelParts(R.totalOf(all), state.level, 0);
  const rich: RichMessage = {
    blocks: [
      { type: "heading", size: 2, text: report.title },
      { type: "paragraph", text: [{ type: "bold", text: parts.label }, "  ", parts.bar, "  ", { type: "italic", text: parts.text.replace(/ · today .*$/, "") }] as RichText },
      ...(moved.length
        ? [{ type: "table", cells: moved.map(([category, points]) => [cell(R.CATEGORY_NAMES[category]), cell({ type: points < 0 ? "italic" : "bold", text: R.signed(points) }, "right")]), is_compact: true } as RichBlock]
        : [{ type: "paragraph", text: "Nothing gained or lost yet." } as RichBlock]),
      ...(report.lines.length > 2 ? [{ type: "paragraph", text: report.lines[2] } as RichBlock] : []),
      ...(report.losses.length ? [{ type: "details", summary: `Lost · ${report.losses.length}`, blocks: [listOf(report.losses)], is_open: true } as RichBlock] : []),
      ...(report.gains.length ? [{ type: "details", summary: `Gained · ${report.gains.length}`, blocks: [listOf(report.gains)] } as RichBlock] : []),
      ...(bedDone ? [] : [{ type: "paragraph", text: `Bed by ${state.bed ?? R.BED_TARGET}, sir.` } as RichBlock, { type: "buttons", buttons: [{ text: "Going to bed", callback_data: "gm:bed" }] } as RichBlock]),
    ],
    skip_entity_detection: true,
  };
  return { rich, html, keyboard: bedDone ? undefined : new InlineKeyboard().text("Going to bed", "gm:bed") };
}

/** A rich message, or its HTML copy when Telegram refuses the rich form. */
async function sendRichOr(bot: Bot, chatId: number, view: { rich?: RichMessage; html: string; keyboard?: InlineKeyboard }): Promise<number> {
  if (view.rich) {
    try {
      return (await bot.api.sendRichMessage(chatId, view.rich, { disable_notification: true })).message_id;
    } catch (error) {
      console.error("Game: a rich message was refused; sending HTML:", error);
    }
  }
  return sendHtml(bot, chatId, view.html, { keyboard: view.keyboard, silent: true });
}

/** After Going to bed on the night report: the report again, without the button. Never throws. */
export async function redrawNightReport(bot: Bot, chatId: number, messageId: number, now = new Date()): Promise<void> {
  try {
    const state = await gameState();
    if (!state) return;
    const view = await nightReportView(state, now, hisDate(now));
    await bot.api.editMessageText(chatId, messageId, view.rich).catch(() => bot.api.editMessageText(chatId, messageId, view.html, { parse_mode: "HTML" }));
  } catch (error) {
    console.error("Game: the night report was not redrawn:", error);
  }
}

async function sendNightReport(bot: Bot, chatId: number, state: GameState, now: Date): Promise<void> {
  const view = await nightReportView(state, now);
  await retire({ kinds: ["game:report"] }, now);
  const id = await sendRichOr(bot, chatId, view);
  // Kept until noon tomorrow, so the morning can look back at it.
  await track(id, "game:report", { deleteAfter: parseLocalDateTime(`${R.addDays(localDate(now), 1)}T12:00`) });
}

/** /level: the level, the rings, each category with the week's change, and the latest lines of the log. */
export async function statusHtml(now = new Date()): Promise<string> {
  const state = (await gameState()) ?? (await startGame(now).catch(() => undefined));
  if (!state) return "The game starts as soon as its database update (migration 0038) is in, sir.";
  const day = localDate(now);
  const [all, week, today, recent] = await Promise.all([
    totals(),
    totals(R.mondayOf(day), day),
    totals(day, day),
    db().from("xp_events").select("key, day, category, points, reason, task_id, created_at").neq("points", 0).order("created_at", { ascending: false }).limit(8),
  ]);
  const season = await seasonOf(state, now).catch(() => undefined);
  const view = R.statusView({ xp: R.totalOf(all), reached: state.level, totals: all, week, today: R.totalOf(today), recent: (recent.data ?? []) as GameEvent[], start: state.start, day, season });
  return [
    `<b>${esc(view.title)}</b>`,
    ...view.lines.map((line, n) => (n === 0 ? i(line) : esc(line))),
    "",
    ...view.categories.map(esc),
    ...(view.log.length ? ["", "<b>Latest</b>", ...view.log.map(esc)] : []),
  ].join("\n");
}

/**
 * /level: the core as it stands, the level with its bar, the season and the rings, every category with its own bar
 * and the week's change, and the latest gains and losses. A rich message; HTML (statusHtml) when that fails.
 */
export async function levelView(now = new Date()): Promise<{ rich?: RichMessage; html: string }> {
  const html = await statusHtml(now);
  const state = await gameState();
  if (!state) return { html };
  const day = localDate(now);
  const [all, week, today, recent, settings] = await Promise.all([
    totals(),
    totals(R.mondayOf(day), day),
    totals(day, day),
    db().from("xp_events").select("key, day, category, points, reason, task_id, created_at").neq("points", 0).order("created_at", { ascending: false }).limit(6),
    getSettings(),
  ]);
  const xp = R.totalOf(all);
  const level = R.overallLevel(xp, state.level);
  const parts = R.levelParts(xp, state.level, R.totalOf(today));
  const rings = R.ringsAt(level);
  const next = R.RINGS.find((ring) => level < ring);
  const where = await seasonOf(state, now).catch(() => ({ season: 1, day: Math.max(1, R.daysBetween(state.start, day) + 1) }));
  const season = `Season ${where.season} · day ${where.day} of 84`;
  const ringLine = rings === 0 ? `the first ring at Level ${R.RINGS[0]}` : next ? `${rings} of 3 rings, the next at Level ${next}` : "all three rings";
  const rows = R.CATEGORIES.map((category) => {
    const catLevel = R.levelFor(all[category], R.CATEGORY_SCALE);
    const { into, of } = R.progressIn(all[category], catLevel, R.CATEGORY_SCALE);
    return [cell({ type: "bold", text: R.CATEGORY_NAMES[category] }), cell(R.meter(into, of, 6)), cell(`Lv ${catLevel}`, "right"), cell(week[category] ? { type: "italic", text: R.signed(week[category]) } : undefined, "right")];
  });
  const log = ((recent.data ?? []) as GameEvent[]).map((event) => `${R.pointsLabel(event.points, R.asCategory(event.category) ?? event.category)} · ${event.reason}`);
  const picture = settings.app_url?.startsWith("https://") ? new URL(`/core/stage-${R.coreStage(level)}.png`, settings.app_url).href : undefined;
  const rich: RichMessage = {
    blocks: [
      ...(picture ? [{ type: "photo", photo: { type: "photo", media: picture } } as RichBlock] : []),
      { type: "heading", size: 2, text: parts.label },
      { type: "paragraph", text: [parts.bar, "  ", { type: "italic", text: parts.text }] as RichText },
      { type: "paragraph", text: `${season} · ${ringLine}` },
      { type: "table", cells: rows, is_compact: true } as RichBlock,
      ...(log.length ? [{ type: "details", summary: "Latest", blocks: [listOf(log)], is_open: true } as RichBlock] : []),
    ],
    skip_entity_detection: true,
  };
  return { rich, html };
}

/** Sends /level: rich with the core's picture, then rich without it, then HTML. */
export async function sendLevel(bot: Bot, chatId: number, now = new Date()): Promise<number> {
  const view = await levelView(now);
  if (view.rich) {
    try {
      return (await bot.api.sendRichMessage(chatId, view.rich, { disable_notification: true })).message_id;
    } catch (error) {
      console.error("Game: /level with the picture was refused:", error);
      const withoutPicture = { ...view.rich, blocks: (view.rich.blocks ?? []).filter((block) => block.type !== "photo") };
      try {
        return (await bot.api.sendRichMessage(chatId, withoutPicture, { disable_notification: true })).message_id;
      } catch (again) {
        console.error("Game: /level was refused as a rich message:", again);
      }
    }
  }
  return sendHtml(bot, chatId, view.html, { silent: true });
}

/** For the pinned Today list: one line with the level and today's points, the morning's look back, and the sleep button. */
export async function boardGame(now = new Date()): Promise<{ line: string; label: string; bar: string; text: string; morning?: string; button?: "bed" | "up" } | undefined> {
  try {
    const state = await gameState();
    if (!state) return undefined;
    const day = localDate(now);
    const yesterday = R.addDays(day, -1);
    const [all, today, before, button] = await Promise.all([
      totals(),
      totals(day, day),
      yesterday >= state.start ? totals(yesterday, yesterday) : Promise.resolve(undefined),
      sleepButton(state, now),
    ]);
    const parts = R.levelParts(R.totalOf(all), state.level, R.totalOf(today));
    const morning = before ? `Yesterday ${R.signed(R.totalOf(before))} XP.` : undefined;
    return { ...parts, line: `${parts.label}  ${parts.bar}  ${parts.text}`, morning, button };
  } catch (error) {
    console.error("Game: no line for the board:", error);
    return undefined;
  }
}

/** For the app (Tony 2.0): the level card, the week strip, the categories and the latest lines. Null before the game. */
export async function gameForApp(now = new Date()): Promise<AppGame | null> {
  const state = await gameState();
  if (!state) return null;
  const day = localDate(now);
  const monday = R.mondayOf(day);
  const yesterday = R.addDays(day, -1);
  const tomorrow = R.addDays(day, 1);
  const [all, week, recent, days, season, ticked, nights, chosen, settings] = await Promise.all([
    totals(),
    totals(monday, day),
    db().from("xp_events").select("category, points, reason, created_at").neq("points", 0).order("created_at", { ascending: false }).limit(20),
    db().from("xp_events").select("day, points").gte("day", yesterday < monday ? yesterday : monday).lte("day", R.addDays(monday, 6)),
    seasonOf(state, now).catch(() => ({ season: 1, day: 1 })),
    db().from("xp_events").select("task_id, points, key").eq("day", day).not("task_id", "is", null),
    // Nights in a row, tonight's planning counted once it is in.
    Promise.all([plannedNights(tomorrow), plannedNights(R.addDays(tomorrow, 1))]).then(([before, after]) => Math.max(before, after)).catch(() => 0),
    big3Count(tomorrow).catch(() => 0),
    getSettings().catch(() => null),
  ]);
  const earned = new Map<number, number>();
  for (const row of (ticked.data ?? []) as { task_id: number; points: number; key: string }[]) {
    if (!/^(done|main|prayer):/.test(row.key)) continue;
    earned.set(Number(row.task_id), (earned.get(Number(row.task_id)) ?? 0) + Number(row.points));
  }
  const byDay = new Map<string, number>();
  for (const row of (days.data ?? []) as { day: string; points: number }[]) {
    const key = String(row.day).slice(0, 10);
    byDay.set(key, (byDay.get(key) ?? 0) + Number(row.points));
  }
  const xp = R.totalOf(all);
  const level = R.overallLevel(xp, state.level);
  const { into, of, below } = R.progressIn(xp, level);
  return {
    // The nightly "Plan tomorrow" (17 Dec): at the evening brief's time, its streak, and whether it is done.
    planAt: settings?.brief_evening?.slice(0, 5) || "21:00",
    planStreak: nights,
    tomorrowPlanned: chosen >= R.POINTS.planMin,
    level,
    xp,
    into,
    of,
    below,
    today: byDay.get(day) ?? 0,
    yesterday: yesterday >= state.start ? (byDay.get(yesterday) ?? 0) : null,
    rings: R.ringsAt(level),
    nextRing: R.RINGS.find((ring) => level < ring) ?? null,
    stage: R.coreStage(level),
    seasonDay: season.day,
    season: season.season,
    categories: R.CATEGORIES.map((category) => {
      const catLevel = R.levelFor(all[category], R.CATEGORY_SCALE);
      const progress = R.progressIn(all[category], catLevel, R.CATEGORY_SCALE);
      return { id: category, name: R.CATEGORY_NAMES[category], level: catLevel, into: progress.into, of: progress.of, week: week[category] };
    }),
    week: Array.from({ length: 7 }, (_, n) => R.addDays(monday, n)).map((date) => ({ day: date, points: byDay.get(date) ?? 0 })),
    recent: ((recent.data ?? []) as { category: string; points: number; reason: string; created_at: string }[]).map((row) => ({ points: Number(row.points), category: R.asCategory(row.category) ?? row.category, reason: row.reason, at: row.created_at })),
    earned: [...earned].map(([taskId, points]) => ({ taskId, points })),
    start: state.start,
    startedAt: state.started_at,
  };
}

/**
 * For Growth (phase 3): one week of the game, Monday first. What each category won and lost (the balance chart),
 * every gain and loss of the week (the log), and the season's twelve weeks with their points. Null before the game.
 */
export async function growthFor(monday: string, now = new Date()): Promise<AppGrowth | null> {
  const state = await gameState();
  if (!state) return null;
  const sunday = R.addDays(monday, 6);
  const [week, where] = await Promise.all([
    db().from("xp_events").select("category, points, reason, created_at").gte("day", monday).lte("day", sunday).neq("points", 0).order("created_at", { ascending: false }).limit(500),
    seasonOf(state, now).catch(() => null),
  ]);
  if (week.error) throw new Error(`growthFor: ${week.error.message}`);
  const rows = ((week.data ?? []) as { category: string; points: number; reason: string; created_at: string }[]).map((row) => ({ ...row, category: R.asCategory(row.category) ?? row.category }));
  const won = new Map<string, number>();
  const lost = new Map<string, number>();
  for (const row of rows) {
    const points = Number(row.points);
    if (points > 0) won.set(row.category, (won.get(row.category) ?? 0) + points);
    else lost.set(row.category, (lost.get(row.category) ?? 0) - points);
  }
  // The season's weeks: each one's total, up to this one (the ones ahead have none yet).
  const today = localDate(now);
  const weeks = where ? Array.from({ length: 12 }, (_, n) => R.addDays(where.start, n * 7)) : [];
  const points = await Promise.all(weeks.map((from) => (from > today ? Promise.resolve(null) : totals(from, R.addDays(from, 6)).then(R.totalOf))));
  return {
    monday,
    won: [...won.values()].reduce((sum, value) => sum + value, 0),
    lost: [...lost.values()].reduce((sum, value) => sum + value, 0),
    categories: R.CATEGORIES.map((category) => ({ id: category, won: won.get(category) ?? 0, lost: lost.get(category) ?? 0 })),
    events: rows.map((row) => ({ points: Number(row.points), category: row.category, reason: row.reason, at: row.created_at })),
    season: where ? { number: where.season, day: where.day, start: where.start, weeks: weeks.map((from, n) => ({ monday: from, points: points[n] ?? 0 })) } : null,
  };
}

/** For the app: this month's spending, by category, with the latest. Null before migration 0038. */
export async function moneyForApp(now = new Date()): Promise<AppMoney | null> {
  try {
    const today = localDate(now);
    const monthStart = `${today.slice(0, 7)}-01`;
    const weekStart = R.mondayOf(today);
    const lastEnd = R.addDays(monthStart, -1);
    const lastStart = `${lastEnd.slice(0, 7)}-01`;
    const recently = R.addDays(today, -60);
    const from = [lastStart, weekStart, recently].sort()[0];
    const [spentRows, cameRows, settings] = await Promise.all([
      db().from("expenses").select().gte("spent_on", from).lte("spent_on", today).order("created_at", { ascending: false }),
      // Before migration 0040 there is no income table: the page shows spending alone.
      db().from("income").select().gte("received_on", from).lte("received_on", today).order("created_at", { ascending: false }),
      getSettings(),
    ]);
    if (spentRows.error) throw new Error(spentRows.error.message);
    const out = ((spentRows.data ?? []) as ExpenseRow[]).map((row) => ({ ...row, amount: Number(row.amount), day: String(row.spent_on).slice(0, 10) }));
    const into = cameRows.error ? null : ((cameRows.data ?? []) as IncomeRow[]).map((row) => ({ ...row, amount: Number(row.amount), day: String(row.received_on).slice(0, 10) }));
    const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);
    const between = <T extends { day: string }>(rows: T[], first: string, last = today) => rows.filter((row) => row.day >= first && row.day <= last);
    const month = between(out, monthStart);
    const week = between(out, weekStart);
    const last = between(out, lastStart, lastEnd);
    const dayOfMonth = Number(today.slice(8, 10));
    const daily = new Map<string, number>();
    for (const row of month) daily.set(row.day, (daily.get(row.day) ?? 0) + row.amount);
    let run = 0;
    const lastCumulative = last.length ? Array.from({ length: Number(lastEnd.slice(8, 10)) }, (_, n) => (run += sum(last.filter((row) => Number(row.day.slice(8, 10)) === n + 1)))) : undefined;
    const byCategory = (rows: typeof out) => R.EXPENSE_CATEGORIES.map((id) => ({ id, name: R.EXPENSE_NAMES[id], amount: sum(rows.filter((row) => row.category === id)) }));
    const source = (row: IncomeRow) => ((R.INCOME_SOURCES as readonly string[]).includes(row.source) ? row.source : "other");
    const bySource = (rows: NonNullable<typeof into>) => R.INCOME_SOURCES.map((id) => ({ id, amount: sum(rows.filter((row) => source(row) === id)) }));
    return {
      today: sum(out.filter((row) => row.day === today)),
      week: sum(week),
      month: sum(month),
      byCategory: byCategory(month),
      weekByCategory: byCategory(week).map(({ id, amount }) => ({ id, amount })),
      recent: month.slice(0, 200).map((row) => ({ id: row.id, amount: row.amount, category: row.category, note: row.note, day: row.day, at: row.created_at })),
      budget: settings.budget?.month ? { month: settings.budget.month, limits: settings.budget.limits ?? {} } : null,
      // Money that comes round (idea 7): what is still to come this month and in the week ahead.
      expected: R.expectedMoney(settings.budget?.repeats ?? [], [...month.map((row) => ({ earned: false, note: row.note, day: row.day })), ...(into ? between(into, monthStart).map((row) => ({ earned: true, note: row.note, day: row.day })) : [])], today),
      ...(settings.budget?.goal?.keep ? { goal: { keep: settings.budget.goal.keep, points: R.GOAL_POINTS } } : {}),
      days: [...daily].map(([day, amount]) => ({ day, amount })).sort((a, b) => a.day.localeCompare(b.day)),
      lastMonthToDate: last.length ? sum(last.filter((row) => Number(row.day.slice(8, 10)) <= dayOfMonth)) : null,
      ...(lastCumulative ? { lastMonthCumulative: lastCumulative } : {}),
      frequent: repeats(between(out, recently), (row) => row.category).slice(0, 5).map(({ note, amount, group }) => ({ note, amount, category: group })),
      ...(into
        ? {
            income: {
              month: sum(between(into, monthStart)),
              week: sum(between(into, weekStart)),
              bySource: bySource(between(into, monthStart)),
              weekBySource: bySource(between(into, weekStart)),
              recent: between(into, monthStart).slice(0, 200).map((row) => ({ id: row.id, amount: row.amount, source: source(row), note: row.note, day: row.day, at: row.created_at })),
              frequent: repeats(between(into, recently), source).slice(0, 4).map(({ note, amount, group }) => ({ note, amount, source: group })),
              lastMonth: sum(between(into, lastStart, lastEnd)) > 0 ? { earned: sum(between(into, lastStart, lastEnd)), spent: sum(last) } : null,
            },
          }
        : {}),
    };
  } catch (error) {
    console.error("moneyForApp:", error);
    return null;
  }
}

/**
 * What he logs again and again (the same words at least twice in the last 60 days): its words as he last wrote them,
 * its usual amount (the most frequent; on a tie, the latest) and its latest category or source, the most used first.
 */
function repeats<T extends { note: string | null; amount: number; created_at: string }>(rows: T[], groupOf: (row: T) => string): { note: string; amount: number; group: string }[] {
  const seen = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.note?.trim().toLowerCase();
    if (key) seen.set(key, [...(seen.get(key) ?? []), row]);
  }
  return [...seen.values()]
    .filter((list) => list.length >= 2)
    .map((list) => {
      const latest = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const counts = new Map<number, number>();
      for (const row of list) counts.set(row.amount, (counts.get(row.amount) ?? 0) + 1);
      const most = Math.max(...counts.values());
      const amount = counts.get(latest.amount) === most ? latest.amount : [...counts].find(([, count]) => count === most)![0];
      return { note: latest.note!.trim(), amount, group: groupOf(latest), count: list.length, at: latest.created_at };
    })
    .sort((a, b) => b.count - a.count || b.at.localeCompare(a.at));
}

/** For Tony's prompt: where the game stands, in two short lines. */
export async function gameForPrompt(now = new Date()): Promise<string | undefined> {
  const state = await gameState();
  if (!state) return undefined;
  const day = localDate(now);
  const [all, today] = await Promise.all([totals(), totals(day, day)]);
  const levels = R.categoryLevels(all);
  return [
    `The game (Tony 2.0): ${R.levelLine(R.totalOf(all), state.level)}; today ${R.signed(R.totalOf(today))} XP. Categories (levels 1-100): ${R.CATEGORIES.map((category) => `${R.CATEGORY_NAMES[category]} ${levels[category]}`).join(", ")}.`,
    `Points come from his tasks (by length and priority), the Big 3 chosen for tomorrow by 23:00, prayers marked on time, Going to bed and I'm up taps (23:30 and 07:00), and spending logged; missed tasks, unanswered reminders and skipped routines cost points, and so does every inbox item left undone over ${R.POINTS.inboxDays} days (${R.POINTS.inboxStale} each at 23:00, at most ${R.POINTS.inboxWorst} a night: do it, give it a day or delete it). /level shows it all.`,
  ].join("\n");
}

// ── Level changes ───────────────────────────────────────────────────────

/** A higher overall level (a ring at 10, 30 and 60, with a picture of the core) and any category that fell. */
async function announceLevels(bot: Bot, chatId: number, state: GameState, now: Date): Promise<void> {
  const all = await totals();
  const level = R.overallLevel(R.totalOf(all), state.level);
  const levels = R.categoryLevels(all);
  const told = state.levels ?? {};
  const lines: string[] = [];
  let ring: number | undefined;
  if (level > state.level) {
    const rings = R.ringsAt(level);
    if (rings > R.ringsAt(state.level)) {
      ring = R.RINGS[rings - 1];
      lines.push(`<b>Level ${level}</b>, sir. Your core has earned its ${R.RING_NAMES[rings - 1]} ring.`);
    } else lines.push(`<b>Level ${level}</b>, sir. Up from ${state.level}.`);
  }
  for (const category of R.CATEGORIES) {
    const before = told[category];
    if (before !== undefined && levels[category] < before) lines.push(`${R.CATEGORY_NAMES[category]} fell to Level ${levels[category]}.`);
  }
  const changed = level !== state.level || R.CATEGORIES.some((category) => told[category] !== levels[category]);
  if (!changed) return;
  // Saved first: a message that fails to go is not worth repeating every minute.
  await saveState({ ...state, level, levels });
  if (!lines.length) return;
  const html = lines.join("\n");
  const appUrl = (await getSettings()).app_url;
  let id: number | undefined;
  if (ring && appUrl?.startsWith("https://")) {
    id = await bot.api
      .sendPhoto(chatId, new URL(`/core/stage-${ring}.png`, appUrl).href, { caption: html, parse_mode: "HTML", disable_notification: true })
      .then((sent) => sent.message_id)
      .catch((error) => (console.error("Game: the core's picture did not go:", error), undefined));
  }
  if (id === undefined) id = await sendHtml(bot, chatId, html, { silent: true });
  await track(id, "game:level", { deleteAfter: addMinutes(now, 24 * 60) });
}

// ── The minute tick ─────────────────────────────────────────────────────

/** Once a day from a local time (noted in events first, so a slow run never starts twice). */
async function onceToday(job: string, clock: string, now: Date): Promise<boolean> {
  if (minuteOfDay(now) < parseClock(clock)) return false;
  const { start } = dayBounds(now);
  const { count, error } = await db().from("events").select("id", { count: "exact", head: true }).eq("kind", `job:${job}`).gte("created_at", start.toISOString());
  if (error || (count ?? 0) > 0) return false;
  await logEvent(`job:${job}`, { day: localDate(now) });
  return true;
}

const isMonday = (now: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", weekday: "short" }).format(now) === "Mon";

/**
 * From the minute tick: starts the game once the database is ready, judges missed prayers (every 5 minutes) and
 * unanswered reminders (every 10), settles the day at 23:00 and sends the night report, counts a night or a morning
 * with no sleep tap (04:00, 14:00), checks the week's plan on Monday at 12:00, and announces level changes.
 */
export async function runGame(bot: Bot, chatId: number, now = new Date()): Promise<void> {
  let state: GameState | undefined;
  try {
    state = await startGame(now);
  } catch (error) {
    console.error("Game: could not start:", error);
    return;
  }
  if (!state) return;
  const live = state;
  const job = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      console.error(`Game ${name} failed:`, error);
      await logEvent("job_failed", { job: `game-${name}`, error: String(error instanceof Error ? error.message : error).slice(0, 300) });
    }
  };
  if (now.getMinutes() % 5 === 1) await job("prayers", () => settlePrayers(live, now));
  if (now.getMinutes() % 10 === 4) await job("unanswered", () => settleUnanswered(live, now));
  if (await onceToday("game-bed", "04:00", now)) await job("bed", () => sleepMiss("bed", live, now));
  if (await onceToday("game-up", "14:00", now)) await job("up", () => sleepMiss("up", live, now));
  if (isMonday(now) && (await onceToday("game-week", "12:00", now))) await job("week", () => settleWeek(live, now));
  if (await onceToday("game-night", "23:00", now)) {
    await job("night", async () => {
      await settleDay(live, now);
      await sendNightReport(bot, chatId, live, now);
    });
  }
  await job("levels", async () => announceLevels(bot, chatId, (await gameState()) ?? live, now));
}
