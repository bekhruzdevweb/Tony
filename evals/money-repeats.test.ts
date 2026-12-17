/**
 * Money that comes round and the savings goal (17 Dec, ideas 7 and 8), through Tony's own code against the in-memory
 * copy of the schema: a line logged with "Repeats monthly" waits under Coming up on its day until it is logged again
 * (or skipped, or stopped); the budget, the repeats and the goal live side by side; and on the month's last night,
 * keeping the share he set of what came in pays +50 Finance.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as R from "../src/lib/game-rules";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));

const game = await import("../src/lib/game");
const { getSettings } = await import("../src/lib/settings");

const at = (local: string) => new Date(`${local}:00+05:00`);
const events = () => state.db.rows("xp_events") as { key: string; points: number; category: string; reason: string }[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
  vi.setSystemTime(at("2026-12-16T09:00"));
  await game.startGame(at("2026-12-16T09:00"));
});
afterEach(() => vi.useRealTimers());

describe("the rules", () => {
  it("a repeat's day falls on the month's last day in a shorter month", () => {
    expect(R.repeatDate(31, "2027-02")).toBe("2027-02-28");
    expect(R.repeatDate(31, "2026-12")).toBe("2026-12-31");
    expect(R.repeatDate(5, "2026-12")).toBe("2026-12-05");
  });

  it("what is still to come: this month's not logged yet (the same words, spent or earned), next month's within a week", () => {
    const repeats: R.MoneyRepeat[] = [
      { id: "a", earned: false, amount: 120_000, note: "Internet", group: "other", day: 17 },
      { id: "b", earned: false, amount: 1_500_000, note: "Rent", group: "family", day: 20 },
      { id: "c", earned: true, amount: 3_500_000, note: "Salary", group: "salary", day: 5 },
      { id: "d", earned: false, amount: 60_000, note: "Phone", group: "other", day: 2 },
      { id: "e", earned: false, amount: 90_000, note: "Gym", group: "other", day: 25, skips: ["2026-12"] },
    ];
    const logged = [
      { earned: true, note: "salary", day: "2026-12-05" },
      // Spent with the same words as an earned repeat does not count as it.
      { earned: false, note: "Phone ", day: "2026-11-02" },
    ];
    expect(R.expectedMoney(repeats, logged, "2026-12-17").map((due) => `${due.note} ${due.day}`)).toEqual(["Phone 2026-12-02", "Internet 2026-12-17", "Rent 2026-12-20"]);
    // On the 28th, next month's Phone (the 2nd) is within the week ahead.
    expect(R.expectedMoney(repeats, [...logged, { earned: false, note: "Phone", day: "2026-12-03" }, { earned: false, note: "Internet", day: "2026-12-17" }, { earned: false, note: "Rent", day: "2026-12-19" }], "2026-12-28").map((due) => `${due.note} ${due.day}`)).toEqual(["Phone 2027-01-02"]);
  });

  it("the share kept of what came in", () => {
    expect(R.keptShare(5_000_000, 3_500_000)).toBeCloseTo(0.3);
    expect(R.keptShare(0, 100_000)).toBeUndefined();
  });
});

describe("Money that comes round, and the savings goal", () => {
  it("a repeat waits under Coming up until logged; skipped for a month or stopped; the budget and the goal are kept beside it", async () => {
    const now = at("2026-12-17T10:00");
    vi.setSystemTime(now);
    expect(await game.setBudget({ month: 3_000_000, limits: { food: 1_000_000 } })).toEqual({ ok: true });
    expect(await game.addRepeat({ earned: false, amount: 120_000, note: "Internet", group: "other", day: 17 })).toEqual({ ok: true });
    expect(await game.addRepeat({ earned: false, amount: "1.5m", note: "Rent", group: "family", day: 20 })).toEqual({ ok: true });
    expect(await game.setGoal(0.3)).toEqual({ ok: true });
    // The same words again change the one there is.
    await game.addRepeat({ earned: false, amount: 130_000, note: "internet", group: "other", day: 17 });
    const stored = (await getSettings()).budget!;
    expect(stored).toMatchObject({ month: 3_000_000, goal: { keep: 0.3 } });
    expect(stored.repeats!.map((repeat) => `${repeat.note} ${repeat.amount}`)).toEqual(["Rent 1500000", "internet 130000"]);
    // Setting the budget again keeps the repeats and the goal.
    await game.setBudget({ month: 2_500_000, limits: {} });
    expect((await getSettings()).budget).toMatchObject({ month: 2_500_000, goal: { keep: 0.3 } });

    let money = (await game.moneyForApp(now))!;
    expect(money.budget).toEqual({ month: 2_500_000, limits: expect.any(Object) });
    expect(money.goal).toEqual({ keep: 0.3, points: 50 });
    expect(money.expected!.map((due) => `${due.note} ${due.day} ${due.amount}`)).toEqual(["internet 2026-12-17 130000", "Rent 2026-12-20 1500000"]);

    // Confirm logs it with its words: it is no longer expected this month.
    await game.logExpense({ amount: 130_000, category: "other", note: "internet", day: "2026-12-17" }, now);
    money = (await game.moneyForApp(now))!;
    expect(money.expected!.map((due) => due.note)).toEqual(["Rent"]);

    // Skipped this month, then stopped.
    const rent = (await getSettings()).budget!.repeats!.find((repeat) => repeat.note === "Rent")!;
    expect(await game.changeRepeat(rent.id, { skip: "2026-12" })).toEqual({ ok: true });
    expect((await game.moneyForApp(now))!.expected).toEqual([]);
    expect(await game.changeRepeat(rent.id, { stop: true })).toEqual({ ok: true });
    expect((await getSettings()).budget!.repeats!.map((repeat) => repeat.note)).toEqual(["internet"]);
    expect(await game.changeRepeat(rent.id, { stop: true })).toEqual({ ok: false, error: "That one no longer repeats" });

    // A goal before any budget: the page shows no budget, the goal still holds.
    await game.setGoal(null);
    expect((await game.moneyForApp(now))!.goal).toBeUndefined();
    expect(await game.addRepeat({ earned: true, amount: 0, note: "Salary", group: "salary", day: 5 })).toMatchObject({ ok: false });
    expect(await game.addRepeat({ earned: true, amount: 100, note: " ", group: "salary", day: 5 })).toMatchObject({ ok: false });
    expect(await game.setGoal(1.5)).toMatchObject({ ok: false });
  });

  it("on the month's last night, keeping the share he set of what came in pays +50 Finance; less pays nothing", async () => {
    vi.setSystemTime(at("2026-12-20T10:00"));
    await game.setGoal(0.3);
    await game.logIncome({ amount: 5_000_000, source: "salary", note: "Salary", day: "2026-12-05" }, at("2026-12-20T10:00"));
    await game.logExpense({ amount: 3_000_000, category: "family", note: "Rent", day: "2026-12-20" }, at("2026-12-20T10:00"));
    // The 30th is not the month's end: nothing yet.
    vi.setSystemTime(at("2026-12-30T23:00"));
    await game.settleDay((await game.gameState())!, at("2026-12-30T23:00"));
    expect(events().some((event) => event.key.startsWith("goal:"))).toBe(false);
    // 31 December, 23:00: 40% kept of a 30% goal.
    vi.setSystemTime(at("2026-12-31T23:00"));
    await game.settleDay((await game.gameState())!, at("2026-12-31T23:00"));
    expect(events().find((event) => event.key === "goal:2026-12")).toMatchObject({ points: 50, category: "finance", reason: "Kept 40% of December's income (goal 30%)" });

    // January: 20% kept of a 30% goal pays nothing (and costs nothing).
    vi.setSystemTime(at("2027-01-31T23:00"));
    await game.logIncome({ amount: 5_000_000, source: "salary", note: "Salary", day: "2027-01-05" }, at("2027-01-31T23:00"));
    await game.logExpense({ amount: 4_000_000, category: "family", note: "Rent", day: "2027-01-20" }, at("2027-01-31T23:00"));
    await game.settleDay((await game.gameState())!, at("2027-01-31T23:00"));
    expect(events().some((event) => event.key === "goal:2027-01")).toBe(false);
  });
});
