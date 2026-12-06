/**
 * The 12-week year (Phase T, 7 Dec): one cycle of 84 days with up to three goals, and the days left in it.
 * Pure, so it is tested without a database.
 */
export const CYCLE_DAYS = 84;
export const MAX_CYCLE_GOALS = 3;
const DAY_MS = 24 * 60 * 60_000;
const asDate = (day: string) => new Date(`${day}T12:00:00Z`).getTime();

export type CycleStatus = {
  /** 1..84 while it runs; 0 before it starts. */
  day: number;
  /** Days left, today included; 0 once it is over. */
  left: number;
  /** 1..12 */
  week: number;
  state: "ahead" | "running" | "over";
  /** Days until it starts, when ahead. */
  startsIn: number;
  ends: string;
};

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function cycleStatus(startOn: string, today: string): CycleStatus {
  const since = Math.round((asDate(today) - asDate(startOn)) / DAY_MS);
  const ends = iso(asDate(startOn) + (CYCLE_DAYS - 1) * DAY_MS);
  if (since < 0) return { day: 0, left: CYCLE_DAYS, week: 0, state: "ahead", startsIn: -since, ends };
  if (since >= CYCLE_DAYS) return { day: CYCLE_DAYS, left: 0, week: 12, state: "over", startsIn: 0, ends };
  return { day: since + 1, left: CYCLE_DAYS - since, week: Math.floor(since / 7) + 1, state: "running", startsIn: 0, ends };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "47 days left (week 7 of 12)", "starts in 3 days", "finished". */
export function cycleHeadline(status: CycleStatus): string {
  if (status.state === "ahead") return `starts in ${plural(status.startsIn, "day")}`;
  if (status.state === "over") return "the 12 weeks are over";
  return `${plural(status.left, "day")} left (week ${status.week} of 12)`;
}

export type CycleGoalLine = { id: number; title: string; done: boolean };

/** The morning line: the days left and the goals, e.g. "🎯 47 days left (week 7 of 12) · ☐ Launch the app · ☑ Read 6 books". */
export function cycleMorning(status: CycleStatus, goals: CycleGoalLine[]): string {
  const list = goals.map((goal) => `${goal.done ? "☑" : "☐"} ${goal.title}`).join(" · ");
  return `🎯 12-week year: ${cycleHeadline(status)}${list ? `\n${list}` : ""}`;
}

/** For Tony's prompt: ids so he can tick and remove them, the days left, and what to do when there is none. */
export function cyclePrompt(startOn: string | undefined, goals: CycleGoalLine[], today: string): string {
  if (!startOn) return "His 12-week year: not started. If he talks about big goals for the next three months, offer to start it (cycle: start, then add up to three measurable goals).";
  const status = cycleStatus(startOn, today);
  const list = goals.length ? goals.map((goal) => `#c${goal.id} ${goal.done ? "☑" : "☐"} ${goal.title}`).join(" · ") : "no goals yet: help him choose up to three measurable ones";
  return `His 12-week year (day ${status.day} of ${CYCLE_DAYS}, ${cycleHeadline(status)}): ${list}`;
}
