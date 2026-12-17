import "server-only";
import type { AppBig3Option, AppChatCard } from "./app-types";
import { clearBig3, setBig3 } from "./big3";
import { runTool } from "./brain/tools";
import * as P from "./chat-plan-rules";
import { currentCycle } from "./cycle";
import { requireDb } from "./db";
import { growthFor, plannedNights } from "./game";
import { CATEGORIES, CATEGORY_NAMES, POINTS, plannedWeek, signed, streakFactor } from "./game-rules";
import { cardsReady, lastMessageId, lastTonyMessage, logMessage, messageWithCard, saveCard } from "./messages";
import { choicesFor } from "./routine";
import { placeTask } from "./slots";
import { OPEN_STATUSES, type Task } from "./tasks";
import { localDate, parseLocalDateTime } from "./time";
import { addWeekGoal, removeWeekGoal } from "./week-goals";
import { appFlow, appPlanAction, loadFlow, planForApp, timesFor } from "./week-plan";
import { taskMinutes } from "./week-plan-rules";
import { planningWeek, shiftDay } from "./week-rules";

/*
 * Planning in the app's chat with Tony (phase 5, 17 Dec): "I want him to be able to plan well ... so that I only plan
 * inside my app", on his phone too. Plan tomorrow: today's wrap-up, then tomorrow's Big 3 with a time each. Plan my
 * week: the look back, the week's priorities, last week's unfinished, the week, Finish. Each card is one of Tony's
 * messages; a tap on it runs Tony's own code (never the model), keeps his choices on the card, and the next card
 * follows. The words go into the conversation Telegram shares, so Tony knows what was planned.
 */

type Card = AppChatCard;
type Of<K extends Card["kind"]> = Extract<Card, { kind: K }>;
export type Step = { ok: true; reply?: string } | { ok: false; error: string };

const NEEDS_UPDATE = "Planning in the chat needs its database update first (migration 0041), sir.";
const ok: Step = { ok: true };
const fail = (error: string): Step => ({ ok: false, error });

const db = () => requireDb();
const tomorrowOf = (now: Date) => shiftDay(localDate(now), 1);
const span = (monday: string) => {
  const sunday = shiftDay(monday, 6);
  const day = (date: string, month: boolean) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", ...(month ? { month: "long" } : {}) }).format(new Date(`${date}T12:00:00Z`));
  return monday.slice(5, 7) === sunday.slice(5, 7) ? `${day(monday, false)} – ${day(sunday, true)}` : `${day(monday, true)} – ${day(sunday, true)}`;
};
const weekdayOf = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(new Date(`${day}T12:00:00Z`));

async function hasEvent(key: string): Promise<boolean> {
  const { count } = await db().from("xp_events").select("id", { count: "exact", head: true }).eq("key", key).gt("points", 0);
  return (count ?? 0) > 0;
}

/** His open tasks, and the ones finished today (for the day's count), prayers included (the rules leave them out). */
async function planTasks(now: Date): Promise<Task[]> {
  const start = parseLocalDateTime(`${localDate(now)}T00:00`)!;
  const [open, closed] = await Promise.all([
    db().from("tasks").select().in("status", OPEN_STATUSES).limit(500),
    db().from("tasks").select().gte("completed_at", start.toISOString()).limit(200),
  ]);
  if (open.error) throw new Error(`chat plan: ${open.error.message}`);
  const rows = new Map<number, Task>();
  for (const task of [...((open.data ?? []) as Task[]), ...((closed.data ?? []) as Task[])]) rows.set(task.id, task);
  return [...rows.values()];
}

async function projectNames(): Promise<Map<number, string>> {
  const { data } = await db().from("projects").select("id, name");
  return new Map(((data ?? []) as { id: number; name: string }[]).map((row) => [row.id, row.name]));
}

/** The newest card in the chat: only it can be answered (an older one was left behind). */
async function latestCardId(): Promise<number | undefined> {
  const { data } = await db().from("messages").select("id").not("card", "is", null).order("id", { ascending: false }).limit(1);
  return ((data ?? []) as { id: number }[])[0]?.id;
}

/** Tony's words, with a card under them, in the shared conversation. */
const say = (text: string, card?: Card) => logMessage("tony", text, "app", card);

// ── Starting ────────────────────────────────────────────────────────────

/** "Plan tomorrow" or "Plan my week", from the chat's buttons, Today's row or the Week tab. */
export async function startPlan(kind: "tomorrow" | "week", now = new Date()): Promise<Step> {
  if (!(await cardsReady())) return fail(NEEDS_UPDATE);
  if (kind === "tomorrow") {
    await logMessage("user", "Plan tomorrow", "app");
    const tasks = await planTasks(now);
    const items = P.wrapupTasks(tasks, now);
    if (items.length) {
      const card = wrapupCard(tasks, items, now);
      await say(P.wrapupWords(card.items), card);
      return ok;
    }
    return big3Step(now, false);
  }
  await logMessage("user", "Plan my week", "app");
  const week = (await loadFlow(now))?.week ?? planningWeek(localDate(now));
  const review = await reviewCard(shiftDay(week, -7), now).catch((error) => (console.error("Chat plan: the look back failed:", error), undefined));
  if (review) {
    await say(reviewWords(review), review);
    return ok;
  }
  return prioritiesStep(now, false);
}

// ── Plan tomorrow ───────────────────────────────────────────────────────

function wrapupCard(tasks: Task[], items: Task[], now: Date): Of<"wrapup"> {
  const today = localDate(now);
  const { done, total } = P.dayCount(tasks, now);
  return {
    kind: "wrapup",
    day: today,
    done,
    total,
    days: P.laterDays(today),
    items: items.map((task) => {
      const from = localDate(new Date(task.due_at!));
      return { id: task.id, title: task.title, minutes: taskMinutes(task), ...(from !== today ? { from } : {}) };
    }),
  };
}

/** Tomorrow's Big 3 card: the candidates, each with its own time or the free times Tony found, best first. */
async function big3Card(now: Date): Promise<Of<"big3">> {
  const day = tomorrowOf(now);
  const [tasks, names, nights] = await Promise.all([planTasks(now), projectNames(), plannedNights(day).catch(() => 0)]);
  const open = tasks.filter((task) => OPEN_STATUSES.includes(task.status));
  const candidates = P.big3Candidates(open, day, now);
  const chosen = candidates.filter((task) => task.big3_on === day).sort((a, b) => (a.due_at ?? "~").localeCompare(b.due_at ?? "~"));
  const noon = parseLocalDateTime(`${day}T12:00`)!;
  const options: AppBig3Option[] = await Promise.all(
    candidates.map(async (task) => {
      const own = task.due_at && !task.anytime && localDate(new Date(task.due_at)) === day ? task.due_at : null;
      const slots = await choicesFor(task, noon, now).catch(() => []);
      const pick = chosen.indexOf(task) + 1;
      return {
        id: task.id,
        title: task.title,
        minutes: taskMinutes(task),
        area: task.project_id ? (names.get(task.project_id) ?? null) : null,
        urgent: task.priority === 1 || Boolean(task.main_priority),
        ...(pick > 0 ? { pick } : {}),
        at: own,
        ...(own ? { fixed: true } : {}),
        slots: slots.map((slot) => ({ at: slot.at.toISOString(), why: P.hintOf(slot.why) ?? null })),
      };
    }),
  );
  return { kind: "big3", day, options, points: Math.round(POINTS.plan * streakFactor(nights + 1)), streak: nights };
}

async function big3Step(now: Date, afterWrapup: boolean): Promise<Step> {
  const card = await big3Card(now);
  await say(P.big3Words(card.day, card.options, afterWrapup), card.options.length ? card : undefined);
  return ok;
}

/** The wrap-up answered: each task to its day, or out, through the same code as his own moves. */
async function answerWrapup(card: Of<"wrapup">, choices: Record<string, string>, now: Date): Promise<{ card: Of<"wrapup">; failed: string[] }> {
  const failed: string[] = [];
  const { data } = await db().from("tasks").select().in("id", card.items.map((item) => item.id));
  const tasks = new Map(((data ?? []) as Task[]).map((task) => [task.id, task]));
  for (const item of card.items) {
    const choice = choices[String(item.id)];
    const task = tasks.get(item.id);
    if (!choice || !task || !OPEN_STATUSES.includes(task.status)) continue;
    const move = P.wrapupMove(task, choice, localDate(now));
    if (!move) continue;
    const result = "drop" in move ? await runTool("update_task", { id: task.id, status: "dropped" }, now) : await runTool("update_task", { id: task.id, due_at: move.due_at }, now);
    if (!result.ok) failed.push(task.title);
  }
  return { card: { ...card, sealed: true, items: card.items.map((item) => ({ ...item, chosen: choices[String(item.id)] ?? null })) }, failed };
}

/** Tomorrow's Big 3 answered: each time set, the three chosen (the game counts the plan), and the plan said back. */
async function answerBig3(id: number, card: Of<"big3">, picks: { id: number; at: string | null }[], now: Date): Promise<Step> {
  const day = card.day;
  if (day <= localDate(now)) return fail("That day has already begun, sir. Tap Plan tomorrow again.");
  if (picks.length === 0 || picks.length > 3) return fail("Choose one to three, sir.");
  const plannedBefore = await hasEvent(`plan:${day}`);
  const { data } = await db().from("tasks").select().eq("big3_on", day).in("status", OPEN_STATUSES);
  for (const task of (data ?? []) as Task[]) if (!picks.some((pick) => pick.id === task.id)) await clearBig3(task.id);

  const set: { id: number; title: string; at: string | null }[] = [];
  const problems: string[] = [];
  for (const pick of picks) {
    const option = card.options.find((one) => one.id === pick.id);
    if (!option) continue;
    const at = pick.at ? new Date(pick.at) : undefined;
    if (at && !Number.isNaN(at.getTime()) && localDate(at) === day) {
      const placed = await placeTask(pick.id, at);
      if (!placed.task) problems.push(`${option.title}: ${placed.text.replace(/\*\*/g, "")}`);
    }
    const chosen = await setBig3(pick.id, day, now);
    if (!chosen.ok) {
      problems.push(`${option.title}: ${chosen.error}`);
      continue;
    }
    const time = chosen.task.due_at && !chosen.task.anytime && localDate(new Date(chosen.task.due_at)) === day ? chosen.task.due_at : null;
    set.push({ id: pick.id, title: chosen.task.title, at: time });
  }
  if (set.length === 0) return fail(problems[0] ?? "Nothing could be chosen, sir.");

  const order = new Map(set.map((one, index) => [one.id, index + 1]));
  await saveCard(id, {
    ...card,
    sealed: true,
    options: card.options.map((option) => (order.has(option.id) ? { ...option, pick: order.get(option.id), at: set.find((one) => one.id === option.id)!.at } : { ...option, pick: undefined })),
  });
  await logMessage("user", P.planLine(set.map((one) => one.title)), "app");
  const planned = !plannedBefore && (await hasEvent(`plan:${day}`));
  const nights = await plannedNights(shiftDay(day, 1)).catch(() => 0);
  const points = planned ? Math.round(POINTS.plan * streakFactor(nights)) : undefined;
  const done: Of<"done"> =
    set.length >= POINTS.planMin
      ? { kind: "done", title: "Tomorrow planned", detail: `${weekdayOf(day)}'s Big 3 are set`, points: points ? `+${points} XP` : "Set", ...(planned && P.nightsLine(nights) ? { streak: P.nightsLine(nights) } : {}) }
      : { kind: "done", title: `${set.length} of 3 chosen`, detail: `One more by 23:00 plans ${weekdayOf(day)}: +${card.points} XP`, points: `${set.length}/3` };
  await say(P.doneWords(day, set) + (problems.length ? `\n\n${problems.join("\n")}` : ""), done);
  return ok;
}

// ── Plan my week ────────────────────────────────────────────────────────

/** The week before the one being planned: what he did against what was due, each category's points, what kept moving. */
async function reviewCard(week: string, now: Date): Promise<Of<"review"> | undefined> {
  if (week > localDate(now)) return undefined;
  const sunday = shiftDay(week, 6);
  const counted = (prefix: string) => db().from("xp_events").select("id", { count: "exact", head: true }).like("key", `${prefix}:%`).gte("day", week).lte("day", sunday);
  const [growth, doneLines, missLines, moves, open] = await Promise.all([
    growthFor(week, now),
    counted("done"),
    counted("miss"),
    db().from("xp_events").select("key").like("key", "move:%").gte("day", shiftDay(week, -21)).limit(2000),
    db().from("tasks").select().in("status", OPEN_STATUSES).limit(500),
  ]);
  if (!growth || growth.won + growth.lost === 0) return undefined;
  const done = doneLines.count ?? 0;
  const missed = missLines.count ?? 0;
  const counts = P.moveCounts(((moves.data ?? []) as { key: string }[]).map((row) => row.key));
  const movers = ((open.data ?? []) as Task[])
    .filter((task) => task.kind !== "prayer" && !task.repeat_rule && (counts.get(task.id) ?? 0) >= P.MOVER_MOVES)
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
    .slice(0, 3)
    .map((task) => ({ id: task.id, title: task.title, moves: counts.get(task.id) ?? 0, minutes: taskMinutes(task) }));
  return {
    kind: "review",
    week,
    done,
    planned: done + missed,
    won: growth.won,
    lost: growth.lost,
    categories: CATEGORIES.map((id) => {
      const row = growth.categories.find((category) => category.id === id);
      return { id, name: CATEGORY_NAMES[id], points: (row?.won ?? 0) - (row?.lost ?? 0) };
    }),
    movers,
  };
}

function reviewWords(card: Of<"review">): string {
  const sorted = [...card.categories].sort((a, b) => b.points - a.points);
  const best = sorted[0] && sorted[0].points > 0 ? `**${sorted[0].name}** went best (${signed(sorted[0].points)})` : "";
  const last = sorted.at(-1);
  const worst = last && last.points < 0 ? `**${last.name}** lost the most (${signed(last.points)})` : "";
  const how = [best, worst].filter(Boolean).join(" and ");
  const moving = card.movers.length ? ` **${card.movers.length === 1 ? "One task" : `${card.movers.length} tasks`}** kept moving, so let's decide on ${card.movers.length === 1 ? "it" : "them"}.` : "";
  return `Before the new week, a look back at **${span(card.week)}**${how ? `: ${how}.` : "."}${moving}`;
}

async function answerReview(card: Of<"review">, choices: Record<string, string>, now: Date): Promise<Of<"review">> {
  for (const mover of card.movers) {
    const choice = choices[String(mover.id)];
    if (choice === "drop") await runTool("update_task", { id: mover.id, status: "dropped" }, now);
    else if (choice === "smaller") await runTool("update_task", { id: mover.id, duration: P.smallerMinutes(mover.minutes ?? P.DEFAULT_MINUTES) }, now);
  }
  return { ...card, sealed: true, movers: card.movers.map((mover) => ({ ...mover, chosen: choices[String(mover.id)] ?? null })) };
}

/** Why Tony suggests a priority: unfinished last week, overdue, or one of his 12-week goals. */
async function reasons(week: string, now: Date): Promise<Map<string, string>> {
  const [last, open, cycle] = await Promise.all([
    db().from("week_goals").select().eq("week_start", shiftDay(week, -7)),
    db().from("tasks").select().in("status", OPEN_STATUSES).not("due_at", "is", null).limit(500),
    currentCycle(now).catch(() => undefined),
  ]);
  const why = new Map<string, string>();
  const today = localDate(now);
  for (const goal of cycle?.status.state === "running" ? cycle.goals : []) if (!goal.done) why.set(goal.title.toLowerCase(), "Your 12-week goal");
  for (const task of (open.data ?? []) as Task[]) {
    if (task.due_at && localDate(new Date(task.due_at)) < today && !task.repeat_rule) why.set(task.title.toLowerCase(), task.priority === 1 ? "Overdue · urgent" : "Overdue");
  }
  for (const goal of (last.data ?? []) as { title: string; done: boolean }[]) if (!goal.done) why.set(goal.title.toLowerCase(), "Unfinished from last week");
  return why;
}

async function prioritiesStep(now: Date, afterReview: boolean): Promise<Step> {
  const plan = await planForApp(now);
  const why = await reasons(plan.week, now);
  const chosen = new Set(plan.goals.map((goal) => goal.title.toLowerCase()));
  const options = [
    ...plan.goals.map((goal) => ({ title: goal.title, picked: true, why: goal.done ? "Done already" : "Chosen already" })),
    ...plan.suggestions.filter((title) => !chosen.has(title.toLowerCase())).map((title) => ({ title, picked: false, ...(why.get(title.toLowerCase()) ? { why: why.get(title.toLowerCase()) } : {}) })),
  ].slice(0, 6);
  const card: Of<"priorities"> = { kind: "priorities", week: plan.week, options };
  const lead = afterReview ? `Now **${span(plan.week)}**.` : `Let's plan **${span(plan.week)}**.`;
  await say(`${lead} First: what matters most this week? Pick up to three.`, card);
  return ok;
}

async function answerPriorities(card: Of<"priorities">, picked: string[], now: Date): Promise<Of<"priorities">> {
  const wanted = picked.map((title) => title.trim()).filter(Boolean).slice(0, 3);
  const { data } = await db().from("week_goals").select().eq("week_start", card.week);
  const goals = (data ?? []) as { id: number; title: string }[];
  const has = (title: string) => goals.find((goal) => goal.title.toLowerCase() === title.toLowerCase());
  for (const title of wanted) if (!has(title)) await addWeekGoal({ title, week: card.week });
  // Only what the card showed as chosen can be taken off by it.
  for (const option of card.options) {
    const goal = has(option.title);
    if (option.picked && goal && !wanted.some((title) => title.toLowerCase() === option.title.toLowerCase())) await removeWeekGoal(goal.id);
  }
  const own = wanted.filter((title) => !card.options.some((option) => option.title.toLowerCase() === title.toLowerCase())).map((title) => ({ title, picked: true, why: "Your own" }));
  await appFlow(now);
  return { ...card, sealed: true, options: [...card.options.map((option) => ({ ...option, picked: wanted.some((title) => title.toLowerCase() === option.title.toLowerCase()) })), ...own] };
}

async function unfinishedStep(now: Date): Promise<Step> {
  const plan = await planForApp(now);
  const items = plan.items.filter((item) => item.state === "open").slice(0, 8);
  if (!items.length) return weekStep(now, "Last week left nothing unfinished, sir. Here is your week.");
  const times = await Promise.all(items.map((item) => timesFor(item.id, now).catch(() => [] as string[])));
  const card: Of<"unfinished"> = { kind: "unfinished", week: plan.week, items: items.map((item, index) => ({ id: item.id, title: item.title, minutes: item.minutes, urgent: item.urgent, times: times[index] })) };
  await say(`Good. Last week left **${items.length === 1 ? "1 task" : `${items.length} tasks`}**. Give each a time; I found free ones around your lessons.`, card);
  return ok;
}

async function answerUnfinished(card: Of<"unfinished">, choices: Record<string, string>, now: Date): Promise<{ card: Of<"unfinished">; failed: string[] }> {
  const failed: string[] = [];
  for (const item of card.items) {
    const choice = choices[String(item.id)];
    if (!choice) continue;
    if (choice === "drop") {
      const dropped = await runTool("update_task", { id: item.id, status: "dropped" }, now);
      if (!dropped.ok) failed.push(item.title);
      continue;
    }
    const result = choice === "someday" ? await appPlanAction("plan_someday", { id: item.id }, now) : !Number.isNaN(Date.parse(choice)) ? await appPlanAction("plan_place", { id: item.id, at: choice }, now) : undefined;
    if (result?.failed) failed.push(`${item.title}: ${result.toast}`);
  }
  return { card: { ...card, sealed: true, items: card.items.map((item) => ({ ...item, chosen: choices[String(item.id)] ?? null })) }, failed };
}

async function weekStep(now: Date, lead = "Here is your week."): Promise<Step> {
  const plan = await planForApp(now);
  const from = parseLocalDateTime(`${plan.week}T00:00`)!;
  const to = parseLocalDateTime(`${shiftDay(plan.week, 7)}T00:00`)!;
  const { data } = await db().from("tasks").select().gte("due_at", from.toISOString()).lt("due_at", to.toISOString()).order("due_at").limit(500);
  const tasks = ((data ?? []) as Task[]).filter((task) => task.kind !== "prayer" && !task.anytime && !["dropped", "skipped"].includes(task.status));
  const days = plan.load.map((load) => ({
    day: load.day,
    minutes: load.minutes,
    items: tasks.filter((task) => localDate(new Date(task.due_at!)) === load.day).map((task) => ({ title: task.title, at: task.due_at!, ...(task.priority === 1 ? { urgent: true } : {}) })),
  }));
  const full = days.filter((day) => day.minutes >= 6 * 60).map((day) => `**${weekdayOf(day.day)}**`);
  const card: Of<"week"> = { kind: "week", week: plan.week, days, points: POINTS.week, ...(plan.finished ? { finished: true, sealed: true } : {}) };
  const note = plan.finished ? " It is set already, sir." : full.length ? ` ${full.join(" and ")} ${full.length === 1 ? "is" : "are"} full (six hours or more).` : "";
  await say(`${lead}${note}`, card);
  return ok;
}

async function answerWeek(id: number, card: Of<"week">, now: Date): Promise<Step> {
  const key = `week:${plannedWeek(localDate(now))}`;
  const before = await hasEvent(key);
  const result = await appPlanAction("plan_finish", {}, now);
  if (result.failed && !/already set/i.test(result.toast)) return fail(result.toast || "The week could not be set, sir.");
  await saveCard(id, { ...card, sealed: true, finished: true });
  const counted = !before && (await hasEvent(key));
  await say(counted ? `Week set, sir. **${signed(POINTS.week)} Discipline.**` : "Week set, sir.", { kind: "done", title: "Week planned", detail: span(card.week), points: counted ? `+${POINTS.week} XP` : "Set" });
  return ok;
}

// ── A tap on a card ─────────────────────────────────────────────────────

const record = (value: unknown): Record<string, string> =>
  value && typeof value === "object" ? (Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, choice]) => typeof choice === "string")) as Record<string, string>) : {};

/** His answer on a card: plain code, his choices kept on it, and the next card. */
export async function cardStep(id: number, body: Record<string, unknown>, now = new Date()): Promise<Step> {
  if (!Number.isSafeInteger(id)) return fail("Which card, sir?");
  const message = await messageWithCard(id);
  const card = message?.card ?? undefined;
  if (!message || message.role !== "tony" || !card) return fail("That card is gone, sir.");
  if (card.sealed) return fail("That one is answered already, sir.");
  if ((await latestCardId()) !== id) return fail("A newer card took its place, sir: answer that one.");
  switch (card.kind) {
    case "wrapup": {
      const answered = await answerWrapup(card, record(body.choices), now);
      await saveCard(id, answered.card);
      if (answered.failed.length) await say(`These could not move: ${answered.failed.join(", ")}.`);
      return big3Step(now, true);
    }
    case "big3": {
      const picks = Array.isArray(body.picks)
        ? (body.picks as unknown[])
            .map((pick) => (pick && typeof pick === "object" ? (pick as { id?: unknown; at?: unknown }) : {}))
            .filter((pick) => Number.isSafeInteger(Number(pick.id)))
            .map((pick) => ({ id: Number(pick.id), at: typeof pick.at === "string" ? pick.at : null }))
        : [];
      return answerBig3(id, card, picks, now);
    }
    case "review":
      await saveCard(id, await answerReview(card, record(body.choices), now));
      return prioritiesStep(now, true);
    case "priorities": {
      const picked = Array.isArray(body.picked) ? (body.picked as unknown[]).filter((title): title is string => typeof title === "string") : [];
      await saveCard(id, await answerPriorities(card, picked, now));
      return unfinishedStep(now);
    }
    case "unfinished": {
      const answered = await answerUnfinished(card, record(body.choices), now);
      await saveCard(id, answered.card);
      return weekStep(now, answered.failed.length ? `Here is your week. Not placed: ${answered.failed.join("; ")}.` : "Here is your week.");
    }
    case "week":
      return answerWeek(id, card, now);
    default:
      return fail("Nothing to answer on that one, sir.");
  }
}

// ── Planning in his own words ───────────────────────────────────────────

/** Tomorrow's Big 3 before a message, to see whether his words changed them. */
export async function big3Before(now = new Date()): Promise<{ day: string; ids: number[]; planned: boolean; after: number }> {
  const day = tomorrowOf(now);
  const [{ data }, planned, after] = await Promise.all([db().from("tasks").select("id").eq("big3_on", day).neq("status", "dropped"), hasEvent(`plan:${day}`), lastMessageId()]);
  return { day, ids: ((data ?? []) as { id: number }[]).map((row) => row.id).sort((a, b) => a - b), planned, after };
}

/**
 * Plan by voice (idea 4, 17 Dec: "say it; Tony fills the card"): when his words (typed or spoken in the app) changed
 * tomorrow's Big 3, Tony's answer carries the card: the plan made, or the Big 3 so far to finish with taps.
 */
export async function afterWords(before: Awaited<ReturnType<typeof big3Before>>, now = new Date()): Promise<void> {
  try {
    const { data } = await db().from("tasks").select("id").eq("big3_on", before.day).neq("status", "dropped");
    const ids = ((data ?? []) as { id: number }[]).map((row) => row.id).sort((a, b) => a - b);
    if (ids.join() === before.ids.join() || ids.length === 0) return;
    const reply = await lastTonyMessage(before.after);
    if (!reply || reply.card || !(await cardsReady())) return;
    if (ids.length >= POINTS.planMin) {
      const planned = !before.planned && (await hasEvent(`plan:${before.day}`));
      const nights = await plannedNights(shiftDay(before.day, 1)).catch(() => 0);
      await saveCard(reply.id, {
        kind: "done",
        title: "Tomorrow planned",
        detail: `${weekdayOf(before.day)}'s Big 3 are set`,
        points: planned ? `+${Math.round(POINTS.plan * streakFactor(nights))} XP` : "Set",
        ...(planned && P.nightsLine(nights) ? { streak: P.nightsLine(nights) } : {}),
      });
    } else {
      await saveCard(reply.id, await big3Card(now));
    }
  } catch (error) {
    console.error("Chat plan: the card after his words failed:", error);
  }
}
