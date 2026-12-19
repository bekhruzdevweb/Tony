/**
 * Tony 2.0, phase 5 (17 Dec): planning in the app's chat, end to end through Tony's own code against the in-memory
 * copy of the schema. Plan tomorrow: the wrap-up moves or drops today's unfinished, the Big 3 card offers what matters
 * with a free time each, and the answer chooses them, sets their times and counts the plan. Plan my week: the look
 * back, the priorities, last week's unfinished, the week and Finish (+80). Words that change tomorrow's Big 3 get a
 * card on Tony's answer. And the pure rules the screens share.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppChatCard } from "../src/lib/app-types";
import * as R from "../src/lib/chat-plan-rules";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));

const game = await import("../src/lib/game");
const plan = await import("../src/lib/chat-plan");
const { setBig3 } = await import("../src/lib/big3");
const { logMessage } = await import("../src/lib/messages");

const at = (local: string) => new Date(`${local}:00+05:00`);
const iso = (local: string) => at(local).toISOString();
type Row = Record<string, unknown> & { id: number };
const task = (row: Record<string, unknown>) =>
  state.db.insert("tasks", { status: row.due_at ? "todo" : "inbox", priority: 4, created_at: iso("2026-12-10T09:00"), ...row, due_at: row.due_at ? iso(String(row.due_at)) : null }) as Row;
const loaded = (id: number) => (state.db.rows("tasks") as Row[]).find((row) => row.id === id)!;
const messages = () => state.db.rows("messages") as { id: number; role: string; text: string; card?: AppChatCard | null; voice_seconds?: number | null }[];
const lastCard = () => messages().filter((message) => message.card).at(-1)!;
const events = () => state.db.rows("xp_events") as { key: string; points: number; category: string }[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
  for (const name of ["Teaching", "Content creation", "Business", "IELTS", "Prayer"]) state.db.insert("projects", { name });
  vi.setSystemTime(at("2026-12-16T09:00"));
  await game.startGame(at("2026-12-16T09:00"));
});
afterEach(() => vi.useRealTimers());

const area = (name: string) => (state.db.rows("projects") as Row[]).find((row) => row.name === name)!.id;

describe("the rules", () => {
  const now = at("2026-12-17T21:10");
  const base = { priority: 4, status: "todo" };

  it("the wrap-up asks about his one-off tasks whose time has passed: today's by time, then earlier days'", () => {
    const tasks = [
      { ...base, id: 1, title: "Upload reel", due_at: iso("2026-12-17T19:00") },
      { ...base, id: 2, title: "IELTS line graph", due_at: iso("2026-12-17T10:00") },
      { ...base, id: 3, title: "Old one", due_at: iso("2026-12-15T09:00") },
      { ...base, id: 4, title: "Isha", kind: "prayer", due_at: iso("2026-12-17T18:30") },
      { ...base, id: 5, title: "Stretching", repeat_rule: "daily", due_at: iso("2026-12-17T07:30") },
      { ...base, id: 6, title: "Later tonight", due_at: iso("2026-12-17T22:00") },
      { ...base, id: 7, title: "Done one", status: "done", due_at: iso("2026-12-17T08:00") },
    ];
    expect(R.wrapupTasks(tasks, now).map((t) => t.id)).toEqual([2, 1, 3]);
    expect(R.wrapupWords([{}, {}, { from: "2026-12-15" }])).toBe("First, today. **3 tasks** are still open (1 from earlier days). Where does each go?");
    expect(R.wrapupWords([{}])).toBe("First, today. **1 task** is still open. Where does each go?");
  });

  it("a wrap-up choice keeps the task's time of day on its new day; an any-time task stays any-time", () => {
    const timed = { due_at: iso("2026-12-17T10:00"), anytime: false };
    expect(R.wrapupMove(timed, "tomorrow", "2026-12-17")).toEqual({ due_at: "2026-12-18T10:00" });
    expect(R.wrapupMove(timed, "2026-12-20", "2026-12-17")).toEqual({ due_at: "2026-12-20T10:00" });
    expect(R.wrapupMove({ due_at: iso("2026-12-17T20:00"), anytime: true }, "tomorrow", "2026-12-17")).toEqual({ due_at: "2026-12-18T20:00" });
    expect(R.wrapupMove(timed, "drop", "2026-12-17")).toEqual({ drop: true });
    expect(R.wrapupMove(timed, "2026-12-16", "2026-12-17")).toBeUndefined();
    expect(R.wrapupMove(timed, "later", "2026-12-17")).toBeUndefined();
    expect(R.laterDays("2026-12-17")).toEqual(["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  });

  it("the Big 3 card offers the chosen ones, his main priority, urgent work, then the day's tasks and the overdue; inbox items only fill it", () => {
    const tasks = [
      { ...base, id: 1, title: "Due tomorrow", due_at: iso("2026-12-18T10:00") },
      { ...base, id: 2, title: "Urgent Saturday", priority: 1, due_at: iso("2026-12-19T15:00") },
      { ...base, id: 3, title: "Overdue", due_at: iso("2026-12-16T10:00") },
      { ...base, id: 4, title: "Main", main_priority: true, due_at: null, status: "inbox" },
      { ...base, id: 5, title: "Chosen", big3_on: "2026-12-18", due_at: iso("2026-12-18T09:00") },
      { ...base, id: 6, title: "Inbox normal", due_at: null, status: "inbox", created_at: iso("2026-12-15T09:00") },
      { ...base, id: 7, title: "Habit", habit: true, due_at: iso("2026-12-18T07:00") },
      { ...base, id: 8, title: "Next week", due_at: iso("2026-12-23T10:00") },
      { ...base, id: 9, title: "Fajr", kind: "prayer", due_at: iso("2026-12-18T06:00") },
    ];
    // Urgent work before the day's ordinary tasks, as the card's words say (17 Dec).
    expect(R.big3Candidates(tasks, "2026-12-18", now).map((t) => t.id)).toEqual([5, 4, 2, 1, 3]);
    // With little on, the newest inbox items fill the card.
    expect(R.big3Candidates([tasks[0], tasks[5]], "2026-12-18", now).map((t) => t.id)).toEqual([1, 6]);
  });

  it("Big 3 times: the tasks' own and his choices first, the rest their best free time clear of those", () => {
    const options = [
      { id: 1, title: "Essay", minutes: 60, slots: [{ at: iso("2026-12-18T09:00") }, { at: iso("2026-12-18T14:00") }] },
      { id: 2, title: "Landing page", minutes: 120, slots: [{ at: iso("2026-12-18T09:30") }, { at: iso("2026-12-18T15:00") }] },
      { id: 3, title: "B-roll", minutes: 60, fixed: true, at: iso("2026-12-18T17:30"), slots: [{ at: iso("2026-12-18T17:30") }] },
      { id: 4, title: "Posts", minutes: 60, slots: [] },
    ];
    expect(R.big3Times(options, [1, 2, 3])).toEqual({ 1: iso("2026-12-18T09:00"), 2: iso("2026-12-18T15:00"), 3: iso("2026-12-18T17:30") });
    // His choice holds, and the others fit around it.
    expect(R.big3Times(options, [1, 2], { 2: iso("2026-12-18T09:30") })).toEqual({ 1: iso("2026-12-18T14:00"), 2: iso("2026-12-18T09:30") });
    expect(R.big3Times(options, [4], {})).toEqual({ 4: null });
    expect(R.big3Times(options, [1], { 1: null })).toEqual({ 1: null });
  });

  it("Tony's words: the reason for a time, the ask, his line and the answer", () => {
    expect(R.hintOf("you usually study around 09:00")).toBe("You usually study around 09:00");
    expect(R.hintOf("right after **Group A lesson** ends")).toBe("Right after Group A lesson ends");
    expect(R.hintOf("the first free time")).toBeUndefined();
    expect(R.big3Words("2026-12-18", [{ urgent: true }, { urgent: true }, {}], false)).toBe("Tomorrow is **Friday 18 December**. **2 urgent** tasks are open, so they come first.\n\nPick your Big 3, sir: I gave each a free time.");
    expect(R.big3Words("2026-12-18", [{ pick: 1 }, {}], true)).toBe("Now tomorrow, **Friday 18 December**. 1 is chosen already.\n\nPick your Big 3, sir: I gave each a free time.");
    expect(R.big3Words("2026-12-18", [], false)).toContain("Nothing is open for it yet");
    expect(R.planLine(["IELTS writing: 1 essay", "Write Telegram posts like Freya's Talking channel"])).toBe("Plan tomorrow: IELTS writing: 1 essay, Write Telegram posts like…");
    expect(R.doneWords("2026-12-18", [{ title: "Essay", at: iso("2026-12-18T09:00") }, { title: "Posts", at: null }])).toBe("Done, sir. Friday:\n\n1. **Essay** at 09:00\n2. **Posts** any time\n\nI will remind you before the timed ones.");
    expect(R.nightsLine(4)).toBe("4 nights in a row");
    expect(R.nightsLine(0)).toBeUndefined();
  });

  it("what kept moving, and what making it smaller leaves", () => {
    expect([...R.moveCounts(["move:12:1", "move:12:2", "move:7:3", "move:12:4", "move:x:1"])]).toEqual([
      [12, 3],
      [7, 1],
    ]);
    expect(R.smallerMinutes(120)).toBe(60);
    expect(R.smallerMinutes(45)).toBe(25);
    expect(R.smallerMinutes(20)).toBe(15);
  });

  it("the day's count for the wrap-up's title: done today against done plus still open today", () => {
    const tasks = [
      { ...base, id: 1, title: "a", status: "done", completed_at: iso("2026-12-17T11:00"), due_at: iso("2026-12-17T10:00") },
      { ...base, id: 2, title: "b", due_at: iso("2026-12-17T19:00") },
      { ...base, id: 3, title: "c", due_at: iso("2026-12-17T22:00") },
      { ...base, id: 4, title: "Asr", kind: "prayer", status: "done", completed_at: iso("2026-12-17T15:00"), due_at: iso("2026-12-17T15:00") },
      { ...base, id: 5, title: "yesterday", status: "done", completed_at: iso("2026-12-16T11:00"), due_at: iso("2026-12-16T10:00") },
    ];
    expect(R.dayCount(tasks, now)).toEqual({ done: 1, total: 3 });
  });
});

describe("Plan tomorrow in the chat", () => {
  it("wraps up today, offers the Big 3 with times, and plans tomorrow in plain code", async () => {
    const graph = task({ title: "IELTS line graph study", due_at: "2026-12-17T10:00", duration_minutes: 60, project_id: area("IELTS") });
    const reel = task({ title: "Upload reel and 3 stories", due_at: "2026-12-17T19:00", duration_minutes: 45, project_id: area("Content creation") });
    const reply = task({ title: "Reply to the course partner", due_at: "2026-12-17T20:00", anytime: true, duration_minutes: 15 });
    task({ title: "Isha", kind: "prayer", due_at: "2026-12-17T18:30" });
    task({ title: "Stretching", due_at: "2026-12-17T07:30", repeat_rule: "daily" });
    task({ title: "Group A lesson", status: "done", due_at: "2026-12-17T10:00", completed_at: iso("2026-12-17T11:30") });
    const launch = task({ title: "Launch course: landing page", priority: 1, due_at: "2026-12-19T15:00", duration_minutes: 120, project_id: area("Business") });
    const broll = task({ title: "Shoot b-roll", due_at: "2026-12-18T17:30", duration_minutes: 60, project_id: area("Content creation") });
    const now = at("2026-12-17T21:10");
    vi.setSystemTime(now);

    expect(await plan.startPlan("tomorrow", now)).toEqual({ ok: true });
    const [mine, wrap] = messages().slice(-2);
    expect(mine).toMatchObject({ role: "user", text: "Plan tomorrow" });
    expect(wrap.text).toBe("First, today. **3 tasks** are still open. Where does each go?");
    expect(wrap.card).toMatchObject({ kind: "wrapup", day: "2026-12-17", done: 1, total: 5 });
    expect((wrap.card as Extract<AppChatCard, { kind: "wrapup" }>).items.map((item) => item.title)).toEqual(["IELTS line graph study", "Upload reel and 3 stories", "Reply to the course partner"]);

    // His answer: one to tomorrow, one to Sunday, one out. The moves cost what moving after its time costs.
    expect(await plan.cardStep(wrap.id, { choices: { [graph.id]: "tomorrow", [reel.id]: "2026-12-20", [reply.id]: "drop" } }, now)).toEqual({ ok: true });
    expect(loaded(graph.id).due_at).toBe(iso("2026-12-18T10:00"));
    expect(loaded(reel.id).due_at).toBe(iso("2026-12-20T19:00"));
    expect(loaded(reply.id).status).toBe("dropped");
    expect(events().filter((event) => event.key.startsWith("move:"))).toHaveLength(2);
    const sealed = messages().find((message) => message.id === wrap.id)!.card as Extract<AppChatCard, { kind: "wrapup" }>;
    expect(sealed).toMatchObject({ sealed: true });
    expect(sealed.items.map((item) => item.chosen)).toEqual(["tomorrow", "2026-12-20", "drop"]);
    // An answered card cannot be answered again.
    expect(await plan.cardStep(wrap.id, { choices: {} }, now)).toEqual({ ok: false, error: "That one is answered already, sir." });

    // The Big 3: the urgent first, then what is on tomorrow (with its own time); each with free times and why.
    const big = lastCard();
    expect(big.text.startsWith("Now tomorrow, **Friday 18 December**.")).toBe(true);
    const card = big.card as Extract<AppChatCard, { kind: "big3" }>;
    expect(card).toMatchObject({ kind: "big3", day: "2026-12-18", points: 20, streak: 0 });
    expect(card.options.map((option) => option.title)).toEqual(["Launch course: landing page", "IELTS line graph study", "Shoot b-roll"]);
    expect(card.options[1]).toMatchObject({ fixed: true, at: iso("2026-12-18T10:00"), area: "IELTS", minutes: 60 });
    expect(card.options[0]).toMatchObject({ urgent: true, at: null });
    expect(card.options[0].slots!.length).toBeGreaterThan(0);
    expect(card.options[0].slots!.every((slot) => slot.at.startsWith("2026-12-18"))).toBe(true);

    // Three picked; the landing page at a free time. Tomorrow is planned: +20 Discipline, the plan said back.
    const [slot] = card.options[0].slots!;
    expect(await plan.cardStep(big.id, { picks: [{ id: graph.id, at: iso("2026-12-18T10:00") }, { id: launch.id, at: slot.at }, { id: broll.id, at: iso("2026-12-18T17:30") }] }, now)).toEqual({ ok: true });
    for (const one of [graph, launch, broll]) expect(loaded(one.id).big3_on).toBe("2026-12-18");
    expect(loaded(launch.id).due_at).toBe(slot.at);
    expect(events().find((event) => event.key === "plan:2026-12-18")).toMatchObject({ points: 20, category: "discipline" });
    const [said, answer] = messages().slice(-2);
    expect(said).toMatchObject({ role: "user", text: "Plan tomorrow: IELTS line graph study, Launch course: landing page, Shoot b-roll" });
    expect(answer.text).toContain("Done, sir. Friday:\n\n1. **IELTS line graph study** at 10:00\n2. **Launch course: landing page** at ");
    expect(answer.card).toEqual({ kind: "done", title: "Tomorrow planned", detail: "Friday's Big 3 are set", points: "+20 XP", streak: "1 night in a row" });
    const chosen = messages().find((message) => message.id === big.id)!.card as Extract<AppChatCard, { kind: "big3" }>;
    expect(chosen.sealed).toBe(true);
    expect(chosen.options.filter((option) => option.pick).map((option) => [option.title, option.pick])).toEqual([
      ["Launch course: landing page", 2],
      ["IELTS line graph study", 1],
      ["Shoot b-roll", 3],
    ]);
  });

  it("with nothing left today it goes straight to the Big 3; an older card left behind cannot be answered", async () => {
    const essay = task({ title: "IELTS writing: 1 essay", due_at: "2026-12-18T09:00" });
    const now = at("2026-12-17T21:00");
    vi.setSystemTime(now);
    await plan.startPlan("tomorrow", now);
    const first = lastCard();
    expect(first.card).toMatchObject({ kind: "big3" });
    expect(first.text.startsWith("Tomorrow is **Friday 18 December**.")).toBe(true);
    await plan.startPlan("tomorrow", now);
    expect(await plan.cardStep(first.id, { picks: [{ id: essay.id, at: null }] }, now)).toEqual({ ok: false, error: "A newer card took its place, sir: answer that one." });
    // One or two can be set; the plan waits for the third.
    const second = lastCard();
    expect(await plan.cardStep(second.id, { picks: [{ id: essay.id, at: iso("2026-12-18T09:00") }] }, now)).toEqual({ ok: true });
    expect(loaded(essay.id).big3_on).toBe("2026-12-18");
    expect(events().some((event) => event.key === "plan:2026-12-18")).toBe(false);
    expect(lastCard().card).toEqual({ kind: "done", title: "1 of 3 chosen", detail: "One more by 23:00 plans Friday: +20 XP", points: "1/3" });
  });

  it("his own words (typed or spoken) that plan tomorrow get the card on Tony's answer", async () => {
    const tasks = ["Essay", "Landing page", "B-roll", "Posts"].map((title, index) => task({ title, due_at: `2026-12-18T${String(9 + index * 2).padStart(2, "0")}:00` }));
    const now = at("2026-12-17T21:11");
    vi.setSystemTime(now);
    let before = await plan.big3Before(now);
    // What the model does with "tomorrow: essay at 9, landing page at 11, b-roll at 13": three big3 calls, then its answer.
    for (const one of tasks.slice(0, 3)) await setBig3(one.id, "2026-12-18", now);
    await logMessage("user", "Tomorrow: essay at 9, landing page at 11, b-roll at 13", "app");
    await logMessage("tony", "Got it, sir. Friday's three are set.", "app");
    await plan.afterWords(before, now);
    expect(messages().at(-1)!.card).toEqual({ kind: "done", title: "Tomorrow planned", detail: "Friday's Big 3 are set", points: "+20 XP", streak: "1 night in a row" });

    // Two named: the card to finish with taps, the two already in.
    vi.setSystemTime(at("2026-12-18T21:00"));
    task({ title: "Group B lesson prep", due_at: "2026-12-19T10:00" });
    before = await plan.big3Before(at("2026-12-18T21:00"));
    await setBig3(tasks[3].id, "2026-12-19", at("2026-12-18T21:00"));
    await logMessage("tony", "Posts is one of Saturday's three, sir.", "app");
    await plan.afterWords(before, at("2026-12-18T21:00"));
    const card = messages().at(-1)!.card as Extract<AppChatCard, { kind: "big3" }>;
    expect(card).toMatchObject({ kind: "big3", day: "2026-12-19", streak: 1, points: 20 });
    expect(card.options.find((option) => option.id === tasks[3].id)).toMatchObject({ pick: 1 });
  });
});

describe("Plan my week in the chat", () => {
  it("looks back, takes the priorities, places last week's unfinished, shows the week and finishes it (+80)", async () => {
    const moved = task({ title: "Write Telegram posts like Freya's Talking", due_at: "2026-12-22T11:00", duration_minutes: 60 });
    const broll = task({ title: "Shoot b-roll", due_at: "2026-12-16T19:00", duration_minutes: 60 });
    state.db.insert("week_goals", { week_start: "2026-12-14", title: "Launch beginner and elementary course", done: false });
    for (const [key, day, points, category] of [
      ["done:1:2026-12-15", "2026-12-15", 20, "work"],
      ["done:2:2026-12-16", "2026-12-16", 15, "mind"],
      ["miss:3:2026-12-17", "2026-12-17", -10, "discipline"],
      [`move:${moved.id}:1`, "2026-12-15", -5, "discipline"],
      [`move:${moved.id}:2`, "2026-12-16", -5, "discipline"],
      [`move:${moved.id}:3`, "2026-12-18", -5, "discipline"],
    ] as const) {
      state.db.insert("xp_events", { key, day, points, category, reason: key });
    }
    const now = at("2026-12-20T19:30");
    vi.setSystemTime(now);

    expect(await plan.startPlan("week", now)).toEqual({ ok: true });
    const look = lastCard();
    expect(look.text).toBe("Before the new week, a look back at **14 – 20 December**: **Work** went best (+20) and **Discipline** lost the most (−25). **One task** kept moving, so let's decide on it.");
    expect(look.card).toMatchObject({ kind: "review", week: "2026-12-14", done: 2, planned: 3, won: 35, lost: 25 });
    expect((look.card as Extract<AppChatCard, { kind: "review" }>).movers).toEqual([{ id: moved.id, title: "Write Telegram posts like Freya's Talking", moves: 3, minutes: 60 }]);

    // Made smaller: half its length.
    await plan.cardStep(look.id, { choices: { [moved.id]: "smaller" } }, now);
    expect(loaded(moved.id).duration_minutes).toBe(30);
    const priorities = lastCard();
    expect(priorities.text).toBe("Now **21 – 27 December**. First: what matters most this week? Pick up to three.");
    const options = (priorities.card as Extract<AppChatCard, { kind: "priorities" }>).options;
    expect(options.find((option) => option.title === "Launch beginner and elementary course")).toMatchObject({ picked: false, why: "Unfinished from last week" });

    // One suggested, one of his own: both become the week's priorities.
    await plan.cardStep(priorities.id, { picked: ["Launch beginner and elementary course", "IELTS 7.5"] }, now);
    expect((state.db.rows("week_goals") as { week_start: string; title: string }[]).filter((goal) => goal.week_start === "2026-12-21").map((goal) => goal.title)).toEqual(["Launch beginner and elementary course", "IELTS 7.5"]);

    // Last week's unfinished, each with free times; the b-roll to the first.
    const left = lastCard();
    const items = (left.card as Extract<AppChatCard, { kind: "unfinished" }>).items;
    expect(items.map((item) => item.title)).toEqual(["Shoot b-roll"]);
    expect(items[0].times.length).toBeGreaterThan(0);
    await plan.cardStep(left.id, { choices: { [broll.id]: items[0].times[0] } }, now);
    expect(loaded(broll.id).due_at).toBe(items[0].times[0]);

    // The week, then Finish: +80 Discipline by Monday 12:00.
    const week = lastCard();
    expect(week.card).toMatchObject({ kind: "week", week: "2026-12-21", points: 80 });
    expect((week.card as Extract<AppChatCard, { kind: "week" }>).days).toHaveLength(7);
    expect(await plan.cardStep(week.id, {}, now)).toEqual({ ok: true });
    expect(events().find((event) => event.key === "week:2026-12-21")).toMatchObject({ points: 80 });
    expect(messages().at(-1)).toMatchObject({ text: "Week set, sir. **+80 Discipline.**", card: { kind: "done", title: "Week planned", detail: "21 – 27 December", points: "+80 XP" } });
  });
});
