/**
 * Tony 2.0, phase 1 (16 Dec): the game engine end to end through Tony's own code, against the in-memory copy of
 * the schema. Points for what he does, losses for what he misses, the 23:00 settlement and night report, prayers,
 * sleep taps, spending, and level changes.
 */
import type { Bot } from "grammy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));

const game = await import("../src/lib/game");
const { finishTask } = await import("../src/lib/recurrence");
const { toggleFromBoard } = await import("../src/lib/today-board");
const { runAction } = await import("../src/lib/actions");
const { setBig3 } = await import("../src/lib/big3");
const { getSettings } = await import("../src/lib/settings");

const at = (local: string) => new Date(`${local}:00+05:00`);
const events = () => state.db.rows("xp_events") as { key: string; day: string; category: string; points: number; reason: string }[];
const keyed = (prefix: string) => events().filter((event) => event.key.startsWith(prefix));
const task = (row: Record<string, unknown>) =>
  state.db.insert("tasks", { status: row.due_at ? "todo" : "inbox", priority: 4, created_at: at("2026-12-10T09:00").toISOString(), ...row, due_at: row.due_at ? at(String(row.due_at)).toISOString() : null }) as Record<string, unknown> & { id: number };
const loaded = async (id: number) => (await state.db.client.from("tasks").select().eq("id", id).single()).data;

function fakeBot() {
  const sent: string[] = [];
  const bot = {
    api: {
      sendMessage: async (_chat: number, text: string) => (sent.push(text), { message_id: 1000 + sent.length }),
      sendPhoto: async (_chat: number, _photo: string, extra: { caption?: string }) => (sent.push(`[photo] ${extra.caption ?? ""}`), { message_id: 1000 + sent.length }),
      editMessageReplyMarkup: async () => true,
    },
  } as unknown as Bot;
  return { bot, sent };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
  for (const name of ["Teaching", "Content creation", "Health", "IELTS", "Prayer"]) state.db.insert("projects", { name });
  // The game goes live on Wednesday 16 Dec at 09:00.
  vi.setSystemTime(at("2026-12-16T09:00"));
  await game.startGame(at("2026-12-16T09:00"));
});
afterEach(() => vi.useRealTimers());

const area = (name: string) => (state.db.rows("projects") as { id: number; name: string }[]).find((row) => row.name === name)!.id;

describe("starting", () => {
  it("starts Season 1 once, at Level 1, the day it goes live", async () => {
    const first = (await getSettings()).game;
    expect(first).toMatchObject({ start: "2026-12-16", level: 1 });
    const again = await game.startGame(at("2026-12-18T10:00"));
    expect(again?.start).toBe("2026-12-16");
  });
});

describe("tasks", () => {
  it("pays a finished task in its area's category, shows it on the tap, and takes it back on undo", async () => {
    const reel = task({ title: "Upload reel to Instagram", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    const toast = await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    expect(toast).toBe("Done, sir. +20 Work.");
    expect(keyed("done:")).toMatchObject([{ category: "work", points: 20, day: "2026-12-16", reason: "Upload reel to Instagram" }]);
    // Ticked again (↩ Undo): not done after all, so the points go.
    expect(await toggleFromBoard(reel.id, at("2026-12-16T12:11"))).toBe("Back on the list, sir.");
    expect(keyed("done:")).toHaveLength(0);
  });

  it("pays urgency, halves a late one, gives the main priority its bonus, and caps one added just now", async () => {
    const urgent = task({ title: "IELTS essay", due_at: "2026-12-16T10:00", duration_minutes: 60, priority: 1, project_id: area("IELTS"), main_priority: true });
    const late = task({ title: "Stretching", due_at: "2026-12-15T07:30", duration_minutes: 15, project_id: area("Health") });
    const quick = task({ title: "Call the bank", due_at: "2026-12-16T15:00", duration_minutes: 120, created_at: at("2026-12-16T14:55").toISOString() });
    await runAction("done", urgent.id, undefined, at("2026-12-16T10:30"));
    await finishTask((await loaded(late.id)) as never, "done", at("2026-12-16T11:00"));
    await finishTask((await loaded(quick.id)) as never, "done", at("2026-12-16T15:00"));
    const points = Object.fromEntries(events().map((event) => [event.key, event.points]));
    expect(points[`done:${urgent.id}:2026-12-16`]).toBe(45);
    expect(points[`main:${urgent.id}:2026-12-16`]).toBe(25);
    expect(points[`done:${late.id}:2026-12-15`]).toBe(5);
    expect(points[`done:${quick.id}:2026-12-16`]).toBe(5);
  });

  it("charges a skip what the task would have earned, but nothing from before the game", async () => {
    const run = task({ title: "Workout: Upper B", due_at: "2026-12-16T18:00", duration_minutes: 60, repeat_rule: "daily" });
    const old = task({ title: "Reading", due_at: "2026-12-14T21:00", duration_minutes: 30, repeat_rule: "daily" });
    const outcome = await runAction("skip", run.id, undefined, at("2026-12-16T17:00"));
    expect(outcome.text).toContain("−30 Health");
    await finishTask((await loaded(old.id)) as never, "skipped", at("2026-12-16T17:05"));
    expect(keyed("skip:")).toMatchObject([{ category: "health", points: -30 }]);
  });

  it("lets the first move by its time go free, and charges the next one and a late one", async () => {
    const shoot = task({ title: "Shoot b-roll", due_at: "2026-12-16T16:00", duration_minutes: 60 });
    await runAction("tomorrow", shoot.id, undefined, at("2026-12-16T14:00"));
    await runAction("tomorrow", shoot.id, undefined, at("2026-12-16T15:00"));
    const late = task({ title: "Write script", due_at: "2026-12-16T11:00", duration_minutes: 30 });
    await runAction("tomorrow", late.id, undefined, at("2026-12-16T13:00"));
    const moves = keyed("move:").map((event) => [event.points, event.reason]);
    expect(moves).toEqual([
      [0, "Moved: Shoot b-roll"],
      [-5, "Moved again: Shoot b-roll"],
      [-5, "Moved after its time: Write script"],
    ]);
  });
});

describe("23:00", () => {
  it("counts what was missed, judges tomorrow's plan and reports the day with every loss", async () => {
    const missed = task({ title: "Give ads to these channels", due_at: "2026-12-16T12:30", duration_minutes: 30, project_id: area("Content creation") });
    task({ title: "Before the game", due_at: "2026-12-16T08:00", duration_minutes: 30 });
    await game.settleDay((await game.gameState())!, at("2026-12-16T23:00"));
    expect(keyed("miss:")).toMatchObject([{ key: `miss:${missed.id}:2026-12-16`, category: "work", points: -15 }]);
    expect(keyed("late:")).toMatchObject([{ category: "discipline", points: -10 }]);
    expect(keyed("plan:")).toMatchObject([{ key: "plan:2026-12-17", points: -20, reason: "Thursday not planned the night before" }]);
    // Run again: nothing counts twice.
    await game.settleDay((await game.gameState())!, at("2026-12-16T23:00"));
    expect(keyed("miss:")).toHaveLength(1);
    const view = await game.nightReportView((await game.gameState())!, at("2026-12-16T23:00"));
    expect(view.html).toContain("<b>Wed 16 Dec · −45 XP</b>");
    expect(view.html).toContain("−20 Discipline · Thursday not planned the night before");
    expect(view.html).toContain("−15 Work · Missed: Give ads to these channels");
    expect(view.keyboard?.inline_keyboard[0][0]).toMatchObject({ text: "Going to bed", callback_data: "gm:bed" });
    // The rich form: a heading, the level's bar, a table of what moved, the losses open, the button last.
    const blocks = view.rich.blocks ?? [];
    expect(blocks[0]).toMatchObject({ type: "heading", text: "Wed 16 Dec · −45 XP" });
    expect(blocks.find((block) => block.type === "details")).toMatchObject({ summary: "Lost · 3", is_open: true });
    expect(blocks.at(-1)).toMatchObject({ type: "buttons", buttons: [{ text: "Going to bed", callback_data: "gm:bed" }] });
    // After Going to bed, the button is gone.
    await game.tapSleep("bed", at("2026-12-16T23:20"));
    const after = await game.nightReportView((await game.gameState())!, at("2026-12-16T23:21"));
    expect(after.keyboard).toBeUndefined();
    expect((after.rich.blocks ?? []).some((block) => block.type === "buttons")).toBe(false);
  });

  it("counts tomorrow as planned the moment its Big 3 are chosen", async () => {
    const ids = ["Launch course", "IELTS reading", "Workout"].map((title, n) => task({ title, due_at: `2026-12-17T1${n}:00` }).id);
    for (const id of ids) expect((await setBig3(id, "2026-12-17", at("2026-12-16T21:10"))).ok).toBe(true);
    expect(keyed("plan:")).toMatchObject([{ key: "plan:2026-12-17", points: 20, reason: "Thursday planned the night before" }]);
    await game.settleDay((await game.gameState())!, at("2026-12-16T23:00"));
    expect(keyed("plan:")).toHaveLength(1);
  });

  it("rewards a clean day of three or more", async () => {
    for (const title of ["One", "Two", "Three"]) {
      const row = task({ title, due_at: "2026-12-16T10:00", duration_minutes: 30 });
      await finishTask((await loaded(row.id)) as never, "done", at("2026-12-16T10:30"));
    }
    await game.settleDay((await game.gameState())!, at("2026-12-16T23:00"));
    expect(keyed("clean:")).toMatchObject([{ points: 30 }]);
  });
});

describe("prayers", () => {
  const prayers = () => {
    const times: [string, string][] = [["Fajr", "06:10"], ["Dhuhr", "12:30"], ["Asr", "15:20"], ["Maghrib", "17:30"], ["Isha", "19:00"]];
    return Object.fromEntries(times.map(([title, time]) => [title, state.db.insert("tasks", { title, kind: "prayer", status: "todo", priority: 4, due_at: at(`2026-12-17T${time}`).toISOString(), project_id: area("Prayer") }) as { id: number }]));
  };

  it("pays a prayer marked before the next one, all five a bonus, and charges one left unmarked", async () => {
    const day = prayers();
    for (const [title, minute] of [["Fajr", "06:30"], ["Dhuhr", "13:00"], ["Maghrib", "18:00"], ["Isha", "20:00"]] as const) {
      const outcome = await runAction("done", day[title].id, undefined, at(`2026-12-17T${minute}`));
      expect(outcome.text).toBe("✓ Prayed. +10 Faith.");
    }
    // Asr was never marked, and Maghrib has begun: it counts as missed.
    expect(await game.settlePrayers((await game.gameState())!, at("2026-12-17T18:01"))).toBe(1);
    expect(keyed("prayer:2026-12-17:Asr")).toMatchObject([{ points: -15, reason: "Asr not marked" }]);
    expect(keyed("prayers:")).toHaveLength(0);
  });

  it("gives the bonus for all five on time", async () => {
    const day = prayers();
    for (const [title, minute] of [["Fajr", "06:30"], ["Dhuhr", "13:00"], ["Asr", "15:30"], ["Maghrib", "18:00"], ["Isha", "20:00"]] as const) await runAction("done", day[title].id, undefined, at(`2026-12-17T${minute}`));
    expect(keyed("prayers:2026-12-17")).toMatchObject([{ points: 20 }]);
  });

  it("takes a prayer's points back when the app's tick is undone, and the all-five bonus with them", async () => {
    const day = prayers();
    for (const [title, minute] of [["Fajr", "06:30"], ["Dhuhr", "13:00"], ["Asr", "15:30"], ["Maghrib", "18:00"], ["Isha", "20:00"]] as const) await runAction("done", day[title].id, undefined, at(`2026-12-17T${minute}`));
    await game.revokeDone(day.Isha.id, at("2026-12-17T20:05"));
    expect(keyed("prayer:2026-12-17:Isha")).toHaveLength(0);
    expect(keyed("prayers:")).toHaveLength(0);
    expect(keyed("prayer:2026-12-17:")).toHaveLength(4);
  });
});

describe("sleep, reminders and money", () => {
  it("scores Going to bed and I'm up against 23:30 and 07:00, once each", async () => {
    expect(await game.tapSleep("bed", at("2026-12-16T23:20"))).toBe("In bed 23:20 · +15 Health. Good night, sir.");
    expect(await game.tapSleep("bed", at("2026-12-16T23:40"))).toBe("Already noted for tonight, sir.");
    expect(await game.tapSleep("up", at("2026-12-17T07:42"))).toBe("Up at 07:42 · −10 Health, 42 min late. Good morning, sir.");
    expect(keyed("bed:2026-12-16")).toHaveLength(1);
    expect(keyed("up:2026-12-17")).toHaveLength(1);
  });

  it("counts a bedtime after midnight for the night before", async () => {
    expect(await game.tapSleep("bed", at("2026-12-17T00:20"))).toBe("In bed 00:20 · −10 Health, 50 min late. Good night, sir.");
    expect(keyed("bed:2026-12-16")).toHaveLength(1);
  });

  it("charges a reminder left unanswered for two hours, once a task a day", async () => {
    const open = task({ title: "Message teacher", due_at: "2026-12-16T10:00" });
    state.db.insert("reminders", { task_id: open.id, fire_at: at("2026-12-16T10:00").toISOString(), kind: "due", attempt: 0, state: "sent", sent_at: at("2026-12-16T10:00").toISOString() });
    state.db.insert("reminders", { task_id: open.id, fire_at: at("2026-12-16T11:00").toISOString(), kind: "nudge", attempt: 1, state: "sent", sent_at: at("2026-12-16T11:00").toISOString() });
    const live = (await game.gameState())!;
    expect(await game.settleUnanswered(live, at("2026-12-16T11:59"))).toBe(0);
    expect(await game.settleUnanswered(live, at("2026-12-16T13:10"))).toBe(1);
    expect(await game.settleUnanswered(live, at("2026-12-16T13:20"))).toBe(0);
    expect(keyed("unanswered:")).toMatchObject([{ points: -5, reason: "Reminder left unanswered: Message teacher" }]);
  });

  it("logs spending in so'm, the day's first earning +5 Finance", async () => {
    const first = await game.logExpense({ amount: 45000, category: "transport", note: "taxi" }, at("2026-12-16T14:10"));
    const second = await game.logExpense({ amount: 60000, category: "food", note: "lunch" }, at("2026-12-16T14:20"));
    expect(first).toMatchObject({ ok: true, today: 45000, xp: { label: "+5 Finance" } });
    expect(second).toMatchObject({ ok: true, today: 105000 });
    expect("xp" in second && second.xp).toBeFalsy();
    const spent = await game.spending(at("2026-12-16T15:00"));
    expect(spent).toMatchObject({ today: 105000, month: 105000, byCategory: { transport: 45000, food: 60000 } });
  });
});

describe("the nightly planning (17 Dec)", () => {
  it("pays more for each night in a row, and tells the app the streak and whether tomorrow is planned", async () => {
    for (const night of ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]) state.db.insert("xp_events", { key: `plan:${night}`, day: night, category: "discipline", points: 20, reason: "planned" });
    expect(await game.plannedNights("2026-12-17")).toBe(4);
    expect(await game.plannedNights("2026-12-12")).toBe(0);
    for (const title of ["IELTS essay", "Landing page", "B-roll"]) task({ title, due_at: "2026-12-17T10:00", duration_minutes: 30, big3_on: "2026-12-17" });
    expect(await game.onBig3("2026-12-17", at("2026-12-16T21:10"))).toMatchObject({ points: 22, label: "+22 Discipline" });
    const app = (await game.gameForApp(at("2026-12-16T21:20")))!;
    expect(app).toMatchObject({ planAt: "21:00", planStreak: 5, tomorrowPlanned: true });
  });
});

describe("Money with what comes in (17 Dec)", () => {
  it("gives the app the month in and out: by day and source, the latest, what repeats, and last month", async () => {
    state.db.insert("expenses", { amount: 300000, category: "food", note: "Groceries", spent_on: "2026-11-10", created_at: at("2026-11-10T18:00").toISOString() });
    state.db.insert("expenses", { amount: 200000, category: "food", note: "Groceries", spent_on: "2026-11-20", created_at: at("2026-11-20T18:00").toISOString() });
    state.db.insert("income", { amount: 5000000, source: "salary", note: "Salary", received_on: "2026-11-05", created_at: at("2026-11-05T10:00").toISOString() });
    state.db.insert("expenses", { amount: 45000, category: "transport", note: "Taxi", spent_on: "2026-12-14", created_at: at("2026-12-14T09:00").toISOString() });
    await game.logExpense({ amount: 45000, category: "transport", note: "Taxi" }, at("2026-12-16T14:10"));
    expect(await game.logIncome({ amount: "4.5m", source: "salary", note: "Salary" }, at("2026-12-16T10:00"))).toMatchObject({ ok: true, month: 4500000 });
    await game.logIncome({ amount: 300000, source: "lessons", note: "Lesson Aziz", day: "2026-12-15" }, at("2026-12-16T10:05"));
    const money = (await game.moneyForApp(at("2026-12-16T15:00")))!;
    expect(money).toMatchObject({ today: 45000, week: 90000, month: 90000, lastMonthToDate: 300000 });
    expect(money.days).toEqual([
      { day: "2026-12-14", amount: 45000 },
      { day: "2026-12-16", amount: 45000 },
    ]);
    expect(money.lastMonthCumulative).toHaveLength(30);
    expect([money.lastMonthCumulative?.[9], money.lastMonthCumulative?.[29]]).toEqual([300000, 500000]);
    expect(money.frequent).toEqual([
      { note: "Taxi", amount: 45000, category: "transport" },
      { note: "Groceries", amount: 200000, category: "food" },
    ]);
    expect(money.income).toMatchObject({ month: 4800000, week: 4800000, lastMonth: { earned: 5000000, spent: 500000 } });
    expect(money.income?.bySource.filter((source) => source.amount > 0)).toEqual([
      { id: "salary", amount: 4500000 },
      { id: "lessons", amount: 300000 },
    ]);
    expect(money.income?.recent.map((row) => row.note).sort()).toEqual(["Lesson Aziz", "Salary"]);
  });

  it("fixes and takes back a line; undoing the day's only expense takes its +5 Finance too", async () => {
    const logged = await game.logExpense({ amount: 45000, category: "transport", note: "Taxi" }, at("2026-12-16T14:10"));
    expect(keyed("spend:2026-12-16")).toHaveLength(1);
    const id = (logged as { id: number }).id;
    expect(await game.updateLine("expenses", id, { amount: "60k", category: "food", note: "Lunch" }, at("2026-12-16T14:20"))).toEqual({ ok: true });
    expect(state.db.rows("expenses")[0]).toMatchObject({ amount: 60000, category: "food", note: "Lunch" });
    expect(await game.updateLine("expenses", id, { day: "2026-12-18" }, at("2026-12-16T14:20"))).toEqual({ ok: false, error: "that day has not come yet" });
    expect(await game.deleteLine("expenses", id)).toEqual({ ok: true });
    expect(state.db.rows("expenses")).toHaveLength(0);
    expect(keyed("spend:2026-12-16")).toHaveLength(0);
  });

  it("keeps the budget, and Telegram's line for '45k taxi' says what is left of it", async () => {
    expect(await game.setBudget({ month: "3m", limits: { food: "1m", transport: 400000 } })).toEqual({ ok: true });
    const line = (await import("../src/lib/game-rules")).moneyLine("45k taxi")!;
    const logged = await game.logMoneyLine(line, at("2026-12-16T14:10"));
    expect(logged).toMatchObject({ ok: true, table: "expenses", points: "+5 Finance" });
    expect(await game.moneyLogged("expenses", (logged as { id: number }).id, at("2026-12-16T14:11"))).toBe("✓ <b>Logged</b> Taxi · 45,000 so'm\n<i>Transport · 2,955,000 left this month</i>");
    expect((await game.moneyForApp(at("2026-12-16T15:00")))?.budget).toEqual({ month: 3000000, limits: { food: 1000000, transport: 400000, content: 0, family: 0, other: 0 } });
  });
});

describe("Health (Body and Sleep as one, his correction of 17 Dec)", () => {
  it("counts points stored under the old names as Health", async () => {
    state.db.insert("xp_events", { key: "old:1", day: "2026-12-16", category: "body", points: 15, reason: "Stretching" });
    state.db.insert("xp_events", { key: "old:2", day: "2026-12-16", category: "sleep", points: 15, reason: "In bed 23:10" });
    expect((await game.totals()).health).toBe(30);
  });

  it("still charges three days with no health task, even with every sleep tap on time", async () => {
    for (const night of ["2026-12-16", "2026-12-17", "2026-12-18"]) await game.tapSleep("bed", at(`${night}T23:00`));
    await game.settleDay((await game.gameState())!, at("2026-12-18T23:30"));
    expect(keyed("idle:health:2026-12-18")).toMatchObject([{ category: "health", points: (await import("../src/lib/game-rules")).POINTS.idle }]);
  });
});

describe("the inbox (his rule, 17 Dec)", () => {
  it("costs five a night for each item left in the inbox over three days, at most 25, counted from the game's start", async () => {
    // From before the game began: its three days start when the game did, on 16 Dec 09:00.
    task({ title: "Old idea", created_at: at("2026-12-01T10:00").toISOString() });
    task({ title: "Buy a microphone stand", created_at: at("2026-12-16T09:00").toISOString() });
    task({ title: "New today", created_at: at("2026-12-19T20:00").toISOString() });
    await game.settleDay((await game.gameState())!, at("2026-12-18T23:00"));
    expect(keyed("inbox:")).toHaveLength(0);
    await game.settleDay((await game.gameState())!, at("2026-12-19T23:00"));
    expect(keyed("inbox:2026-12-19")).toMatchObject([{ points: -10, category: "discipline", reason: "2 inbox items left undone over 3 days" }]);
    for (let n = 0; n < 6; n += 1) task({ title: `Saved reel ${n}`, created_at: at("2026-12-16T10:00").toISOString() });
    await game.settleDay((await game.gameState())!, at("2026-12-20T23:00"));
    expect(keyed("inbox:2026-12-20")).toMatchObject([{ points: -25, reason: "8 inbox items left undone over 3 days" }]);
  });

  it("leaves alone what was done, given a day or deleted", async () => {
    task({ title: "Done one", status: "done", created_at: at("2026-12-10T10:00").toISOString() });
    task({ title: "Planned one", due_at: "2026-12-22T10:00", created_at: at("2026-12-10T10:00").toISOString() });
    task({ title: "Deleted one", status: "dropped", created_at: at("2026-12-10T10:00").toISOString() });
    await game.settleDay((await game.gameState())!, at("2026-12-20T23:00"));
    expect(keyed("inbox:")).toHaveLength(0);
  });
});

describe("what he sees", () => {
  it("puts the level and today's points on the board, with the sleep button at night", async () => {
    const reel = task({ title: "Upload reel", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    const board = await game.boardGame(at("2026-12-16T21:30"));
    expect(board?.line).toBe("Level 1  ▰▱▱▱▱▱▱▱▱▱  20/231 XP · today +20");
    expect(board?.button).toBe("bed");
    expect((await game.boardGame(at("2026-12-17T08:00")))?.morning).toBe("Yesterday +20 XP.");
  });

  it("answers /level with the level, the categories and the latest lines", async () => {
    const reel = task({ title: "Upload reel", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    vi.setSystemTime(at("2026-12-16T13:00"));
    const html = await game.statusHtml(at("2026-12-16T13:00"));
    expect(html).toContain("<b>Level 1</b>");
    expect(html).toContain("Today +20 XP · Season 1, day 1 of 84");
    expect(html).toContain("Work · Level 1 · +20 this week");
    expect(html).toContain("+20 Work · Upload reel");
  });

  it("draws /level as a card: the core's picture, the level with its bar, a table of the six categories", async () => {
    await state.db.client.from("settings").update({ app_url: "https://tony.example" }).eq("id", true);
    const reel = task({ title: "Upload reel", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    vi.setSystemTime(at("2026-12-16T13:00"));
    const view = await game.levelView(at("2026-12-16T13:00"));
    const blocks = view.rich?.blocks ?? [];
    expect(blocks[0]).toMatchObject({ type: "photo", photo: { media: "https://tony.example/core/stage-1.png" } });
    expect(blocks[1]).toMatchObject({ type: "heading", text: "Level 1" });
    expect(blocks.find((block) => block.type === "table")).toMatchObject({ cells: expect.arrayContaining([expect.anything()]) });
    expect((blocks.find((block) => block.type === "table") as { cells: unknown[] }).cells).toHaveLength(6);
    expect(JSON.stringify(blocks)).toContain("Season 1 · day 1 of 84 · the first ring at Level 10");
  });

  it("gives the app its level card, the week by day, and what each task ticked today earned", async () => {
    const reel = task({ title: "Upload reel", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    const view = await game.gameForApp(at("2026-12-16T13:00"));
    expect(view).toMatchObject({ level: 1, xp: 20, into: 20, of: 231, below: 0, today: 20, stage: 1, rings: 0, nextRing: 10, season: 1, seasonDay: 1, start: "2026-12-16" });
    expect(view?.week.map((day) => day.day)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(view?.week[2]).toEqual({ day: "2026-12-16", points: 20 });
    expect(view?.earned).toEqual([{ taskId: reel.id, points: 20 }]);
    expect(view?.categories).toHaveLength(6);
    expect(view?.categories.find((category) => category.id === "work")).toMatchObject({ name: "Work", level: 1, week: 20 });
    expect(view?.recent[0]).toMatchObject({ points: 20, category: "work", reason: "Upload reel" });
  });

  it("counts the season's days with his 12-week year when one is running", async () => {
    state.db.insert("cycles", { start_on: "2026-12-10" });
    expect(await game.seasonOf((await game.gameState())!, at("2026-12-16T13:00"))).toEqual({ season: 1, day: 7, start: "2026-12-10" });
    const view = await game.gameForApp(at("2026-12-16T13:00"));
    expect(view).toMatchObject({ season: 1, seasonDay: 7 });
  });

  it("gives Growth a week: each category's gains and losses, every line, and the season's twelve weeks", async () => {
    state.db.insert("cycles", { start_on: "2026-12-14" });
    const reel = task({ title: "Upload reel", due_at: "2026-12-16T12:00", duration_minutes: 45, project_id: area("Content creation") });
    await toggleFromBoard(reel.id, at("2026-12-16T12:10"));
    const week = await game.growthFor("2026-12-14", at("2026-12-16T13:40"));
    expect(week?.monday).toBe("2026-12-14");
    expect(week?.categories.find((category) => category.id === "work")).toEqual({ id: "work", won: 20, lost: 0 });
    expect(week?.categories.map((category) => category.id)).toEqual(["discipline", "health", "mind", "work", "finance", "faith"]);
    expect(week?.won).toBe(20);
    expect(week?.events.some((line) => line.reason === "Upload reel" && line.points === 20)).toBe(true);
    expect(week?.season).toMatchObject({ number: 1, day: 3, start: "2026-12-14" });
    expect(week?.season?.weeks).toHaveLength(12);
    expect(week?.season?.weeks[0]).toEqual({ monday: "2026-12-14", points: (week?.won ?? 0) - (week?.lost ?? 0) });
    expect(week?.season?.weeks[1]).toEqual({ monday: "2026-12-21", points: 0 });
  });

  it("gives the app this month's spending by category, with the latest", async () => {
    await game.logExpense({ amount: 45000, category: "transport", note: "taxi" }, at("2026-12-16T14:10"));
    const money = await game.moneyForApp(at("2026-12-16T15:00"));
    expect(money).toMatchObject({ today: 45000, week: 45000, month: 45000 });
    expect(money?.byCategory).toHaveLength(5);
    expect(money?.byCategory.find((category) => category.id === "transport")).toEqual({ id: "transport", name: "Transport", amount: 45000 });
    expect(money?.recent[0]).toMatchObject({ amount: 45000, category: "transport", note: "taxi", day: "2026-12-16" });
  });

  it("announces a new level once, with a ring and the core's picture at Level 10", async () => {
    const { bot, sent } = fakeBot();
    state.db.insert("xp_events", { key: "seed:1", day: "2026-12-16", category: "work", points: 500, reason: "seed" });
    await game.runGame(bot, 42, at("2026-12-16T13:02"));
    expect(sent).toEqual(["<b>Level 3</b>, sir. Up from 1."]);
    await game.runGame(bot, 42, at("2026-12-16T13:03"));
    expect(sent).toHaveLength(1);
    await state.db.client.from("settings").update({ app_url: "https://tony.example" }).eq("id", true);
    state.db.insert("xp_events", { key: "seed:2", day: "2026-12-16", category: "work", points: 2000, reason: "seed" });
    await game.runGame(bot, 42, at("2026-12-16T13:12"));
    expect(sent[1]).toBe("[photo] <b>Level 10</b>, sir. Your core has earned its first ring.");
  });
});
