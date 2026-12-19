/** Shapes shared by the app's server and its screens. No server code here. */
import type { Task } from "./tasks";

export type AppProject = { id: number; name: string; color: string; sort_order: number };
export type AppMessage = { id: number; role: "user" | "tony"; text: string; channel: "telegram" | "app"; created_at: string; card?: AppChatCard; voice?: { seconds: number } };

/**
 * What Telegram cannot show, in the app's chat with Tony (phase 5, 17 Dec: "most of the features should be
 * available in our chat inside the mini app ... so that I only plan inside my app"): a card under Tony's words.
 */
export type AppChatCard = (
  /**
   * Tomorrow's Big 3 to pick from: what is open, urgent or due. Each keeps a time: its own, or the free times Tony
   * found where his habits and routine put that kind of work (`slots`, best first, each with its reason).
   */
  | { kind: "big3"; day: string; options: AppBig3Option[]; points: number; streak: number }
  /**
   * The day's wrap-up before planning tomorrow: each unfinished task to tomorrow, another day (`days`), or dropped,
   * his say. `chosen`: "tomorrow", a day (YYYY-MM-DD) or "drop".
   */
  | { kind: "wrapup"; day: string; done: number; total: number; days: string[]; items: { id: number; title: string; minutes: number; from?: string | null; chosen?: string | null }[] }
  /**
   * The look back before planning a week: planned against done, each category's points, and what kept moving (three
   * moves or more). A mover's `chosen`: "keep", "smaller" or "drop".
   */
  | { kind: "review"; week: string; done: number; planned: number; won: number; lost: number; categories: { id: string; name: string; points: number }[]; movers: { id: number; title: string; moves: number; minutes?: number; chosen?: string | null }[] }
  /** The week's priorities: Tony's suggestions (and why) and his own, up to three. */
  | { kind: "priorities"; week: string; options: { title: string; picked: boolean; why?: string }[] }
  /** Last week's unfinished, each to a free time (`times`, ISO), someday or dropped; `chosen` is one of those. */
  | { kind: "unfinished"; week: string; items: { id: number; title: string; minutes: number; urgent?: boolean; times: string[]; chosen?: string | null; clash?: string | null }[] }
  /** The week as it stands: each day's load and what is on it; Finish sets it (by Monday 12:00, +80). */
  | { kind: "week"; week: string; days: { day: string; minutes: number; items: { title: string; at: string; urgent?: boolean }[] }[]; points: number; finished?: boolean }
  /** A plan made: what it earned and the streak it keeps. */
  | { kind: "done"; title: string; detail: string; points: string; streak?: string }
) & {
  /** Answered: his choices are kept on it and its buttons are gone. */
  sealed?: boolean;
};

/** One task offered for tomorrow's Big 3. `pick`: its place once chosen (1 to 3); `at`: its time, when it has one. */
export type AppBig3Option = {
  id: number;
  title: string;
  minutes?: number | null;
  area?: string | null;
  urgent?: boolean;
  pick?: number;
  at?: string | null;
  hint?: string | null;
  /** It already has its own time that day: kept unless he changes it. */
  fixed?: boolean;
  /** Free times that day for the whole of it, best first, each with why it suits him. */
  slots?: { at: string; why?: string | null }[];
};
export type AppMemory = { id: number; fact: string; created_at: string; layer?: "week" | "month" | "always"; goal?: boolean; confirmed_at?: string; mentions?: number };

export type AppSettings = {
  brief_morning: string;
  brief_evening: string;
  quiet_start: string;
  quiet_end: string;
  persistent_schedule: number[];
};

export type AppStatus = {
  telegram: boolean;
  database: boolean;
  brain: boolean;
  clock: boolean;
  lastTick: string | null;
  model: string;
  voiceModel: string;
  botUsername: string | null;
};

/** A schedule Tony proposed, with his reasons. */
export type AppPlan = {
  id: number;
  scope: "day" | "week";
  day: string;
  items: { task_id: number; title: string; at: string; why: string }[];
  left_out: { task_id: number; title: string; why: string }[];
  why: string;
  planned_by: "model" | "rules";
  status: "proposed" | "applied" | "dismissed";
  created_at: string;
};

/** A photo or file attached to a task. `url` is a temporary link to the stored copy, when there is one. */
export type AppMedia = {
  id: number;
  task_id: number;
  kind: "photo" | "video" | "document" | "voice" | "audio" | "animation" | "video_note";
  url: string | null;
  caption: string | null;
  description: string | null;
  note: string | null;
};

/** One part of a task (a subtask). */
export type AppSubtask = { id: number; task_id: number; title: string; done: boolean; position: number };

/** How one day went for a habit (see habits.ts). */
export type AppDayState = "done" | "skipped" | "missed" | "due" | "off" | "ahead";

/** A habit with its run, from the log (Phase H). */
export type AppHabit = {
  task_id: number;
  title: string;
  /** Its time, HH:MM, when it has one. */
  at: string | null;
  rule: "daily" | "weekdays" | "weekly" | null;
  streak: number;
  best: number;
  dueToday: boolean;
  doneToday: boolean;
  /** "🔥 3 days in a row: keep it going". */
  line: string;
  /** The last 14 days, oldest first. */
  recent: { day: string; state: AppDayState }[];
};

/** A plan's sessions this week (Monday to today): "IELTS 2/3". */
export type AppPlanProgress = { name: string; done: number; due: number; skipped: number; sessions: number };

/** The game (Tony 2.0): his level, today's points, the categories, the week by day and the latest lines. */
export type AppGame = {
  level: number;
  xp: number;
  /** Points into the level and what the level costs; `below` is what a bad day took from under its floor. */
  into: number;
  of: number;
  below: number;
  today: number;
  yesterday: number | null;
  rings: number;
  nextRing: number | null;
  /** Which picture of the core (public/core/stage-N.png). */
  stage: number;
  /** The nightly "Plan tomorrow" (17 Dec): when it comes up ("21:00"), and the nights in a row it was done. */
  planAt?: string;
  planStreak?: number;
  /** Tomorrow's Big 3 chosen already: tonight's planning is done. */
  tomorrowPlanned?: boolean;
  /** Day of the season, 1 to 84, and its number. */
  seasonDay: number;
  season: number;
  categories: { id: string; name: string; level: number; into: number; of: number; week: number }[];
  /** Points each day of this week, Monday first. */
  week: { day: string; points: number }[];
  recent: { points: number; category: string; reason: string; at: string }[];
  /** What each task ticked today earned (its points and a main priority's bonus). */
  earned: { taskId: number; points: number }[];
  start: string;
  /** When the game began: the inbox rule counts an item's days from here at the earliest. */
  startedAt: string;
};

/** One week of the game, for Growth (Tony 2.0, phase 3): what each category won and lost, every line, and the season. */
export type AppGrowth = {
  monday: string;
  won: number;
  lost: number;
  categories: { id: string; won: number; lost: number }[];
  events: { points: number; category: string; reason: string; at: string }[];
  /** The season (his 12-week year): its number, today's day in it, and each of its 12 weeks' points. */
  season: { number: number; day: number; start: string; weeks: { monday: string; points: number }[] } | null;
};

/**
 * Planning the week in the app (Tony 2.0, phase 4), in step with the Telegram card: the week being planned, its
 * priorities, last week's unfinished with a time (or not) for each, a clash Tony found, and the week's load.
 */
export type AppWeekPlan = {
  /** The Monday of the week being planned. */
  week: string;
  goals: { id: number; title: string; done: boolean }[];
  /** Priorities he might pick: last week's unfinished ones, overdue work, the 12-week goals. */
  suggestions: string[];
  /** Last week's unfinished, in the planning's order. */
  items: { id: number; title: string; minutes: number; urgent: boolean; at: string | null; state: "open" | "planned" | "someday" | "skipped" | "done" }[];
  /** Missed routines (they come round anyway), until moved on. */
  routines: number;
  clash: { id: number; with: string; at: string; urgent: boolean; free?: string } | null;
  /** Minutes planned on each day of the week, Monday first. */
  load: { day: string; minutes: number }[];
  /** The week is set (the game's +80 counted, or the planning finished). */
  finished: boolean;
  /** Monday 12:00 of the week: finished by then, +80 Discipline. */
  deadline: string;
  /** A card in the Telegram chat shows the same planning. */
  onTelegram: boolean;
};

/** His spending (Tony 2.0), in so'm. */
export type AppMoney = {
  today: number;
  week: number;
  month: number;
  byCategory: { id: string; name: string; amount: number }[];
  /** This month's expenses, newest first (`at`: when he logged it). */
  recent: { id: number; amount: number; category: string; note: string | null; day: string; at?: string }[];
  /** His monthly budget and each category's limit, in so'm; null until he sets one (phase 6). */
  budget?: { month: number; limits: Record<string, number> } | null;
  /** This month's spending, day by day. */
  days?: { day: string; amount: number }[];
  /** This week's spending by category. */
  weekByCategory?: { id: string; amount: number }[];
  /** What he had spent last month by the same day of the month. */
  lastMonthToDate?: number | null;
  /** Last month's spending added up day by day (index 0 is the 1st), for the pace chart's grey line. */
  lastMonthCumulative?: number[];
  /** Money that comes round (salary day, fixed bills): still to come this month and in the week ahead; Confirm logs it. */
  expected?: { id: string; earned: boolean; note: string; amount: number; day: string; group: string }[];
  /** What he means to keep of what comes in (a share), and the Finance points for keeping it by the month's end. */
  goal?: { keep: number; points: number };
  /** What he buys again and again (the same words, its usual amount), for one-tap logging. */
  frequent?: { note: string; amount: number; category: string }[];
  /** What came in (17 Dec): this month and week, by source, the latest, what repeats, and last month's whole. */
  income?: {
    month: number;
    week: number;
    bySource: { id: string; amount: number }[];
    weekBySource?: { id: string; amount: number }[];
    recent: { id: number; amount: number; source: string; note: string | null; day: string; at?: string }[];
    frequent?: { note: string; amount: number; source: string }[];
    lastMonth?: { earned: number; spent: number } | null;
  };
};

/** A line of the fix list (19 Dec): a mistake in Tony's code, open until a fix ships. */
export type AppFix = { id: number; summary: string; his: string | null; tony: string | null; at: string; status: "open" | "fixed"; fixedAt: string | null };

export type AppState = {
  now: string;
  tasks: Task[];
  projects: AppProject[];
  memory: AppMemory[];
  /** The fix list: open mistakes first, then the last few fixed. */
  fixes?: AppFix[];
  messages: AppMessage[];
  plans: AppPlan[];
  media: AppMedia[];
  /** Tasks' parts, ordered. */
  subtasks: AppSubtask[];
  /** His habits and their runs (Phase H). */
  habits: AppHabit[];
  /** His plans' progress this week. */
  progress: AppPlanProgress[];
  /** The outcomes he chose for this week and the next (Phase P). Missing in an old cached state. */
  weekGoals?: { id: number; week_start: string; title: string; done: boolean; project_id: number | null }[];
  /** His 12-week year (Phase T); null before he starts it. Missing in an old cached state. */
  cycle?: { start_on: string; day: number; left: number; week: number; state: "ahead" | "running" | "over"; startsIn: number; ends: string; goals: { id: number; title: string; done: boolean }[] } | null;
  /** The game; null before it starts, missing in an old cached state. */
  game?: AppGame | null;
  /** This month's spending; null before migration 0038. */
  money?: AppMoney | null;
  /** The week's planning (phase 4); null when there is nothing to show. */
  weekPlan?: AppWeekPlan | null;
  settings: AppSettings;
  status: AppStatus;
};

export type AppResult = { ok: true; state: AppState; reply?: string; /** Free times for a task (plan_times). */ times?: string[] } | { ok: false; error: string; state?: AppState };
