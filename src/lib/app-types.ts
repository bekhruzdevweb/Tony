/** Shapes shared by the app's server and its screens. No server code here. */
import type { Task } from "./tasks";

export type AppProject = { id: number; name: string; color: string; sort_order: number };
export type AppMessage = { id: number; role: "user" | "tony"; text: string; channel: "telegram" | "app"; created_at: string };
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

/** His spending (Tony 2.0), in so'm. */
export type AppMoney = {
  today: number;
  week: number;
  month: number;
  byCategory: { id: string; name: string; amount: number }[];
  recent: { id: number; amount: number; category: string; note: string | null; day: string }[];
};

export type AppState = {
  now: string;
  tasks: Task[];
  projects: AppProject[];
  memory: AppMemory[];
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
  settings: AppSettings;
  status: AppStatus;
};

export type AppResult = { ok: true; state: AppState; reply?: string } | { ok: false; error: string; state?: AppState };
