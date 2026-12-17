import { describe, expect, it } from "vitest";
import * as R from "../src/lib/game-rules";
import {
  addDays,
  basePoints,
  capped,
  categoryOf,
  categoryLevels,
  CATEGORY_SCALE,
  emptyTotals,
  lateBy,
  levelFor,
  levelLine,
  missedPoints,
  mondayOf,
  nightReport,
  overallLevel,
  parseAmount,
  plannedWeek,
  progressIn,
  ringsAt,
  signed,
  sleepPoints,
  som,
  statusView,
  streakDays,
  sumEvents,
  taskPoints,
  xpAt,
  type GameEvent,
} from "../src/lib/game-rules";

describe("levels", () => {
  it("climbs fast early and slowly later, about as the plan says", () => {
    const strongDay = 350;
    expect(levelFor(0)).toBe(1);
    expect(levelFor(strongDay)).toBeGreaterThanOrEqual(2);
    // About a week of strong days to Level 10, about four months to 50, under two years to 100.
    expect(levelFor(7 * strongDay)).toBe(10);
    expect(levelFor(120 * strongDay)).toBeGreaterThanOrEqual(49);
    expect(levelFor(125 * strongDay)).toBeGreaterThanOrEqual(50);
    expect(levelFor(610 * strongDay)).toBeLessThan(100);
    expect(levelFor(730 * strongDay)).toBe(100);
    for (let level = 1; level < 100; level++) expect(xpAt(level + 1)).toBeGreaterThan(xpAt(level));
  });

  it("knows where a total stands in a level", () => {
    const level = levelFor(1000);
    const { into, of, below } = progressIn(1000, level);
    expect(into).toBe(1000 - xpAt(level));
    expect(of).toBe(xpAt(level + 1) - xpAt(level));
    expect(below).toBe(0);
  });

  it("never takes the overall level back: a loss shows below its floor instead", () => {
    const reached = levelFor(2500);
    expect(overallLevel(2000, reached)).toBe(reached);
    expect(progressIn(2000, reached).below).toBe(xpAt(reached) - 2000);
    expect(levelLine(2000, reached)).toBe(`Level ${reached} · ${xpAt(reached) - 2000} XP to win back`);
    expect(levelLine(xpAt(4) + 10, 1)).toBe(`Level 4 · 10/${xpAt(5) - xpAt(4)} XP to Level 5`);
  });

  it("reads Body and Sleep, the old names, as Health", () => {
    expect(R.asCategory("sleep")).toBe("health");
    expect(R.asCategory("body")).toBe("health");
    expect(R.asCategory("faith")).toBe("faith");
    expect(R.asCategory("relationships")).toBeUndefined();
  });

  it("gives category levels a fifth-size curve, and they can fall", () => {
    expect(levelFor(xpAt(10) / CATEGORY_SCALE, CATEGORY_SCALE)).toBe(10);
    const levels = categoryLevels({ ...emptyTotals(), faith: xpAt(10) / CATEGORY_SCALE, health: -50 });
    expect(levels.faith).toBe(10);
    expect(levels.health).toBe(1);
  });

  it("earns rings at 10, 30 and 60", () => {
    expect([9, 10, 29, 30, 59, 60, 100].map(ringsAt)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("what a task feeds", () => {
  it("goes by his area first", () => {
    expect(categoryOf({ title: "Anything" }, "Content creation")).toBe("work");
    expect(categoryOf({ title: "Anything" }, "Teaching")).toBe("work");
    expect(categoryOf({ title: "Anything" }, "Business")).toBe("work");
    expect(categoryOf({ title: "Anything" }, "IELTS")).toBe("mind");
    expect(categoryOf({ title: "Anything" }, "Personal development")).toBe("mind");
    expect(categoryOf({ title: "Anything" }, "Health")).toBe("health");
    expect(categoryOf({ title: "Anything" }, "Sleep")).toBe("health");
    expect(categoryOf({ title: "Fajr" }, "Prayer")).toBe("faith");
    expect(categoryOf({ title: "Asr", kind: "prayer" })).toBe("faith");
  });

  it("reads the title when there is no area", () => {
    expect(categoryOf({ title: "Workout: Upper B (pull + grip)" })).toBe("health");
    expect(categoryOf({ title: "Stretching" })).toBe("health");
    expect(categoryOf({ title: "Bed time by 23:00" })).toBe("health");
    expect(categoryOf({ title: "IELTS line graph study + 1 essay" })).toBe("mind");
    expect(categoryOf({ title: "Watch: How to Master Storytelling" })).toBe("mind");
    expect(categoryOf({ title: "Give ads to these channels" })).toBe("work");
    expect(categoryOf({ title: "Launch beginner and elementary course" })).toBe("work");
    expect(categoryOf({ title: "Upload reel to Instagram and 3 stories" })).toBe("work");
    expect(categoryOf({ title: "Pay the internet bill" })).toBe("finance");
    expect(categoryOf({ title: "Buy groceries" })).toBe("discipline");
    expect(categoryOf({ title: "Something", tags: ["ielts"] })).toBe("mind");
  });
});

describe("points", () => {
  it("pays a task by its length, 10 to 60", () => {
    expect([10, 15, 30, 45, 60, 90, 100, 120, 240].map((m) => basePoints(m))).toEqual([10, 10, 15, 20, 30, 40, 50, 60, 60]);
    expect(basePoints(null)).toBe(15);
    expect(basePoints(null, true)).toBe(10);
  });

  it("adds urgency and streaks, halves a late one and caps one added just now", () => {
    expect(taskPoints({ minutes: 60, priority: 4 })).toBe(30);
    expect(taskPoints({ minutes: 60, priority: 1 })).toBe(45);
    expect(taskPoints({ minutes: 60, priority: 2 })).toBe(36);
    expect(taskPoints({ minutes: 60, priority: 4, streak: 3 })).toBe(33);
    expect(taskPoints({ minutes: 60, priority: 4, streak: 7 })).toBe(38);
    expect(taskPoints({ minutes: 60, priority: 4, streak: 21 })).toBe(45);
    expect(taskPoints({ minutes: 60, priority: 4, lateDays: 1 })).toBe(15);
    expect(taskPoints({ minutes: 120, priority: 1, quick: true })).toBe(5);
    expect(missedPoints({ duration_minutes: 60, priority: 1 })).toBe(-45);
  });

  it("counts what crosses 300 in a category at a quarter, and never caps a loss", () => {
    expect(capped(40, 0)).toBe(40);
    expect(capped(40, 280)).toBe(25);
    expect(capped(40, 300)).toBe(10);
    expect(capped(-40, 500)).toBe(-40);
  });

  it("counts a streak as days in a row ending yesterday", () => {
    expect(streakDays(["2026-12-13", "2026-12-14", "2026-12-15"], "2026-12-16")).toBe(3);
    expect(streakDays(["2026-12-13", "2026-12-15"], "2026-12-16")).toBe(1);
    expect(streakDays(["2026-12-16"], "2026-12-16")).toBe(0);
  });
});

describe("sleep", () => {
  it("scores a bedtime against 23:30, after midnight as the same night", () => {
    const bed = (clock: string) => sleepPoints(lateBy("bed", Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)), "23:30"));
    expect(bed("22:50")).toBe(15);
    expect(bed("23:38")).toBe(15);
    expect(bed("23:50")).toBe(0);
    expect(bed("00:20")).toBe(-10);
    expect(bed("00:45")).toBe(-20);
    expect(bed("03:10")).toBe(-40);
  });

  it("scores getting up against 07:00", () => {
    const up = (clock: string) => sleepPoints(lateBy("up", Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)), "07:00"));
    expect(up("06:10")).toBe(15);
    expect(up("07:05")).toBe(15);
    expect(up("07:20")).toBe(0);
    expect(up("07:42")).toBe(-10);
    expect(up("09:00")).toBe(-40);
  });
});

describe("days and words", () => {
  it("moves days and finds weeks", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(mondayOf("2026-12-16")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    // Planning on a weekend is for the coming week.
    expect(plannedWeek("2026-12-20")).toBe("2026-12-21");
    expect(plannedWeek("2026-12-19")).toBe("2026-12-21");
    expect(plannedWeek("2026-12-16")).toBe("2026-12-14");
  });

  it("writes points with a real minus sign and amounts in so'm", () => {
    expect([17, -40, 0].map(signed)).toEqual(["+17", "−40", "0"]);
    expect(som(45000)).toBe("45,000 so'm");
  });

  it("reads amounts as he says them", () => {
    expect(parseAmount("45k")).toBe(45_000);
    expect(parseAmount("45 000")).toBe(45_000);
    expect(parseAmount("45,000")).toBe(45_000);
    expect(parseAmount("1.2m")).toBe(1_200_000);
    expect(parseAmount("1,2 mln")).toBe(1_200_000);
    expect(parseAmount("300 ming")).toBe(300_000);
    expect(parseAmount(60000)).toBe(60_000);
    expect(parseAmount("no money")).toBeUndefined();
  });
});

describe("the night report and /level", () => {
  const events: GameEvent[] = [
    { key: "done:1:2026-12-16", day: "2026-12-16", category: "mind", points: 40, reason: "IELTS line graph study" },
    { key: "done:2:2026-12-16", day: "2026-12-16", category: "health", points: 15, reason: "Stretching" },
    { key: "move:3:1", day: "2026-12-16", category: "discipline", points: 0, reason: "First move: Shoot b-roll" },
    { key: "plan:2026-12-17", day: "2026-12-16", category: "discipline", points: -40, reason: "Thursday not planned the night before" },
    { key: "prayer:2026-12-16:Asr", day: "2026-12-16", category: "faith", points: -15, reason: "Asr not marked" },
  ];

  it("totals the day, lists every loss with its reason, and names level changes", () => {
    const before = { ...emptyTotals(), discipline: 1, body: 1, mind: 3, work: 1, finance: 1, sleep: 1, faith: 1 };
    const now = { ...before, mind: 4 };
    const report = nightReport({ day: "2026-12-16", events, xp: 500, reached: 3, levelsBefore: before, levelsNow: now });
    expect(report.title).toBe("Wed 16 Dec · −0 XP".replace("−0", "0"));
    expect(report.lines[1]).toBe("Discipline −40 · Health +15 · Mind +40 · Faith −15");
    expect(report.lines[2]).toBe("Mind 3 → 4");
    expect(report.losses).toEqual(["−40 Discipline · Thursday not planned the night before", "−15 Faith · Asr not marked"]);
  });

  it("shows the level, the rings to come, each category and the latest log", () => {
    const totals = sumEvents(events);
    const view = statusView({ xp: 300, reached: 2, totals, week: totals, today: 0, recent: events, start: "2026-12-16", day: "2026-12-16" });
    expect(view.title).toBe("Level 2");
    expect(view.lines[1]).toBe("Today 0 XP · Season 1, day 1 of 84");
    expect(view.lines[2]).toBe("No ring yet: the first comes at Level 10");
    expect(view.categories[2]).toBe("Mind · Level 1 · +40 this week");
    // Zero-point lines (a first move) stay out of the log.
    expect(view.log).toHaveLength(4);
  });
});

describe("the inbox rule (17 Dec)", () => {
  const now = new Date("2026-12-20T18:00:00Z");
  const started = "2026-12-16T04:00:00Z";
  it("counts what sat in the inbox over three days, from the game's start at the earliest", () => {
    const tasks = [
      { id: 1, status: "inbox", created_at: "2026-12-01T10:00:00Z" },
      { id: 2, status: "inbox", created_at: "2026-12-17T19:00:00Z" },
      { id: 3, status: "inbox", created_at: "2026-12-17T17:00:00Z" },
      { id: 4, status: "todo", created_at: "2026-12-01T10:00:00Z" },
    ];
    expect(R.staleInbox(tasks, started, now).map((task) => task.id)).toEqual([1, 3]);
    expect(R.staleInbox(tasks, "2026-12-18T00:00:00Z", now).map((task) => task.id)).toEqual([]);
  });
  it("costs five an item, at most 25 a night", () => {
    expect(R.inboxPoints(0)).toBe(0);
    expect(R.inboxPoints(1)).toBe(-5);
    expect(R.inboxPoints(4)).toBe(-20);
    expect(R.inboxPoints(30)).toBe(-25);
  });
});

describe("money in one line (17 Dec)", () => {
  it("reads spending and income the way he types them", () => {
    expect(R.readExpense("45k taxi")).toEqual({ amount: 45000, note: "Taxi", category: "transport" });
    expect(R.readExpense("lunch 60 ming yesterday")).toMatchObject({ amount: 60000, note: "Lunch", category: "food", yesterday: true });
    expect(R.readExpense("+300k lesson Aziz")).toMatchObject({ amount: 300000, note: "Lesson Aziz", source: "lessons", earned: true });
    expect(R.readExpense("зарплата 4,5 млн")).toMatchObject({ amount: 4500000, source: "salary", earned: true });
    expect(R.readExpense("1,2 млн мама")).toMatchObject({ amount: 1200000, note: "Мама", category: "family" });
    expect(R.readExpense("Groceries 95 000 so'm")).toMatchObject({ amount: 95000, note: "Groceries", category: "food" });
  });

  it("takes the biggest number as the money, and never runs two numbers together", () => {
    expect(R.readExpense("group 2 1.2m")).toMatchObject({ amount: 1200000, note: "Group 2", source: "groups" });
    expect(R.readExpense("1-on-1 Aziz 300k")).toMatchObject({ amount: 300000, note: "1-on-1 Aziz", source: "lessons" });
    expect(R.parseAmount("2 1.2m")).toBe(2);
    expect(R.parseAmount("1 200 000")).toBe(1200000);
  });

  it("logs plain money from Telegram, and leaves tasks, plans and counts to Tony", () => {
    expect(R.moneyLine("45k taxi")).toEqual({ amount: 45000, note: "Taxi", earned: false, category: "transport", yesterday: false });
    expect(R.moneyLine("+4.5m salary")).toMatchObject({ amount: 4500000, earned: true, source: "salary" });
    expect(R.moneyLine("+300k lesson Aziz")).toMatchObject({ earned: true, source: "lessons", note: "Lesson Aziz" });
    expect(R.moneyLine("kecha non 8000")).toMatchObject({ amount: 8000, category: "food", yesterday: true });
    expect(R.moneyLine("120 000 so'm")).toMatchObject({ amount: 120000, category: "other" });
    for (const not of ["10k steps", "50k views on instagram", "pay 300k for ads tomorrow", "remind me taxi 45k", "45k", "taxi at 18:00 45k", "how much is 45k taxi?", "lesson 150k", "2 hours IELTS", "taxi 500"]) expect(R.moneyLine(not)).toBeUndefined();
  });
});

