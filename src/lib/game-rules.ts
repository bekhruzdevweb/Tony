/**
 * Tony 2.0's game, as plain rules (phase 1, 16 Dec): seven categories, points for what he does and loses for what
 * he skips or ignores, one overall level from 1 to 100 and a level per category. Pure and tested; game.ts reads
 * and writes the database. These are the starting numbers: they run for a week, then get tuned.
 */

export const CATEGORIES = ["discipline", "body", "mind", "work", "finance", "sleep", "faith"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
  discipline: "Discipline",
  body: "Body",
  mind: "Mind",
  work: "Work",
  finance: "Finance",
  sleep: "Sleep",
  faith: "Faith",
};

export const isCategory = (value: unknown): value is Category => typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);

/** The game's own state, kept in settings.game (migration 0038). */
export type GameState = {
  /** The local day Season 1 began: the day the game went live. */
  start: string;
  /** The moment it went live: nothing from before counts against him. */
  started_at: string;
  /** The highest overall level reached; it never drops. */
  level: number;
  /** The category levels last told, so a fall is announced once. */
  levels?: Partial<Record<Category, number>>;
  /** His sleep targets, when he sets others than 23:30 and 07:00. */
  bed?: string;
  up?: string;
};

// ── Levels ──────────────────────────────────────────────────────────────

export const MAX_LEVEL = 100;

/**
 * The points it takes in all to reach a level (level 1 is 0). Early levels come fast, later ones slowly: with
 * strong days (about 350 points) level 10 comes in a week, 50 in about four months and 100 in under two years.
 */
export function xpAt(level: number): number {
  const n = Math.max(0, Math.min(MAX_LEVEL, Math.floor(level)) - 1);
  return Math.round(230 * n + 1.24 * n ** 2.6);
}

/** A category's level runs on the same curve at a fifth of the size: one part of his life, not all of it. */
export const CATEGORY_SCALE = 5;

/** The level a total reaches. */
export function levelFor(xp: number, scale = 1): number {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpAt(level + 1) / scale) level++;
  return level;
}

/** Where a total stands in a level: points into it, what the level costs, and how far below its floor it has fallen. */
export function progressIn(xp: number, level: number, scale = 1): { into: number; of: number; below: number } {
  const floor = xpAt(level) / scale;
  const next = level >= MAX_LEVEL ? floor : xpAt(level + 1) / scale;
  return { into: Math.max(0, Math.round(xp - floor)), of: Math.round(next - floor), below: Math.max(0, Math.round(floor - xp)) };
}

/**
 * His overall level never goes backwards: losses still count, but they show as points below the floor of the level
 * he reached (the core dims) until he earns them back. Category levels can drop.
 */
export const overallLevel = (xp: number, reached: number) => Math.max(levelFor(xp), Math.min(MAX_LEVEL, Math.max(1, Math.floor(reached || 1))));

/** The core earns a ring at each of these levels. */
export const RINGS = [10, 30, 60] as const;
export const ringsAt = (level: number) => RINGS.filter((ring) => level >= ring).length;
export const RING_NAMES = ["first", "second", "third"] as const;

// ── What a task belongs to ──────────────────────────────────────────────

/** His life areas (projects) and the category each feeds. Self-growth counts in Mind, health in Body. */
const AREA_CATEGORY: [RegExp, Category][] = [
  [/prayer|faith|namoz/i, "faith"],
  [/health|fitness|sport|gym|workout|body/i, "body"],
  [/ielts|personal development|self.?growth|learning|study|reading|mind/i, "mind"],
  [/content|teaching|business|work|career|clients?/i, "work"],
  [/finance|money|budget/i, "finance"],
  [/sleep/i, "sleep"],
];

/** Words in a title (or his tags) when the task has no area that says. */
const WORD_CATEGORY: [RegExp, Category][] = [
  [/\b(work ?outs?|gym|stretch\w*|running|run|walk(ing)?|push-?ups?|pull-?ups?|exercises?|training|yoga|rehab|physio\w*|doctor|dentist|vitamins?|upper [ab]\b|lower [ab]\b|cardio|steps)\b/i, "body"],
  [/\b(pray(er|ers|ing)?|quran|namoz|mosque)\b/i, "faith"],
  [/\b(budget|expenses?|bank|pay(ment)?s?|invoices?|salary|savings?|taxes|tax)\b/i, "finance"],
  [/\b(sleep|bed ?time)\b/i, "sleep"],
  [/\b(ielts|read(ing)?|books?|study(ing)?|learn(ing)?|essays?|vocabulary|podcasts?|masterclass|lecture|grammar practice)\b|^watch\b/i, "mind"],
  [/\b(reels?|posts?|posting|stor(y|ies)|instagram|telegram|threads|content|scripts?|shoot(ing)?|film(ing)?|edit(ing)?|b-?roll|youtube|ads?|channels?|class(es)?|teach(ing)?|students?|lessons?|launch|clients?|business|website|app|speaking club|carousel|lead magnet)\b/i, "work"],
];

/** The category a task feeds: prayers Faith, then its area, then the words in it; plain errands are Discipline. */
export function categoryOf(task: { title: string; kind?: string | null; tags?: string[] | null }, area?: string | null): Category {
  if (task.kind === "prayer") return "faith";
  if (area) for (const [pattern, category] of AREA_CATEGORY) if (pattern.test(area)) return category;
  const words = `${task.title} ${(task.tags ?? []).join(" ")}`;
  for (const [pattern, category] of WORD_CATEGORY) if (pattern.test(words)) return category;
  return "discipline";
}

// ── Points ──────────────────────────────────────────────────────────────

/** Every number of the Strict rules, in one place to tune after the first week. */
export const POINTS = {
  /** Tomorrow planned (its Big 3 chosen, `planMin` of them) by 23:00 the night before, or not. */
  plan: 20,
  noPlan: -40,
  planMin: 3,
  /** A clean day: every task due that day done, with at least `cleanMin` of them. */
  clean: 30,
  cleanMin: 3,
  /** His main priority done (Discipline). */
  main: 25,
  /** The weekly plan done by Monday 12:00, or not. */
  week: 80,
  noWeek: -150,
  /** Each prayer marked before the next one starts; all five; one not marked. */
  prayer: 10,
  allPrayers: 20,
  prayerMiss: -15,
  /** In bed and up on time; every half hour late; no tap at all; the most one tap can lose. */
  sleepOnTime: 15,
  sleepLateStep: -10,
  sleepNoTap: -10,
  sleepWorst: -40,
  /** Spending logged that day; two days without. */
  spend: 5,
  noSpend: -10,
  /** A category with nothing done for three days, every day until he acts in it. */
  idle: -20,
  idleDays: 3,
  /** On top of a missed task's own points. */
  missDiscipline: -10,
  /** A task moved a second time or more, or more than `moveGrace` minutes after its time. */
  move: -5,
  moveGrace: 10,
  /** A reminder left unanswered this long. */
  unanswered: -5,
  unansweredMinutes: 120,
  /**
   * His rule (17 Dec, "if I put a lot of stuff to the inbox and don't do any of them, it also downgrades my level"):
   * each inbox item left undone more than `inboxDays` days costs this every night, at most `inboxWorst` a night.
   */
  inboxStale: -5,
  inboxDays: 3,
  inboxWorst: -25,
} as const;

/**
 * The inbox items that cost points tonight: still in the inbox (not done, not given a day, not deleted) more than
 * `inboxDays` days, counted from when the game began, so what was there before had its three days too.
 */
export function staleInbox<T extends { status: string; created_at: string }>(tasks: T[], startedAt: string, now: Date): T[] {
  const limit = now.getTime() - POINTS.inboxDays * 24 * 60 * 60_000;
  const from = Date.parse(startedAt);
  return tasks.filter((task) => task.status === "inbox" && Math.max(Date.parse(task.created_at), Number.isFinite(from) ? from : 0) <= limit);
}

/** What a night's stale inbox costs: five a piece, never more than the worst. */
export const inboxPoints = (count: number) => (count > 0 ? Math.max(POINTS.inboxWorst, count * POINTS.inboxStale) : 0);

/** The categories the three-day rule watches; the others have rules of their own every day. */
export const IDLE_CATEGORIES: Category[] = ["body", "mind", "work"];

/** A task added and ticked within this many minutes earns at most `QUICK_CAP`. */
export const QUICK_MINUTES = 10;
export const QUICK_CAP = 5;
/** After this many points in one category in a day, further points count at a quarter. */
export const DAILY_CAP = 300;
/** A tap counts as on time this many minutes after the target. */
export const SLEEP_GRACE = 10;
/** His targets until he sets others. */
export const BED_TARGET = "23:30";
export const UP_TARGET = "07:00";

/** A task's points by its length: 10 for 15 minutes up to 60 for two hours or more. No length: as for 30 minutes. */
export function basePoints(minutes: number | null | undefined, anytime?: boolean | null): number {
  if (anytime && !minutes) return 10;
  const m = minutes && minutes > 0 ? minutes : 30;
  if (m <= 15) return 10;
  if (m <= 30) return 15;
  if (m <= 45) return 20;
  if (m <= 60) return 30;
  if (m <= 90) return 40;
  if (m < 120) return 50;
  return 60;
}

/** Urgent ×1.5, important ×1.2. */
export const priorityFactor = (priority: number | null | undefined) => (priority === 1 ? 1.5 : priority === 2 || priority === 3 ? 1.2 : 1);

/** Days in a row in a category: ×1.1 from 3, ×1.25 from 7, ×1.5 from 21. */
export const streakFactor = (days: number) => (days >= 21 ? 1.5 : days >= 7 ? 1.25 : days >= 3 ? 1.1 : 1);

/** What a task is worth: its length and priority, a streak's bonus, half when done on a later day, little when added just now. */
export function taskPoints(input: { minutes?: number | null; anytime?: boolean | null; priority?: number | null; lateDays?: number; streak?: number; quick?: boolean }): number {
  let points = basePoints(input.minutes, input.anytime) * priorityFactor(input.priority) * streakFactor(input.streak ?? 0);
  if ((input.lateDays ?? 0) > 0) points /= 2;
  const rounded = Math.round(points);
  return input.quick ? Math.min(rounded, QUICK_CAP) : rounded;
}

/** What a task would have earned: lost in full when it is missed or skipped. */
export const missedPoints = (task: { duration_minutes?: number | null; anytime?: boolean | null; priority?: number | null }) =>
  -taskPoints({ minutes: task.duration_minutes, anytime: task.anytime, priority: task.priority });

/** The day's cap: what crosses 300 in one category counts at a quarter. Losses are never capped. */
export function capped(points: number, earnedToday: number): number {
  if (points <= 0) return points;
  const full = Math.max(0, Math.min(points, DAILY_CAP - Math.max(0, earnedToday)));
  return full + Math.round((points - full) / 4);
}

/** Days in a row with something done in a category, ending yesterday (today's first one keeps the run going). */
export function streakDays(activeDays: Iterable<string>, today: string): number {
  const days = new Set(activeDays);
  let run = 0;
  let day = addDays(today, -1);
  while (days.has(day)) {
    run++;
    day = addDays(day, -1);
  }
  return run;
}

// ── Sleep ───────────────────────────────────────────────────────────────

const minutesOf = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Minutes late against a target: a bedtime tap after midnight counts as the same night. Early is negative. */
export function lateBy(kind: "bed" | "up", tapMinute: number, target: string): number {
  const goal = minutesOf(target);
  let at = tapMinute;
  if (kind === "bed" && at < 12 * 60 && goal >= 12 * 60) at += 24 * 60;
  return at - goal;
}

/** A tap's points: on time +15, a little late nothing, then −10 for each half hour (at most −40). */
export function sleepPoints(late: number): number {
  if (late <= SLEEP_GRACE) return POINTS.sleepOnTime;
  if (late < 30) return 0;
  return Math.max(POINTS.sleepWorst, POINTS.sleepLateStep * Math.floor(late / 30));
}

// ── Days ────────────────────────────────────────────────────────────────

/** A YYYY-MM-DD day moved by whole days. */
export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Whole days from one YYYY-MM-DD to another. */
export const daysBetween = (from: string, to: string) => Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000);

/** The Monday of a day's week. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, weekday === 0 ? -6 : 1 - weekday);
}

/** The week a planning session is for: on Saturday or Sunday the coming one, otherwise this one. */
export function plannedWeek(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return weekday === 6 || weekday === 0 ? mondayOf(addDays(day, 7)) : mondayOf(day);
}

export const weekdayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(new Date(`${day}T12:00:00Z`));
export const shortDayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00Z`)).replace(",", "");

// ── Words ───────────────────────────────────────────────────────────────

/** "+17", "−40" (a real minus sign), "0". */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");

/** "+17 Mind". */
export const pointsLabel = (points: number, category: Category) => `${signed(points)} ${CATEGORY_NAMES[category]}`;

export type GameEvent = { key: string; day: string; category: Category; points: number; reason: string; task_id?: number | null; created_at?: string };
export type Totals = Record<Category, number>;

export const emptyTotals = (): Totals => Object.fromEntries(CATEGORIES.map((category) => [category, 0])) as Totals;
export const totalOf = (totals: Totals) => CATEGORIES.reduce((sum, category) => sum + (totals[category] ?? 0), 0);

export function sumEvents(events: Pick<GameEvent, "category" | "points">[]): Totals {
  const totals = emptyTotals();
  for (const event of events) if (isCategory(event.category)) totals[event.category] += event.points;
  return totals;
}

/** "Level 4 · 120/248 XP to Level 5", or, after a bad day, the points to win back first. */
export function levelLine(xp: number, reached: number): string {
  const level = overallLevel(xp, reached);
  const { into, of, below } = progressIn(xp, level);
  if (below > 0) return `Level ${level} · ${below} XP to win back`;
  if (level >= MAX_LEVEL) return `Level ${level} · the top`;
  return `Level ${level} · ${into}/${of} XP to Level ${level + 1}`;
}

/** A bar of ▰ and ▱, like the board's. */
export function meter(part: number, whole: number, cells = 10): string {
  const filled = whole <= 0 ? 0 : Math.max(0, Math.min(cells, Math.round((part / whole) * cells)));
  return `${"▰".repeat(filled)}${"▱".repeat(cells - filled)}`;
}

/** The level as the board shows it: "Level 4", a bar, "120/248 XP · today +40" (or the points to win back). */
export function levelParts(xp: number, reached: number, today: number): { label: string; bar: string; text: string } {
  const level = overallLevel(xp, reached);
  const { into, of, below } = progressIn(xp, level);
  const where = below > 0 ? `${below} XP to win back` : level >= MAX_LEVEL ? "the top" : `${into}/${of} XP`;
  return { label: `Level ${level}`, bar: meter(below > 0 ? 0 : into, of), text: `${where} · today ${signed(today)}` };
}

/** The picture of the core for a level: its rings so far (pictures in public/core). */
export const coreStage = (level: number) => (level >= 100 ? 100 : level >= 60 ? 60 : level >= 30 ? 30 : level >= 10 ? 10 : 1);

/** The categories that moved, in order: "Discipline +20 · Mind +40 · Faith −15". */
export function categoryLine(totals: Totals): string {
  return CATEGORIES.filter((category) => totals[category] !== 0)
    .map((category) => `${CATEGORY_NAMES[category]} ${signed(totals[category])}`)
    .join(" · ");
}

/**
 * The night report (23:00): the day's total, the level, each category's change, every loss with its reason, the
 * categories that rose or fell a level, and whether tomorrow is planned. Markdown-ish plain lines for HTML.
 */
export function nightReport(input: {
  day: string;
  events: GameEvent[];
  xp: number;
  reached: number;
  levelsBefore: Totals;
  levelsNow: Totals;
}): { title: string; lines: string[]; losses: string[]; gains: string[] } {
  const counted = input.events.filter((event) => event.points !== 0);
  const total = counted.reduce((sum, event) => sum + event.points, 0);
  const title = `${shortDayName(input.day)} · ${signed(total)} XP`;
  const moved = categoryLine(sumEvents(counted));
  const levelChanges = CATEGORIES.filter((category) => input.levelsNow[category] !== input.levelsBefore[category]).map(
    (category) => `${CATEGORY_NAMES[category]} ${input.levelsBefore[category]} → ${input.levelsNow[category]}`,
  );
  const losses = counted
    .filter((event) => event.points < 0)
    .sort((a, b) => a.points - b.points)
    .map((event) => `${pointsLabel(event.points, event.category)} · ${event.reason}`);
  const gains = counted
    .filter((event) => event.points > 0)
    .sort((a, b) => b.points - a.points)
    .map((event) => `${pointsLabel(event.points, event.category)} · ${event.reason}`);
  const lines = [levelLine(input.xp, input.reached), moved || "Nothing gained or lost yet.", ...(levelChanges.length ? [levelChanges.join(" · ")] : [])];
  return { title, lines, losses, gains };
}

/** /level: the level, the rings, each category with its level and the week's change, and the latest lines of his log. */
export function statusView(input: { xp: number; reached: number; totals: Totals; week: Totals; today: number; recent: GameEvent[]; start: string; day: string; season?: { season: number; day: number } }): { title: string; lines: string[]; categories: string[]; log: string[] } {
  const level = overallLevel(input.xp, input.reached);
  const rings = ringsAt(level);
  const next = RINGS.find((ring) => level < ring);
  const seasonDay = Math.max(1, daysBetween(input.start, input.day) + 1);
  const season = input.season ?? { season: Math.floor((seasonDay - 1) / 84) + 1, day: ((seasonDay - 1) % 84) + 1 };
  const lines = [
    levelLine(input.xp, input.reached),
    `Today ${signed(input.today)} XP · Season ${season.season}, day ${season.day} of 84`,
    rings === 0 ? `No ring yet: the first comes at Level ${RINGS[0]}` : `${rings} ring${rings > 1 ? "s" : ""}${next ? ` · the next at Level ${next}` : " · all three earned"}`,
  ];
  const categories = CATEGORIES.map((category) => {
    const catLevel = levelFor(input.totals[category], CATEGORY_SCALE);
    const week = input.week[category];
    return `${CATEGORY_NAMES[category]} · Level ${catLevel}${week !== 0 ? ` · ${signed(week)} this week` : ""}`;
  });
  const log = input.recent.filter((event) => event.points !== 0).map((event) => `${pointsLabel(event.points, event.category)} · ${event.reason}`);
  return { title: `Level ${level}`, lines, categories, log };
}

/** Category levels from category totals. */
export function categoryLevels(totals: Totals): Totals {
  return Object.fromEntries(CATEGORIES.map((category) => [category, levelFor(totals[category], CATEGORY_SCALE)])) as Totals;
}

// ── Money ───────────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES = ["food", "transport", "content", "family", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_NAMES: Record<ExpenseCategory, string> = { food: "Food", transport: "Transport", content: "Content and ads", family: "Family", other: "Other" };

/** "45,000 so'm". */
export const som = (amount: number) => `${Math.round(amount).toLocaleString("en-US")} so'm`;

/** An amount as he says it: "45k", "45 000", "1.2m", "1,2 mln", "300 ming", "45000". Undefined when it is not one. */
export function parseAmount(text: string | number): number | undefined {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 ? Math.round(text) : undefined;
  const match = /(\d[\d\s,.]*)\s*(k|ming|thousand|тыс\w*|m|mln|million|mil|млн)?\b/i.exec(text.trim());
  if (!match) return undefined;
  let digits = match[1].replace(/\s/g, "");
  const unit = (match[2] ?? "").toLowerCase();
  // "1,2" and "1.2" before a unit are decimals; "45,000" and "45.000" without one are thousands.
  if (unit) digits = digits.replace(",", ".");
  else digits = digits.replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".");
  const value = Number(digits);
  if (!Number.isFinite(value)) return undefined;
  const factor = /^(k|ming|thousand|тыс)/.test(unit) ? 1_000 : /^(m|mln|million|mil|млн)/.test(unit) ? 1_000_000 : 1;
  return Math.round(value * factor);
}
