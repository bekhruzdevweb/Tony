import "server-only";
import { chat, type ToolDefinition } from "./brain/model";
import { currentCycle } from "./cycle";
import { requireDb } from "./db";
import { finishTask } from "./recurrence";
import { scheduleReminder, settleReminders } from "./reminders";
import { getRoutine } from "./routine";
import { blockedRanges, kindOf, preferredRanges } from "./routine-rules";
import { busyIntervals, dayWindow, placeAll, type Interval } from "./schedule";
import { getSettings, updateSettings } from "./settings";
import { OPEN_STATUSES, TOGETHER_TAG, type Task } from "./tasks";
import { formatTime, localDate, parseLocalDateTime } from "./time";
import { addWeekGoal, removeWeekGoal, type WeekGoal } from "./week-goals";
import { buttonLabel, fallbackGroups, settleGroups, suggestPriorities, type Flow, type Group } from "./week-plan-rules";
import { planningWeek, shiftDay } from "./week-rules";

/**
 * Planning the week together (10 Dec): one card in the chat, four steps, every step a tap (or his words, through
 * the week_plan tool). The pure rules are in week-plan-rules.ts; this keeps the state, reads and writes his tasks,
 * and draws the card. The bot sends or redraws it.
 */
export type Row = { text: string; data: string; style?: "primary" }[];
export type FlowView = { markdown: string; rows: Row[] };

const MINUTE = 60_000;
/** How many of last week's unfinished step 2 names before "And N more". */
const LEFT_SHOWN = 10;
/** How long the planning stays open after it began. */
const FLOW_HOURS = 4;
const TZ = "Asia/Tashkent";

const dayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(parseLocalDateTime(`${day}T12:00`)!);
const weekday = (at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short" }).format(at);

/** The planning in progress, if any (it lives in settings.week_review, beside the Sunday talk). */
export async function loadFlow(now = new Date()): Promise<Flow | undefined> {
  const state = ((await getSettings().catch(() => undefined)) as { week_review?: Flow | null } | undefined)?.week_review;
  if (!state?.at || state.mode !== "replan" || !state.stage || now.getTime() - new Date(state.at).getTime() > FLOW_HOURS * 60 * 60_000) return undefined;
  return state;
}

export const saveFlow = (flow: Flow | null) => updateSettings({ week_review: flow } as never);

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
  const { tasks: left, routines } = leftOver(tasks, now);
  const lines = [`Today: ${dayName(today)}. Planning the week ${span({ week }, now)}.`];
  lines.push(left.length ? `Unfinished from last week (${left.length}): ${left.slice(0, 20).map((task) => `#${task.id} ${task.title}`).join("; ")}.` : "Nothing one-off is left over from last week.");
  if (routines.length) lines.push(`Routines missed (they come round anyway): ${routines.map((task) => task.title).join("; ")}.`);
  for (const day of daysLeft({ week }, now)) {
    const onDay = tasks.filter((task) => task.due_at && localDate(new Date(task.due_at)) === day);
    lines.push(`${dayName(day)}: ${onDay.length ? onDay.slice(0, 10).map((task) => `${task.anytime ? "any time" : formatTime(new Date(task.due_at!))} ${task.title}`).join("; ") : "nothing yet"}.`);
  }
  return lines.join("\n");
}

/** "replan my week": the planning begins at its first step, the priorities. */
export async function startFlow(now = new Date()): Promise<Flow> {
  const today = localDate(now);
  const week = planningWeek(today);
  const [tasks, last, chosen, facts, before, cycle] = await Promise.all([openTasks(), goalsOf(shiftDay(week, -7)), goalsOf(week), planFacts(now), loadFlow(now), currentCycle(now).catch(() => undefined)]);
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

const GROUP_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "groups",
    description: "Give the order to plan them in: each task on its own, or the few steps of one piece of work together.",
    parameters: {
      type: "object",
      properties: {
        groups: {
          type: "array",
          items: {
            type: "object",
            properties: {
              ids: { type: "array", items: { type: "integer" }, description: "One task, or 2 to 3 steps of the same piece of work" },
              name: { type: "string", description: "Only for 2 or more: the piece of work in 1 to 3 words, e.g. Grammar reel" },
              note: { type: "string", description: "Only for 2 or more: why one sitting, at most 10 words, to him: 'script, shoot and post it in one go'" },
            },
            required: ["ids"],
          },
        },
      },
      required: ["groups"],
    },
  },
};

/**
 * The order to plan his unfinished tasks in, and the few that are one piece of work: the model's reading, kept to
 * the rules (week-plan-rules: settleGroups); every task on its own if it cannot be asked.
 */
async function groupTasks(tasks: Task[]): Promise<Group[]> {
  if (tasks.length === 0) return [];
  const projects = ((await requireDb().from("projects").select("id, name")).data ?? []) as { id: number; name: string }[];
  const area = (id: number | null | undefined) => projects.find((project) => project.id === id)?.name;
  try {
    const system = [
      "You help Behruzbek, an English teacher and content creator, plan his week. He will plan his unfinished tasks one by one.",
      "Most tasks are separate pieces of work: each stays on its own.",
      "Put tasks together only when they are steps of the same piece of work, done in one sitting: the script, the shoot and the upload of the same reel.",
      "Never put tasks together because they share a theme (content creation, study, watching).",
      "Different platforms are different work: Telegram posts, an Instagram reel and a YouTube video are three separate things. Each video to watch is on its own.",
      "At most 3 tasks together. Every task exactly once. The one that matters most first.",
    ].join(" ");
    const user = tasks.map((task) => `#${task.id} ${task.title}${area(task.project_id) ? ` (${area(task.project_id)})` : ""}`).join("\n");
    const answer = await chat({ system, messages: [{ role: "user", content: user }], tools: [GROUP_TOOL], force: "groups" });
    const call = answer.tool_calls?.find((entry) => entry.function.name === "groups");
    const proposed = (JSON.parse(call?.function.arguments || "{}") as { groups?: Record<string, unknown>[] }).groups ?? [];
    const groups = settleGroups(proposed, tasks);
    if (groups.length) return groups;
  } catch (error) {
    console.error("Week plan: ordering by the model failed, one by one by priority:", error);
  }
  return fallbackGroups(tasks);
}

/** Up to two free times for a group's whole session on the days left, where his routine puts that kind of work. */
async function sessionSlots(flow: Flow, group: Group, now: Date): Promise<Date[]> {
  const [routine, tasks] = await Promise.all([getRoutine(), requireDb().from("tasks").select().in("status", OPEN_STATUSES).not("due_at", "is", null).limit(500)]);
  const ids = new Set(group.ids);
  const all = (tasks.data ?? []) as Task[];
  const busy: Interval[] = busyIntervals(all.filter((task) => !ids.has(task.id)));
  // Sessions already set in this planning are busy for their whole length.
  for (const session of flow.sessions ?? []) {
    const start = new Date(session.at).getTime();
    busy.push({ start, end: start + (flow.groups?.[session.group]?.minutes ?? 60) * MINUTE });
  }
  const members = all.filter((task) => ids.has(task.id));
  const kinds = members.map((task) => kindOf(task.title));
  const kind = kinds.sort((x, y) => kinds.filter((k) => k === y).length - kinds.filter((k) => k === x).length)[0] ?? "other";
  const deep = ["content", "study", "coding", "prep"].includes(kind);
  const earliest = new Date(Math.ceil((now.getTime() + 30 * MINUTE) / (15 * MINUTE)) * 15 * MINUTE);
  const options: Date[] = [];
  for (const day of daysLeft(flow, now)) {
    const noon = parseLocalDateTime(`${day}T12:00`)!;
    const window = dayWindow(noon, routine.sleep, routine.wake);
    const fit = placeAll([{ id: -1, title: group.name, minutes: group.minutes, priority: 2, deep, within: preferredRanges(routine, kind, noon), avoid: blockedRanges(routine, kind, noon) }], busy, [window], earliest);
    if (fit.placed[0]) options.push(fit.placed[0].at);
    if (options.length === 2) break;
  }
  return options;
}

const when = (at: Date, now: Date) => {
  const day = localDate(at);
  const label = day === localDate(now) ? "Today" : day === shiftDay(localDate(now), 1) ? "Tomorrow" : weekday(at);
  return `${label} ${formatTime(at)}`;
};
const hours = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : minutes < 60 ? `${minutes} minutes` : `${Math.floor(minutes / 60)}h ${minutes % 60}min`);

/**
 * The card for the step the planning is at, with its buttons.
 *
 * Every step has one shape (10 Dec 06:10, "they don't feel clean"): a short title saying what this step is about,
 * one quiet line under it, then a list, then the buttons. Telegram puts no space between plain lines in a rich
 * message, so no other line is stacked under the title: a run of plain lines (the step, the 12 weeks, the question,
 * a sentence explaining it, the chosen ones joined by dots) read as one dense block. Items are a list, never a
 * line joined by dots; no emoji (10 Dec 16:29: "I want everything to be clean and easy to understand"); Tony's
 * line, if he said one, goes under the card as a quote.
 */
export async function flowView(flow: Flow, now = new Date(), say?: string): Promise<FlowView> {
  const head = (title: string, caption: string) => [`#### ${title}`, `_${caption}_`];
  const quote = say?.trim() ? ["", `> ${say.trim()}`] : [];

  if (flow.stage === "priorities") {
    const [chosen, cycle] = await Promise.all([goalsOf(flow.week), currentCycle(now).catch(() => undefined)]);
    const picked = (title: string) => chosen.some((goal) => goal.title.toLowerCase() === title.toLowerCase());
    const twelve = cycle && cycle.status.state === "running" ? cycle.goals.filter((goal) => !goal.done) : [];
    const lines = head("What matters most this week?", `Plan the week · 1 of 4 · ${span(flow, now)}`);
    if (chosen.length) lines.push("", ...chosen.map((goal, index) => `${index + 1}. ${goal.title}`));
    if (twelve.length) lines.push("", `_12-week goal: ${twelve.map((goal) => goal.title).join(", ")}_`);
    lines.push(...quote);
    // Last week's unfinished that matter most, one tap each to add (or to take off again).
    const rows: Row[] = flow.suggestions.map((suggestion, index) => [{ text: `${picked(suggestion) ? "✓" : "+"} ${buttonLabel(suggestion)}`, data: `wp:pick:${index}` }]);
    rows.push([
      { text: "Something on my mind", data: "wp:mind" },
      { text: "Next →", data: "wp:next", style: "primary" },
    ]);
    return { markdown: lines.join("\n"), rows };
  }

  if (flow.stage === "left") {
    const groups = flow.groups ?? [];
    const count = groups.reduce((sum, group) => sum + group.ids.length, 0);
    const routines = flow.routines ?? [];
    const lines = head(count ? `${count} unfinished from last week` : "Nothing left from last week", "Plan the week · 2 of 4");
    // Each task by its own name; the few that are one piece of work, as that piece. A long list shows its first ten.
    const shown = groups.slice(0, LEFT_SHOWN);
    if (count) lines.push("", ...shown.map((group) => `- ${group.ids.length > 1 ? `${group.name} · ${group.ids.length} tasks` : group.name}`));
    if (groups.length > shown.length) lines.push("", `_And ${groups.length - shown.length} more._`);
    const note = flow.routinesMoved
      ? "Missed routines moved to their next time."
      : routines.length
        ? `${routines.length === 1 ? "1 missed routine comes" : `${routines.length} missed routines come`} round anyway.`
        : undefined;
    if (note) lines.push("", `_${note}_`);
    lines.push(...quote);
    const rows: Row[] = [];
    if (count) rows.push([{ text: "Plan them together →", data: "wp:plan", style: "primary" }]);
    const last: Row = [];
    if (routines.length && !flow.routinesMoved) last.push({ text: "Skip missed routines", data: "wp:routines" });
    last.push(count ? { text: "Not now", data: "wp:end" } : { text: "Finish", data: "wp:end", style: "primary" });
    rows.push(last);
    return { markdown: lines.join("\n"), rows };
  }

  if (flow.stage === "group") {
    const groups = flow.groups ?? [];
    const index = flow.group ?? 0;
    const group = groups[index];
    const { data } = await requireDb().from("tasks").select("id, title, status").in("id", group.ids);
    const members = ((data ?? []) as Pick<Task, "id" | "title" | "status">[]).sort((x, y) => group.ids.indexOf(x.id) - group.ids.indexOf(y.id));
    const open = members.filter((task) => OPEN_STATUSES.includes(task.status));
    const why = group.note?.trim().replace(/[.!]$/, "");
    // One task: its own name is the title. A few that are one piece of work: the piece, and its steps as a list.
    const single = members.length === 1;
    const lines = head(single ? members[0].title : group.name, [`${index + 1} of ${groups.length}`, !single && why ? `${why.charAt(0).toLowerCase()}${why.slice(1)}` : undefined].filter(Boolean).join(" · "));
    if (!single) lines.push("", ...members.map((task) => (OPEN_STATUSES.includes(task.status) ? `- ${task.title}` : `- ~~${task.title}~~`)));
    const rows: Row[] = [];
    if (open.length === 0) {
      lines.push("", "All done already ✓");
      rows.push([{ text: "Next →", data: `wp:skip:${index}`, style: "primary" }]);
    } else {
      const slots = await sessionSlots(flow, { ...group, ids: open.map((task) => task.id) }, now);
      lines.push(
        "",
        slots.length
          ? `${open.length > 1 ? "One session: " : ""}**${when(slots[0], now)}**, about ${hours(group.minutes)}?`
          : `No free ${hours(group.minutes)} left this week. Park ${open.length > 1 ? "them" : "it"}, or name a time.`,
      );
      // The first free time is the suggestion; the other, if any, beside it.
      if (slots.length) rows.push(slots.map((at, n) => ({ text: when(at, now), data: `wp:at:${index}:${Math.round(at.getTime() / MINUTE)}`, ...(n === 0 ? { style: "primary" as const } : {}) })));
      rows.push([
        { text: "Another time", data: `wp:other:${index}` },
        { text: "Someday", data: `wp:someday:${index}` },
        { text: "Skip", data: `wp:skip:${index}` },
      ]);
    }
    // One at a time can be a long way: he can stop whenever, and what is left stays as it is.
    if (index + 1 < groups.length) rows.push([{ text: "Finish", data: "wp:end" }]);
    lines.push(...quote);
    return { markdown: lines.join("\n"), rows };
  }

  // Done: the week as set. The caption counts what follows: the priorities (numbered, as at step 1), then what got
  // a time, by day. What was parked or left is counted, not listed: one at a time, those lists can be long.
  const groups = flow.groups ?? [];
  const chosen = await goalsOf(flow.week);
  const sessions = [...(flow.sessions ?? [])].sort((x, y) => x.at.localeCompare(y.at)).filter((session) => groups[session.group]);
  const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  const caption = [span(flow, now), chosen.length ? plural(chosen.length, "priority", "priorities") : undefined, sessions.length ? `${sessions.length} planned` : undefined].filter(Boolean).join(" · ");
  const lines = head("✓ Your week is set", caption);
  if (chosen.length) lines.push("", ...chosen.map((goal, index) => `${index + 1}. ${goal.title}`));
  if (sessions.length) {
    lines.push("");
    for (const session of sessions) {
      const at = new Date(session.at);
      lines.push(`- **${weekday(at)} ${formatTime(at)}** · ${groups[session.group].name}`);
    }
  }
  const tasksIn = (indexes: number[] | undefined) => (indexes ?? []).reduce((sum, index) => sum + (groups[index]?.ids.length ?? 0), 0);
  const notes = [tasksIn(flow.someday) && `${tasksIn(flow.someday)} for someday`, tasksIn(flow.skipped) && `${tasksIn(flow.skipped)} not planned`, flow.routinesMoved && "missed routines moved on"].filter(Boolean) as string[];
  if (notes.length) lines.push("", `_${notes.join(" · ").replace(/^./, (first) => first.toUpperCase())}._`);
  lines.push(...quote);
  return { markdown: lines.join("\n"), rows: [] };
}

/** On to the next group, or to the end. */
const advance = (flow: Flow): Flow => {
  const next = (flow.group ?? 0) + 1;
  return next < (flow.groups?.length ?? 0) ? { ...flow, group: next } : { ...flow, stage: "done" };
};

/**
 * One step of the planning, from a tap or from his words (the week_plan tool). Returns the new state and a few
 * words for the screen. Nothing here sends anything: the bot redraws the card.
 */
export async function flowAction(action: string, arg: string | undefined, now = new Date()): Promise<{ flow?: Flow; toast: string }> {
  const flow = await loadFlow(now);
  if (!flow) return { toast: "This planning has ended, sir." };
  const save = async (next: Flow, toast: string) => (await saveFlow(next), { flow: next, toast });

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
        const groups = await groupTasks(tasks);
        return save({ ...flow, stage: "left", groups, routines: routines.map((task) => task.id) }, "What's left from last week");
      }
      if (flow.stage === "left") return save((flow.groups ?? []).length ? { ...flow, stage: "group", group: 0 } : { ...flow, stage: "done" }, "");
      if (flow.stage === "group") return save(advance(flow), "");
      return { flow, toast: "" };
    }
    case "routines": {
      const { data } = await requireDb().from("tasks").select().in("id", flow.routines ?? []);
      for (const task of (data ?? []) as Task[]) if (OPEN_STATUSES.includes(task.status)) await finishTask(task, "skipped", now);
      return save({ ...flow, routinesMoved: true }, "Missed routines moved to their next time");
    }
    case "at":
    case "place": {
      if (flow.stage !== "group") return { flow, toast: "" };
      const [groupText, minuteText] = action === "at" ? (arg ?? "").split(":") : [String(flow.group ?? 0), ""];
      const index = Number(groupText);
      if (index !== (flow.group ?? 0)) return { flow, toast: "That group is already planned, sir." };
      const at = action === "at" ? new Date(Number(minuteText) * MINUTE) : arg ? parseLocalDateTime(arg.slice(0, 16)) : undefined;
      if (!at || Number.isNaN(at.getTime())) return { flow, toast: "Which day and time, sir?" };
      if (at.getTime() < now.getTime()) return { flow, toast: "That time has already passed, sir." };
      const group = flow.groups![index];
      // Its time. Several (one piece of work): the same start, tagged as done together, so they ring once.
      const { data } = await requireDb().from("tasks").select().in("id", group.ids);
      const open = ((data ?? []) as Task[]).filter((row) => OPEN_STATUSES.includes(row.status));
      for (const task of open) {
        const tags = open.length > 1 ? [...new Set([...(task.tags ?? []), TOGETHER_TAG])] : task.tags ?? [];
        await requireDb().from("tasks").update({ due_at: at.toISOString(), status: "todo", anytime: false, free_time: false, tags }).eq("id", task.id);
        await scheduleReminder(task.id, at);
      }
      return save(advance({ ...flow, sessions: [...(flow.sessions ?? []), { group: index, at: at.toISOString() }] }), `✓ ${group.name} → ${when(at, now)}`);
    }
    case "someday": {
      if (flow.stage !== "group") return { flow, toast: "" };
      const index = arg !== undefined && arg !== "" ? Number(arg) : flow.group ?? 0;
      if (index !== (flow.group ?? 0)) return { flow, toast: "" };
      const group = flow.groups![index];
      for (const id of group.ids) {
        await requireDb().from("tasks").update({ due_at: null, status: "inbox", free_time: true }).eq("id", id).in("status", OPEN_STATUSES);
        await settleReminders(id);
      }
      return save(advance({ ...flow, someday: [...(flow.someday ?? []), index] }), `${group.name}: someday`);
    }
    case "skip": {
      if (flow.stage !== "group") return { flow, toast: "" };
      const index = arg !== undefined && arg !== "" ? Number(arg) : flow.group ?? 0;
      if (index !== (flow.group ?? 0)) return { flow, toast: "" };
      return save(advance({ ...flow, skipped: [...(flow.skipped ?? []), index] }), "");
    }
    case "end":
      return save({ ...flow, stage: "done" }, "Week set, sir.");
    default:
      return { flow, toast: "" };
  }
}

/** What Tony needs to know while the planning is on: the step, what it holds, and how his words move it. */
export function flowPrompt(flow: Flow): string {
  const groups = flow.groups ?? [];
  const step =
    flow.stage === "priorities"
      ? `Step 1, his priorities this week. Suggested: ${flow.suggestions.join("; ") || "none"}. What he names as a priority: week_goal add (week ${flow.week}). When he is done choosing: week_plan next.`
      : flow.stage === "left"
        ? `Step 2, last week's unfinished, to plan one by one: ${groups.map((group) => (group.ids.length > 1 ? `${group.name} (${group.ids.length} tasks)` : group.name)).join("; ") || "none"}. "Yes, let's plan": week_plan next. "Not now": week_plan end. Missed routines to their next time: week_plan routines.`
        : flow.stage === "group"
          ? `Step 3, planning ${(groups[flow.group ?? 0]?.ids.length ?? 0) > 1 ? `"${groups[flow.group ?? 0]?.name}" (tasks ${groups[flow.group ?? 0]?.ids.map((id) => `#${id}`).join(", ")}) as one sitting` : `"${groups[flow.group ?? 0]?.name}" (task #${groups[flow.group ?? 0]?.ids[0]})`}, ${(flow.group ?? 0) + 1} of ${groups.length}. A day and time he gives: week_plan place with at (YYYY-MM-DDTHH:MM). "Skip", "later", "not this week": week_plan skip. "Someday", "park it": week_plan someday. A task he says is done: complete_task.`
          : "The planning is finished.";
  return [
    "WEEK PLANNING is on: a card in the chat leads it step by step with buttons; he may answer in words instead (voice or typed).",
    "Your words go into the card as one line under it: say at most one short line (or nothing). Never list his tasks, groups or the week: the card shows them.",
    step,
    "\"Stop\", \"that's enough\", \"done planning\": week_plan end.",
    "The week as it stands:",
    flow.facts,
  ].join("\n");
}
