/**
 * Planning in the app's chat with Tony (phase 5, 17 Dec): "most of the features should be available in our chat
 * inside the mini app ... so that I only plan inside my app", on his phone too. The pure rules: which tasks each card
 * asks about, where a choice puts a task, Big 3 times that do not overlap, and Tony's words around the cards.
 * No database and no server code here: the screens use the time rules too.
 */
import type { AppBig3Option } from "./app-types";
import { formatTime, localDate } from "./time";
import { shiftDay } from "./week-rules";

/** The wrap-up asks about this many tasks at most; the Big 3 card offers this many. */
export const WRAPUP_MAX = 8;
export const BIG3_OPTIONS = 6;
/** A task with no length is planned as this long. */
export const DEFAULT_MINUTES = 30;
/** An any-time task's one check (tasks.ANYTIME_HOUR): a move keeps it any-time on its new day. */
const ANYTIME_CLOCK = "20:00";
/** Moved this many times or more, still open: it "kept moving" (the look back before a week). */
export const MOVER_MOVES = 3;

const OPEN = new Set(["inbox", "todo", "in_progress"]);

export type Plannable = {
  id: number;
  title: string;
  status: string;
  priority: number;
  due_at: string | null;
  kind?: string | null;
  repeat_rule?: string | null;
  habit?: boolean | null;
  anytime?: boolean | null;
  main_priority?: boolean | null;
  big3_on?: string | null;
  duration_minutes?: number | null;
  completed_at?: string | null;
  created_at?: string;
};

const isOpen = (task: Plannable) => OPEN.has(task.status);
const isPrayer = (task: Plannable) => task.kind === "prayer";
const dayOf = (iso: string) => localDate(new Date(iso));

// ── Today's wrap-up ─────────────────────────────────────────────────────

/**
 * The tasks the wrap-up asks about: his one-off tasks still open whose time has passed, today's first (by time),
 * then earlier days' (newest first). Prayers and routines come round on their own; one later tonight is left alone.
 */
export function wrapupTasks<T extends Plannable>(tasks: T[], now: Date): T[] {
  const today = localDate(now);
  return tasks
    .filter((task) => isOpen(task) && !isPrayer(task) && !task.repeat_rule && task.due_at !== null && Date.parse(task.due_at) <= now.getTime())
    .sort((a, b) => {
      const aToday = dayOf(a.due_at!) === today;
      const bToday = dayOf(b.due_at!) === today;
      if (aToday !== bToday) return aToday ? -1 : 1;
      return aToday ? a.due_at!.localeCompare(b.due_at!) : b.due_at!.localeCompare(a.due_at!);
    })
    .slice(0, WRAPUP_MAX);
}

/** The day so far, for the wrap-up's title ("Thursday: 5 of 8 done"): done today against done plus still open today. */
export function dayCount(tasks: Plannable[], now: Date): { done: number; total: number } {
  const today = localDate(now);
  const done = tasks.filter((task) => !isPrayer(task) && task.completed_at && dayOf(task.completed_at) === today && task.status !== "skipped" && task.status !== "dropped").length;
  const open = tasks.filter((task) => isOpen(task) && !isPrayer(task) && task.due_at && dayOf(task.due_at) === today).length;
  return { done, total: done + open };
}

/** The days "Another day" offers: the six after tomorrow. */
export const laterDays = (today: string): string[] => [2, 3, 4, 5, 6, 7].map((n) => shiftDay(today, n));

/**
 * Where a wrap-up choice puts a task: on that day at its own time of day (an any-time task stays any-time), or out.
 * "tomorrow", a later day (YYYY-MM-DD) or "drop"; anything else changes nothing.
 */
export function wrapupMove(task: Pick<Plannable, "due_at" | "anytime">, choice: string, today: string): { due_at: string } | { drop: true } | undefined {
  if (choice === "drop") return { drop: true };
  const day = choice === "tomorrow" ? shiftDay(today, 1) : /^\d{4}-\d{2}-\d{2}$/.test(choice) && choice > today ? choice : undefined;
  if (!day) return undefined;
  const clock = task.anytime || !task.due_at ? ANYTIME_CLOCK : formatTime(new Date(task.due_at));
  return { due_at: `${day}T${clock}` };
}

// ── Tomorrow's Big 3 ────────────────────────────────────────────────────

/**
 * What the Big 3 card offers for a day: the ones chosen already, then his main priority, urgent work due by then,
 * what is on that day, what is overdue, other urgent work, and (to fill the card) the newest inbox items.
 * Prayers, routines and habits are never one of the three.
 */
export function big3Candidates<T extends Plannable>(tasks: T[], day: string, now: Date): T[] {
  const chosen = tasks.filter((task) => task.big3_on === day && isOpen(task) && !isPrayer(task));
  // Urgent work first, as the card's words say (17 Dec: "2 urgent tasks … come first" stood over a list that began
  // with tomorrow's ordinary ones).
  const rank = (task: T): number => {
    const due = task.due_at ? dayOf(task.due_at) : null;
    const overdue = task.due_at !== null && Date.parse(task.due_at) <= now.getTime();
    if (task.main_priority) return 0;
    if (task.priority === 1 && (due === day || overdue)) return 1;
    if (task.priority === 1) return 2;
    if (due === day) return 3;
    if (overdue) return 4;
    if (due === null && task.status === "inbox") return task.priority <= 2 ? 5 : 6;
    return 9;
  };
  const others = tasks
    .filter((task) => isOpen(task) && !isPrayer(task) && !task.repeat_rule && !task.habit && task.big3_on !== day && rank(task) < 9)
    .sort((a, b) => rank(a) - rank(b) || (a.due_at ?? "~").localeCompare(b.due_at ?? "~") || (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id - a.id);
  const ranked = others.filter((task) => rank(task) < 5);
  // Inbox items only fill the card up.
  const fill = others.filter((task) => rank(task) >= 5).slice(0, Math.max(0, 4 - ranked.length));
  return [...chosen, ...ranked, ...fill].slice(0, Math.max(BIG3_OPTIONS, chosen.length));
}

/** Tony's reason for a time, as the card shows it: "You usually study around 09:00" (none for "the first free time"). */
export function hintOf(why: string | null | undefined): string | undefined {
  const text = (why ?? "").replace(/\*\*/g, "").trim();
  if (!text || /^the (first|nearest) free time$/i.test(text)) return undefined;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Each chosen task's time, in the order he chose them: one he set stays; one with its own time that day keeps it;
 * the rest take their best free time that does not overlap one already taken (then their own, then none).
 */
export function big3Times(options: AppBig3Option[], picks: number[], set: Record<number, string | null> = {}): Record<number, string | null> {
  const taken: { start: number; end: number }[] = [];
  const times: Record<number, string | null> = {};
  const lengthOf = (option: AppBig3Option) => (option.minutes || DEFAULT_MINUTES) * 60_000;
  const take = (option: AppBig3Option, at: string | null) => {
    times[option.id] = at;
    if (at) taken.push({ start: Date.parse(at), end: Date.parse(at) + lengthOf(option) });
  };
  const chosen = picks.map((id) => options.find((option) => option.id === id)).filter((option): option is AppBig3Option => Boolean(option));
  // His own choices and the tasks' own times first, so the others fit around them.
  for (const option of chosen) {
    if (option.id in set) take(option, set[option.id]);
    else if (option.fixed && option.at) take(option, option.at);
  }
  for (const option of chosen) {
    if (option.id in times) continue;
    const free = (option.slots ?? []).find((slot) => {
      const start = Date.parse(slot.at);
      return taken.every((other) => start + lengthOf(option) <= other.start || start >= other.end);
    });
    take(option, free?.at ?? option.at ?? null);
  }
  return times;
}

// ── The look back before a week ─────────────────────────────────────────

/** How many times each task was moved, from the game's move lines ("move:<task>:<when>"). */
export function moveCounts(keys: string[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const key of keys) {
    const id = Number(key.split(":")[1]);
    if (Number.isSafeInteger(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** What "Make it smaller" leaves of a task: half its length, at least 15 minutes, in 5-minute steps. */
export const smallerMinutes = (minutes: number) => Math.max(15, Math.round(minutes / 2 / 5) * 5);

// ── Tony's words ────────────────────────────────────────────────────────

const longDay = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00Z`));
const weekdayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(new Date(`${day}T12:00:00Z`));
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Above the wrap-up: "First, today. **3 tasks** are still open. Where does each go?" */
export function wrapupWords(items: { from?: string | null }[]): string {
  const earlier = items.filter((item) => item.from).length;
  const open = `**${count(items.length, "task")}** ${items.length === 1 ? "is" : "are"} still open`;
  if (earlier === 0) return `First, today. ${open}. Where does each go?`;
  if (earlier === items.length) return `First, what is left from earlier days: ${open}. Where does each go?`;
  return `First, today. ${open} (${earlier} from earlier days). Where does each go?`;
}

/** Above the Big 3: the day, why the first ones are first, and the ask. */
export function big3Words(day: string, options: Pick<AppBig3Option, "urgent" | "pick">[], afterWrapup: boolean): string {
  const lead = afterWrapup ? `Now tomorrow, **${longDay(day)}**.` : `Tomorrow is **${longDay(day)}**.`;
  if (options.length === 0) return `${lead} Nothing is open for it yet, sir: add a task first, then plan.`;
  const picked = options.filter((option) => option.pick).length;
  const urgent = options.filter((option) => option.urgent).length;
  const why =
    picked > 0
      ? `${picked} ${picked === 1 ? "is" : "are"} chosen already.`
      : urgent > 1
        ? `**${urgent} urgent** tasks are open, so they come first.`
        : urgent === 1
          ? "The urgent one comes first."
          : "";
  return `${[lead, why].filter(Boolean).join(" ")}\n\nPick your Big 3, sir: I gave each a free time.`;
}

/** His line once it is set: "Plan tomorrow: IELTS writing, Landing page, Shoot b-roll". */
export function planLine(titles: string[]): string {
  const short = (title: string) => {
    if (title.length <= 32) return title;
    const cut = title.slice(0, 32);
    const space = cut.lastIndexOf(" ");
    return `${(space > 16 ? cut.slice(0, space) : cut.slice(0, 31)).trimEnd()}…`;
  };
  return `Plan tomorrow: ${titles.map(short).join(", ")}`;
}

/** Tony's answer once tomorrow is set: each task in order with its time. */
export function doneWords(day: string, picks: { title: string; at: string | null }[]): string {
  const lines = picks.map((pick, index) => `${index + 1}. **${pick.title}** ${pick.at ? `at ${formatTime(new Date(pick.at))}` : "any time"}`);
  const timed = picks.filter((pick) => pick.at).length;
  const close = timed === picks.length ? "I will remind you before each." : timed > 0 ? "I will remind you before the timed ones." : "I will check on them in the evening.";
  return `Done, sir. ${weekdayName(day)}:\n\n${lines.join("\n")}\n\n${close}`;
}

/** The streak's line under the done card: "4 nights in a row". */
export const nightsLine = (nights: number) => (nights > 0 ? `${count(nights, "night")} in a row` : undefined);
