import "server-only";
import { currentCycle } from "./cycle";
import { requireDb } from "./db";
import { finishTask } from "./recurrence";
import { scheduleReminder, settleReminders } from "./reminders";
import { getRoutine } from "./routine";
import { blockedRanges, kindOf, preferredRanges } from "./routine-rules";
import { busyIntervals, dayWindow, placeAll, type Interval } from "./schedule";
import { getSettings, updateSettings } from "./settings";
import { OPEN_STATUSES, type Task } from "./tasks";
import { formatTime, localDate, parseLocalDateTime } from "./time";
import { addWeekGoal, removeWeekGoal, type WeekGoal } from "./week-goals";
import { buttonLabel, isUrgent, planningOrder, suggestPriorities, taskMinutes, upgradeFlow, type Clash, type Flow } from "./week-plan-rules";
import { planningWeek, shiftDay } from "./week-rules";
import { onWeekPlanned } from "./game";
import type { AppWeekPlan } from "./app-types";

/**
 * Planning the week together (10 Dec): one card in the chat, three steps, every step a tap or his words (the
 * week_plan tool). The pure rules are in week-plan-rules.ts; this keeps the state, reads and writes his tasks,
 * and draws the card. The bot sends or redraws it.
 */
export type Row = { text: string; data: string; style?: "primary" }[];
export type FlowView = { markdown: string; rows: Row[] };

const MINUTE = 60_000;
/** How long the planning stays open after it began (or was last touched in the app). */
const FLOW_HOURS = 4;
/** A planning begun in the app, untouched this long, is over. */
const APP_FLOW_HOURS = 72;
const TZ = "Asia/Tashkent";

const dayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(parseLocalDateTime(`${day}T12:00`)!);
const weekday = (at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short" }).format(at);

/** The planning in progress, if any (it lives in settings.week_review, beside the Sunday talk). */
export async function loadFlow(now = new Date()): Promise<Flow | undefined> {
  const state = ((await getSettings().catch(() => undefined)) as { week_review?: Flow | null } | undefined)?.week_review;
  // A planning begun in the app (no card in the chat) keeps for days of quiet; the chat's, for a few hours.
  const hours = state?.source === "app" && state.card === undefined ? APP_FLOW_HOURS : FLOW_HOURS;
  if (!state?.at || state.mode !== "replan" || !state.stage || now.getTime() - new Date(state.at).getTime() > hours * 60 * 60_000) return undefined;
  // A planning begun as themes (earlier on 10 Dec) goes on as the list.
  const flow = upgradeFlow(state);
  if (flow !== state) await saveFlow(flow).catch(() => undefined);
  return flow;
}

export const saveFlow = (flow: Flow | null) => updateSettings({ week_review: flow } as never);

/**
 * The planning as the chat sees it. One begun in the app stays out of his chat (no card posted, Tony's replies not
 * steered) until he opens the planning in Telegram and it gets a card there.
 */
export async function cardFlow(now = new Date()): Promise<Flow | undefined> {
  const flow = await loadFlow(now);
  return flow && !(flow.source === "app" && flow.card === undefined) ? flow : undefined;
}

async function openTasks(): Promise<Task[]> {
  const { data, error } = await requireDb().from("tasks").select().in("status", OPEN_STATUSES).limit(500);
  if (error) throw new Error(`week plan: ${error.message}`);
  return ((data ?? []) as Task[]).filter((task) => task.kind !== "prayer");
}

/** The days left to plan: from today (or the planned week's Monday) to its Sunday. */
function daysLeft(flow: Pick<Flow, "week">, now: Date): string[] {
  const today = localDate(now);
  const days: string[] = [];
  for (let day = today > flow.week ? today : flow.week; day <= shiftDay(flow.week, 6); day = shiftDay(day, 1)) days.push(day);
  return days;
}

const span = (flow: Pick<Flow, "week">, now: Date) => {
  const days = daysLeft(flow, now);
  const first = days[0] ?? flow.week;
  const last = shiftDay(flow.week, 6);
  return `${first.slice(0, 7) === last.slice(0, 7) ? dayName(first).replace(/ \w+$/, "") : dayName(first)} – ${dayName(last)}`;
};

/** Last week's unfinished, as the planning sees them: overdue one-off tasks, and the routines that come round anyway. */
function leftOver(tasks: Task[], now: Date): { tasks: Task[]; routines: Task[] } {
  const today = localDate(now);
  const overdue = tasks.filter((task) => task.due_at && !task.anytime && localDate(new Date(task.due_at)) < today);
  return { tasks: overdue.filter((task) => !task.repeat_rule), routines: overdue.filter((task) => task.repeat_rule) };
}

async function goalsOf(week: string): Promise<WeekGoal[]> {
  const { data } = await requireDb().from("week_goals").select().eq("week_start", week).order("id");
  return (data ?? []) as WeekGoal[];
}

/** The rest of his week as plain facts, for Tony's prompt while the planning is on. Never sent to him as it is. */
export async function planFacts(now = new Date()): Promise<string> {
  const today = localDate(now);
  const week = planningWeek(today);
  const tasks = await openTasks();
  const { routines } = leftOver(tasks, now);
  const lines = [`Today: ${dayName(today)}. Planning the week ${span({ week }, now)}.`];
  if (routines.length) lines.push(`Routines missed (they come round anyway): ${routines.map((task) => task.title).join("; ")}.`);
  for (const day of daysLeft({ week }, now)) {
    const onDay = tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) === day);
    lines.push(`${dayName(day)}: ${onDay.length ? onDay.slice(0, 12).map((task) => `${task.anytime ? "any time" : formatTime(new Date(task.due_at!))} ${task.title}`).join("; ") : "nothing yet"}.`);
  }
  return lines.join("\n");
}

/** "replan my week": the planning begins at its first step, the priorities. */
export async function startFlow(now = new Date()): Promise<Flow> {
  const today = localDate(now);
  const week = planningWeek(today);
  const [tasks, last, chosen, facts, before, cycle] = await Promise.all([openTasks(), goalsOf(shiftDay(week, -7)), goalsOf(week), planFacts(now), loadFlow(now), currentCycle(now).catch(() => undefined)]);
  // One begun in the app (phase 4) goes on where it is: the chat takes it up, its times and choices kept.
  if (before && before.source === "app" && before.stage !== "done" && before.week === week) {
    const resumed: Flow = { ...before, at: now.toISOString(), facts };
    await saveFlow(resumed);
    return resumed;
  }
  const suggestions = suggestPriorities({
    unfinishedGoals: last.filter((goal) => !goal.done).map((goal) => goal.title),
    overdue: leftOver(tasks, now).tasks,
    chosen: chosen.map((goal) => goal.title),
    focus: cycle && cycle.status.state === "running" ? cycle.goals.filter((goal) => !goal.done).map((goal) => goal.title) : [],
  });
  // A planning already open keeps its card, so the new one can take its place.
  const flow: Flow = { at: now.toISOString(), facts, mode: "replan", stage: "priorities", week, suggestions, ...(before?.card ? { card: before.card } : {}) };
  await saveFlow(flow);
  return flow;
}

type Item = Pick<Task, "id" | "title" | "status" | "priority" | "main_priority" | "due_at" | "duration_minutes">;

/** The list's tasks as they are now, in the list's order (one deleted meanwhile drops out). */
async function itemsOf(flow: Flow): Promise<Item[]> {
  const ids = flow.items ?? [];
  if (!ids.length) return [];
  const { data } = await requireDb().from("tasks").select().in("id", ids);
  const rows = (data ?? []) as Item[];
  return ids.map((id) => rows.find((row) => row.id === id)).filter((row): row is Item => Boolean(row));
}

const when = (at: Date, now: Date) => {
  const day = localDate(at);
  const label = day === localDate(now) ? "Today" : day === shiftDay(localDate(now), 1) ? "Tomorrow" : weekday(at);
  return `${label} ${formatTime(at)}`;
};
const hours = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : minutes < 60 ? `${minutes} minutes` : `${Math.floor(minutes / 60)}h ${minutes % 60}min`);
/** A tap inside the card's text, in the style of the pinned list's "✓ Done". */
const link = (label: string, data: string) => `<tg-button type="callback_data" style="link" data="${data}">${label}</tg-button>`;
const minutesOf = (at: Date) => Math.round(at.getTime() / MINUTE);

/** Up to two free times for one task on the days left, where his routine puts that kind of work. */
async function freeTimes(flow: Pick<Flow, "week">, task: Item, now: Date): Promise<Date[]> {
  const [routine, tasks] = await Promise.all([getRoutine(), requireDb().from("tasks").select().in("status", OPEN_STATUSES).not("due_at", "is", null).limit(500)]);
  const busy: Interval[] = busyIntervals(((tasks.data ?? []) as Task[]).filter((other) => other.id !== task.id));
  const kind = kindOf(task.title);
  const deep = ["content", "study", "coding", "prep"].includes(kind);
  const earliest = new Date(Math.ceil((now.getTime() + 30 * MINUTE) / (15 * MINUTE)) * 15 * MINUTE);
  const options: Date[] = [];
  for (const day of daysLeft(flow, now)) {
    const noon = parseLocalDateTime(`${day}T12:00`)!;
    const window = dayWindow(noon, routine.sleep, routine.wake);
    const fit = placeAll([{ id: task.id, title: task.title, minutes: taskMinutes(task), priority: 2, deep, within: preferredRanges(routine, kind, noon), avoid: blockedRanges(routine, kind, noon) }], busy, [window], earliest);
    if (fit.placed[0]) options.push(fit.placed[0].at);
    if (options.length === 2) break;
  }
  return options;
}

/**
 * Whether the time he set overlaps another of his tasks (prayers and any-time tasks aside), an urgent one
 * named first, and the first free time that day after it, for the whole of this task.
 */
async function clashFor(task: Item, at: Date, now: Date): Promise<Clash | undefined> {
  const { data } = await requireDb().from("tasks").select().in("status", OPEN_STATUSES).not("due_at", "is", null).limit(500);
  const others = ((data ?? []) as Task[]).filter((other) => other.id !== task.id && other.kind !== "prayer" && !other.anytime);
  const start = at.getTime();
  const end = start + taskMinutes(task) * MINUTE;
  const overlapping = others.filter((other) => {
    const from = new Date(other.due_at!).getTime();
    return from < end && start < from + taskMinutes(other) * MINUTE;
  });
  if (!overlapping.length) return undefined;
  const other = overlapping.find(isUrgent) ?? overlapping[0];
  const routine = await getRoutine();
  const window = dayWindow(parseLocalDateTime(`${localDate(at)}T12:00`)!, routine.sleep, routine.wake);
  const after = new Date(Math.max(new Date(other.due_at!).getTime() + taskMinutes(other) * MINUTE, now.getTime() + 30 * MINUTE));
  const fit = placeAll([{ id: task.id, title: task.title, minutes: taskMinutes(task), priority: 2, deep: false }], busyIntervals(others), [window], after);
  return { id: task.id, with: other.title, at: at.toISOString(), urgent: isUrgent(task) && isUrgent(other), ...(fit.placed[0] ? { free: fit.placed[0].at.toISOString() } : {}) };
}

/**
 * The card for the step the planning is at, with its buttons.
 *
 * Every step has one shape (10 Dec 06:10, "they don't feel clean"): a short title saying what this step is about,
 * one quiet line under it, then a list, then the buttons. Telegram puts no space between plain lines in a rich
 * message, so no other line is stacked under the title. Step 2 is one list in the pinned list's style (17:28: "I
 * like this one"): each task with "When?" (or its time and "Change"); what Tony asks or objects to is one quote
 * under the list, with its buttons.
 */
export async function flowView(flow: Flow, now = new Date(), say?: string): Promise<FlowView> {
  const head = (title: string, caption: string) => [`#### ${title}`, `_${caption}_`];
  const quote = (text: string) => ["", `> ${text}`];

  if (flow.stage === "priorities") {
    const [chosen, cycle] = await Promise.all([goalsOf(flow.week), currentCycle(now).catch(() => undefined)]);
    const picked = (title: string) => chosen.some((goal) => goal.title.toLowerCase() === title.toLowerCase());
    const twelve = cycle && cycle.status.state === "running" ? cycle.goals.filter((goal) => !goal.done) : [];
    const lines = head("What matters most this week?", `Plan the week · 1 of 3 · ${span(flow, now)}`);
    if (chosen.length) lines.push("", ...chosen.map((goal, index) => `${index + 1}. ${goal.title}`));
    if (twelve.length) lines.push("", `_12-week goal: ${twelve.map((goal) => goal.title).join(", ")}_`);
    if (say?.trim()) lines.push(...quote(say.trim()));
    // Last week's unfinished that matter most, one tap each to add (or to take off again).
    const rows: Row[] = flow.suggestions.map((suggestion, index) => [{ text: `${picked(suggestion) ? "✓" : "+"} ${buttonLabel(suggestion)}`, data: `wp:pick:${index}` }]);
    rows.push([
      { text: "Something on my mind", data: "wp:mind" },
      { text: "Next →", data: "wp:next", style: "primary" },
    ]);
    return { markdown: lines.join("\n"), rows };
  }

  if (flow.stage === "left" || flow.stage === "group") {
    const out = new Set([...(flow.someday ?? []), ...(flow.skipped ?? [])]);
    const live = (await itemsOf(flow)).filter((task) => !out.has(task.id));
    const planned = flow.planned ?? {};
    const isOpen = (task: Item) => OPEN_STATUSES.includes(task.status);
    const count = live.filter((task) => planned[String(task.id)]).length;
    const routines = flow.routines ?? [];
    const lines = head(live.length ? "When for each?" : "Nothing left from last week", `Plan the week · 2 of 3 · ${count ? `${count} of ${live.length} planned` : "say when, or tap When?"}`);
    if (live.length) {
      lines.push(
        "",
        ...live.map((task) => {
          if (!isOpen(task)) return `- [x] ~~${task.title}~~`;
          const at = planned[String(task.id)];
          return at ? `- [ ] **${when(new Date(at), now)}**  ${task.title}   ${link("Change", `wp:ask:${task.id}`)}` : `- [ ] ${task.title}   ${link("When?", `wp:ask:${task.id}`)}`;
        }),
      );
    }
    const note = flow.routinesMoved
      ? "Missed routines moved to their next time."
      : routines.length
        ? `${routines.length === 1 ? "1 missed routine comes" : `${routines.length} missed routines come`} round anyway.`
        : undefined;
    if (note) lines.push("", `_${note}_`);
    const rows: Row[] = [];
    const clash = flow.clash;
    const asking = flow.asking !== undefined ? live.find((task) => task.id === flow.asking && isOpen(task)) : undefined;
    if (clash) {
      // Two at the same time: Tony says so plainly, louder when both are urgent, and offers the next free time.
      const free = clash.free ? new Date(clash.free) : undefined;
      const title = live.find((task) => task.id === clash.id)?.title ?? "it";
      lines.push(...quote(`Sir, **${when(new Date(clash.at), now)}** already has ${clash.with}${clash.urgent ? ", and both are urgent" : ""}. ${free ? `Move ${title} to **${when(free, now)}**?` : "One of them needs another time."}`));
      rows.push([...(free ? [{ text: `Move to ${when(free, now)}`, data: `wp:at:${clash.id}:${minutesOf(free)}`, style: "primary" as const }] : []), { text: "Keep both", data: "wp:keep" }]);
      rows.push([{ text: "Another time", data: `wp:other:${clash.id}` }]);
    } else if (asking) {
      // A task's choices, in place (like a reminder's "Later"): two free times, or another, someday, skip.
      const slots = await freeTimes(flow, asking, now);
      lines.push(...quote(`When for **${asking.title}**? About ${hours(taskMinutes(asking))}.`));
      if (slots.length) rows.push(slots.map((at, n) => ({ text: when(at, now), data: `wp:at:${asking.id}:${minutesOf(at)}`, ...(n === 0 ? { style: "primary" as const } : {}) })));
      rows.push([
        { text: "Another time", data: `wp:other:${asking.id}` },
        { text: "Someday", data: `wp:someday:${asking.id}` },
        { text: "Skip", data: `wp:skip:${asking.id}` },
      ]);
      rows.push([{ text: "← Back", data: "wp:back" }]);
    } else {
      if (say?.trim()) lines.push(...quote(say.trim()));
      if (routines.length && !flow.routinesMoved) rows.push([{ text: "Skip missed routines", data: "wp:routines" }]);
      rows.push([{ text: "Finish", data: "wp:end", style: "primary" }]);
    }
    return { markdown: lines.join("\n"), rows };
  }

  // Done: the week as set. The caption counts what follows: the priorities (numbered, as at step 1), then what got
  // a time, by time. What was parked or left is counted, not listed.
  const [chosen, items] = await Promise.all([goalsOf(flow.week), itemsOf(flow)]);
  const planned = Object.entries(flow.planned ?? {})
    .map(([id, at]) => ({ task: items.find((task) => task.id === Number(id)), at: new Date(at) }))
    .filter((entry): entry is { task: Item; at: Date } => Boolean(entry.task))
    .sort((x, y) => x.at.getTime() - y.at.getTime());
  const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  const caption = [span(flow, now), chosen.length ? plural(chosen.length, "priority", "priorities") : undefined, planned.length ? `${planned.length} planned` : undefined].filter(Boolean).join(" · ");
  const lines = head("✓ Your week is set", caption);
  if (chosen.length) lines.push("", ...chosen.map((goal, index) => `${index + 1}. ${goal.title}`));
  if (planned.length) lines.push("", ...planned.map(({ task, at }) => `- **${weekday(at)} ${formatTime(at)}**  ${task.title}`));
  const someday = (flow.someday ?? []).length;
  const done = items.filter((task) => !OPEN_STATUSES.includes(task.status)).length;
  const unplanned = items.filter((task) => OPEN_STATUSES.includes(task.status) && !(flow.planned ?? {})[String(task.id)] && !(flow.someday ?? []).includes(task.id)).length;
  const notes = [someday && `${someday} for someday`, unplanned && `${unplanned} not planned`, done && `${done} done`, flow.routinesMoved && "missed routines moved on"].filter(Boolean) as string[];
  if (notes.length) lines.push("", `_${notes.join(" · ").replace(/^./, (first) => first.toUpperCase())}._`);
  if (say?.trim()) lines.push(...quote(say.trim()));
  return { markdown: lines.join("\n"), rows: [] };
}

const finished = (flow: Flow): Flow => ({ ...flow, stage: "done", asking: undefined, clash: undefined });

/**
 * One step of the planning, from a tap or from his words (the week_plan tool). Returns the new state and a few
 * words for the screen; `failed` when the step could not be taken. Nothing here sends anything: the bot redraws
 * the card.
 */
export async function flowAction(action: string, arg: string | undefined, now = new Date()): Promise<{ flow?: Flow; toast: string; failed?: boolean }> {
  const flow = await loadFlow(now);
  if (!flow) return { toast: "This planning has ended, sir.", failed: true };
  const save = async (next: Flow, toast: string) => (await saveFlow(next), { flow: next, toast });
  const refuse = (toast: string) => ({ flow, toast, failed: true });
  const onList = (id: number | undefined): id is number => id !== undefined && Number.isInteger(id) && (flow.items ?? []).includes(id);

  switch (action) {
    case "pick": {
      const title = flow.suggestions[Number(arg)];
      if (!title || flow.stage !== "priorities") return { flow, toast: "" };
      const goals = await goalsOf(flow.week);
      const same = goals.find((goal) => goal.title.toLowerCase() === title.toLowerCase());
      if (same) {
        await removeWeekGoal(same.id);
        return { flow, toast: "Taken off, sir." };
      }
      const added = await addWeekGoal({ title, week: flow.week });
      return { flow, toast: added.ok ? "✓ A priority this week" : added.error };
    }
    case "next":
    case "plan": {
      if (flow.stage === "priorities") {
        const { tasks, routines } = leftOver(await openTasks(), now);
        return save({ ...flow, stage: "left", items: planningOrder(tasks).map((task) => task.id), planned: {}, someday: [], skipped: [], routines: routines.map((task) => task.id) }, "Last week's unfinished");
      }
      if (flow.stage === "left") {
        await onWeekPlanned(now);
        return save(finished(flow), "Week set, sir.");
      }
      return { flow, toast: "" };
    }
    case "ask": {
      const id = Number(arg);
      if (flow.stage !== "left" || !onList(id)) return { flow, toast: "" };
      return save({ ...flow, asking: id, clash: undefined }, "");
    }
    case "back":
      return save({ ...flow, asking: undefined }, "");
    case "keep":
      return save({ ...flow, clash: undefined }, "Both kept, sir.");
    case "at":
    case "place": {
      if (flow.stage !== "left") return refuse("The list is not open, sir.");
      // A tap: "id:minutes since 1970". His words (the tool): "id|YYYY-MM-DDTHH:MM".
      const [idText, whenText] = (arg ?? "").split(action === "at" ? ":" : "|");
      const id = Number(idText);
      const at = action === "at" ? new Date(Number(whenText) * MINUTE) : parseLocalDateTime((whenText ?? "").slice(0, 16));
      if (!onList(id)) return refuse("That task is not on this list, sir.");
      if (!at || Number.isNaN(at.getTime())) return refuse("Which day and time, sir?");
      if (at.getTime() < now.getTime()) return refuse("That time has already passed, sir.");
      const task = (await itemsOf({ ...flow, items: [id] }))[0];
      if (!task || !OPEN_STATUSES.includes(task.status)) return refuse("That one is already done, sir.");
      await requireDb().from("tasks").update({ due_at: at.toISOString(), status: "todo", anytime: false, free_time: false }).eq("id", id);
      await scheduleReminder(id, at);
      const clash = await clashFor(task, at, now);
      const next: Flow = {
        ...flow,
        planned: { ...(flow.planned ?? {}), [String(id)]: at.toISOString() },
        someday: (flow.someday ?? []).filter((other) => other !== id),
        skipped: (flow.skipped ?? []).filter((other) => other !== id),
        asking: undefined,
        clash,
      };
      return save(next, clash ? `${when(at, now)} clashes with ${clash.with}` : `✓ ${task.title} → ${when(at, now)}`);
    }
    case "someday": {
      const id = arg ? Number(arg) : flow.asking;
      if (flow.stage !== "left" || !onList(id)) return refuse("Which task, sir?");
      await requireDb().from("tasks").update({ due_at: null, status: "inbox", free_time: true }).eq("id", id).in("status", OPEN_STATUSES);
      await settleReminders(id);
      const planned = { ...(flow.planned ?? {}) };
      delete planned[String(id)];
      return save({ ...flow, planned, someday: [...new Set([...(flow.someday ?? []), id])], asking: undefined, clash: flow.clash?.id === id ? undefined : flow.clash }, "Parked for someday");
    }
    case "skip": {
      const id = arg ? Number(arg) : flow.asking;
      if (flow.stage !== "left" || !onList(id)) return refuse("Which task, sir?");
      return save({ ...flow, skipped: [...new Set([...(flow.skipped ?? []), id])], asking: undefined, clash: flow.clash?.id === id ? undefined : flow.clash }, "Left as it is");
    }
    case "routines": {
      const { data } = await requireDb().from("tasks").select().in("id", flow.routines ?? []);
      for (const task of (data ?? []) as Task[]) if (OPEN_STATUSES.includes(task.status)) await finishTask(task, "skipped", now);
      return save({ ...flow, routinesMoved: true }, "Missed routines moved to their next time");
    }
    case "end": {
      // The game (Tony 2.0): the week planned by Monday 12:00.
      if (flow.stage !== "done") await onWeekPlanned(now);
      return save(finished(flow), "Week set, sir.");
    }
    default:
      return { flow, toast: "" };
  }
}

/** What Tony needs to know while the planning is on: the step, what it holds, and how his words move it. */
export async function flowPrompt(flow: Flow): Promise<string> {
  let step = "The planning is finished.";
  if (flow.stage === "priorities") {
    step = `Step 1, his priorities this week. Suggested: ${flow.suggestions.join("; ") || "none"}. What he names as a priority: week_goal add (week ${flow.week}). When he is done choosing: week_plan next.`;
  } else if (flow.stage === "left" || flow.stage === "group") {
    const out = new Set([...(flow.someday ?? []), ...(flow.skipped ?? [])]);
    const lines = (await itemsOf(flow))
      .filter((task) => !out.has(task.id) && OPEN_STATUSES.includes(task.status))
      .map((task) => {
        const at = (flow.planned ?? {})[String(task.id)];
        return `#${task.id} ${task.title}${isUrgent(task) ? " (urgent)" : ""}, about ${hours(taskMinutes(task))}: ${at ? `set for ${dayName(localDate(new Date(at)))} ${formatTime(new Date(at))}` : "no time yet"}`;
      });
    step = [
      "Step 2, a time for each of last week's unfinished. He decides; you place what he says:",
      ...lines,
      "A day and time he gives for a task: week_plan place with task (the number after #) and at (YYYY-MM-DDTHH:MM); several in one message, one call each. \"Someday\", \"park it\": week_plan someday with task. \"Skip\", \"not this week\": week_plan skip with task. \"Keep both\" after a clash: week_plan keep. A task he says is done: complete_task. Done planning: week_plan end. Missed routines to their next time: week_plan routines.",
      "When a time clashes with another task, the card says so and offers the next free time: add nothing about it.",
    ].join("\n");
  }
  return [
    "WEEK PLANNING is on: a card in the chat leads it with buttons; he may answer in words instead (voice or typed).",
    "Your words go into the card as one line under it: say at most one short line (or nothing). Never list his tasks or the week: the card shows them.",
    step,
    "\"Stop\", \"that's enough\", \"done planning\": week_plan end.",
    "The week as it stands:",
    flow.facts,
  ].join("\n");
}

// ── The planning in the app (Tony 2.0, phase 4) ─────────────────────────

/**
 * The planning the app acts on: the one going on (moved past its first step, since the app shows the priorities and
 * the list together), or a new one begun in the app, with no card in the chat.
 */
export async function appFlow(now = new Date()): Promise<Flow> {
  let flow = await loadFlow(now);
  if (!flow || flow.stage === "done") {
    const started = await startFlow(now);
    flow = { ...started, ...(started.card === undefined ? { source: "app" as const } : {}) };
    await saveFlow(flow);
  }
  if (flow.stage === "priorities") flow = (await flowAction("next", undefined, now)).flow ?? flow;
  return flow;
}

/** One planning step from the app, through the same code as the card's taps; the app's words for it come back. */
export async function appPlanAction(action: string, payload: Record<string, unknown>, now = new Date()): Promise<{ toast: string; failed?: boolean }> {
  if (action === "plan_pick") {
    // A suggested priority, added for the week being planned (or taken off again).
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (!title) return { toast: "Which priority, sir?", failed: true };
    const week = (await loadFlow(now))?.week ?? planningWeek(localDate(now));
    const same = (await goalsOf(week)).find((goal) => goal.title.toLowerCase() === title.toLowerCase());
    if (same) return (await removeWeekGoal(same.id), { toast: "Taken off, sir." });
    const added = await addWeekGoal({ title, week });
    return added.ok ? { toast: "✓ A priority this week" } : { toast: added.error, failed: true };
  }
  const open = (await loadFlow(now)) ?? undefined;
  if (action === "plan_finish" && open?.stage === "done") return { toast: "The week is already set, sir." };
  await appFlow(now);
  const id = Number(payload.id);
  let result: { toast: string; failed?: boolean };
  switch (action) {
    case "plan_place": {
      const at = new Date(String(payload.at ?? ""));
      if (Number.isNaN(at.getTime())) return { toast: "Which day and time, sir?", failed: true };
      result = await flowAction("at", `${id}:${Math.round(at.getTime() / MINUTE)}`, now);
      break;
    }
    case "plan_someday":
      result = await flowAction("someday", String(id), now);
      break;
    case "plan_skip":
      result = await flowAction("skip", String(id), now);
      break;
    case "plan_keep":
      result = await flowAction("keep", undefined, now);
      break;
    case "plan_finish":
      result = await flowAction("end", undefined, now);
      break;
    default:
      return { toast: "", failed: true };
  }
  // Touched in the app: the planning keeps from now.
  const latest = await loadFlow(now);
  if (latest && latest.stage !== "done") await saveFlow({ ...latest, at: now.toISOString() });
  return { toast: result.toast, ...(result.failed ? { failed: true } : {}) };
}

/** Two free times for a task of the list, the way the card's "When?" finds them. */
export async function timesFor(id: number, now = new Date()): Promise<string[]> {
  const { data } = await requireDb().from("tasks").select().eq("id", id).maybeSingle();
  if (!data) return [];
  const week = (await loadFlow(now))?.week ?? planningWeek(localDate(now));
  return (await freeTimes({ week }, data as Item, now)).map((at) => at.toISOString());
}

/**
 * The week's planning for the app (phase 4): its priorities and suggestions, last week's unfinished with each one's
 * time or state, a clash, the week's load by day, and whether the week is set (by Monday 12:00, +80 Discipline).
 */
export async function planForApp(now = new Date()): Promise<AppWeekPlan> {
  const today = localDate(now);
  const flow = await loadFlow(now);
  const week = flow?.week ?? planningWeek(today);
  const from = parseLocalDateTime(`${week}T00:00`)!;
  const to = parseLocalDateTime(`${shiftDay(week, 7)}T00:00`)!;
  const [goals, tasks, last, cycle, onWeek, counted] = await Promise.all([
    goalsOf(week),
    openTasks(),
    goalsOf(shiftDay(week, -7)),
    currentCycle(now).catch(() => undefined),
    requireDb().from("tasks").select().gte("due_at", from.toISOString()).lt("due_at", to.toISOString()).limit(500),
    requireDb().from("xp_events").select("id", { count: "exact", head: true }).eq("key", `week:${week}`),
  ]);
  const left = leftOver(tasks, now);
  const suggestions =
    flow?.suggestions ??
    suggestPriorities({
      unfinishedGoals: last.filter((goal) => !goal.done).map((goal) => goal.title),
      overdue: left.tasks,
      chosen: goals.map((goal) => goal.title),
      focus: cycle && cycle.status.state === "running" ? cycle.goals.filter((goal) => !goal.done).map((goal) => goal.title) : [],
    });

  // The list: the planning's own when one is going on (past its first step), else what is left over now.
  const listed: Item[] = flow && flow.stage !== "priorities" && flow.items?.length ? await itemsOf(flow) : planningOrder(left.tasks);
  const someday = new Set(flow?.someday ?? []);
  const skipped = new Set(flow?.skipped ?? []);
  const items = listed.map((task) => {
    const planned = Boolean(flow?.planned?.[String(task.id)]);
    const state: AppWeekPlan["items"][number]["state"] = !OPEN_STATUSES.includes(task.status) ? "done" : someday.has(task.id) ? "someday" : skipped.has(task.id) ? "skipped" : planned ? "planned" : "open";
    return { id: task.id, title: task.title, minutes: taskMinutes(task), urgent: isUrgent(task), at: state === "planned" ? (task.due_at ?? flow?.planned?.[String(task.id)] ?? null) : null, state };
  });

  // The load: each day's planned minutes (prayers and tasks with no time aside, nothing dropped).
  const load = new Map<string, number>();
  for (const task of (onWeek.data ?? []) as Task[]) {
    if (!task.due_at || task.kind === "prayer" || task.anytime || task.status === "skipped" || task.status === "dropped") continue;
    const day = localDate(new Date(task.due_at));
    load.set(day, (load.get(day) ?? 0) + taskMinutes(task));
  }
  return {
    week,
    goals: goals.map((goal) => ({ id: goal.id, title: goal.title, done: goal.done })),
    suggestions,
    items,
    routines: flow ? (flow.routinesMoved ? 0 : (flow.routines?.length ?? 0)) : left.routines.length,
    clash: flow?.clash ?? null,
    load: Array.from({ length: 7 }, (_, n) => shiftDay(week, n)).map((day) => ({ day, minutes: load.get(day) ?? 0 })),
    finished: flow?.stage === "done" || (counted.count ?? 0) > 0,
    deadline: parseLocalDateTime(`${week}T12:00`)!.toISOString(),
    onTelegram: flow?.card !== undefined,
  };
}
