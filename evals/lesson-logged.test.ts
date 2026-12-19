/**
 * 19 Dec 05:25: "I have conducted a lesson, added as a task, and I have completed so that my discipline can increase
 * in my dashboard". Something he already did is said once: the task on his list it means is ticked (full points),
 * or it goes in as done (half: it was never planned), and the money comes in the same reply. Words that say money
 * was logged when nothing was saved go (18 Dec: his lesson's income was "logged", and was not).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, ChatMessage } from "../src/lib/brain/model";
import { claimsAction, claimsMoney } from "../src/lib/brain/reliability";
import { taskPoints } from "../src/lib/game-rules";
import { plannedMatch, sameThing } from "../src/lib/logged-rules";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb, script: [] as unknown[] }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));
vi.mock("../src/lib/brain/model", async (original) => ({
  ...(await original<typeof import("../src/lib/brain/model")>()),
  chat: async (_input: { messages: ChatMessage[] }) => {
    const step = state.script.shift() as Answer | undefined;
    if (step === undefined) throw new Error("eval: the scripted model has no more answers");
    return step;
  },
}));

const game = await import("../src/lib/game");
const { runTool } = await import("../src/lib/brain/tools");
const { handleMessage } = await import("../src/lib/brain/handle");

const at = (local: string) => new Date(`${local}:00+05:00`);
let callId = 0;
const tools = (...calls: [string, Record<string, unknown>][]): Answer => ({
  content: null,
  tool_calls: calls.map(([name, args]) => ({ id: `call_${++callId}`, type: "function", function: { name, arguments: JSON.stringify(args) } })),
});
const says = (content: string): Answer => ({ content });
const task = (title: string, local: string | null, extra: Record<string, unknown> = {}) =>
  state.db.insert("tasks", { title, status: local ? "todo" : "inbox", priority: 4, duration_minutes: 90, project_id: 1, due_at: local ? at(local).toISOString() : null, created_at: at("2026-12-17T09:00").toISOString(), ...extra }) as { id: number };
const rows = () => state.db.rows("tasks") as { id: number; title: string; status: string; due_at: string | null }[];
const events = () => state.db.rows("xp_events") as { key: string; points: number; category: string; reason: string }[];

async function say(message: string, now: Date, script: Answer[]) {
  vi.setSystemTime(now);
  state.script = [...script];
  const handled = await handleMessage(message, { now: () => new Date(), wait: async () => undefined });
  const first = handled[0];
  return first?.kind === "thought" ? first.thought : undefined;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("fetch", async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }));
  state.db = createFakeDb();
  state.db.insert("settings", {});
  state.db.insert("projects", { name: "Teaching", color: "#5B8BFF", sort_order: 1 });
  vi.setSystemTime(at("2026-12-16T09:00"));
  await game.startGame(at("2026-12-16T09:00"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the rules", () => {
  it("work told afterwards counts half, and never the quick cap", () => {
    expect(taskPoints({ minutes: 90 })).toBe(40);
    expect(taskPoints({ minutes: 90, logged: true })).toBe(20);
    expect(taskPoints({ minutes: 90, quick: true, logged: true })).toBe(20);
    expect(taskPoints({ minutes: 90, quick: true })).toBe(5);
  });

  it("finds the task he means by its words, never another group's or a later day's", () => {
    expect(sameThing("Lesson with Group A", "Group A lesson")).toBe(true);
    expect(sameThing("lesson", "Group B lesson")).toBe(true);
    expect(sameThing("Group B lesson", "Group A lesson")).toBe(false);
    expect(sameThing("IELTS reading", "IELTS writing: 1 essay")).toBe(false);
    const now = at("2026-12-18T18:50");
    const list = [
      { id: 1, title: "Group A lesson", status: "todo", due_at: at("2026-12-18T10:00").toISOString() },
      { id: 2, title: "Group B lesson", status: "todo", due_at: at("2026-12-18T18:00").toISOString() },
      { id: 3, title: "Group A lesson", status: "todo", due_at: at("2026-12-19T10:00").toISOString() },
      { id: 4, title: "Watch: Instagram Masterclass (Brock Johnson)", status: "inbox", due_at: null },
      { id: 5, title: "Asr", status: "todo", due_at: at("2026-12-18T15:20").toISOString(), kind: "prayer" },
    ];
    expect(plannedMatch("lesson", list, now)?.id).toBe(2);
    expect(plannedMatch("Group A lesson", list, now)?.id).toBe(1);
    expect(plannedMatch("Instagram masterclass", list, now)?.id).toBe(4);
    expect(plannedMatch("Group C lesson", list, now)).toBeUndefined();
    expect(plannedMatch("Asr", list, now)).toBeUndefined();
  });

  it("knows a claim that money was logged from a summary of it", () => {
    expect(claimsMoney("Logged 1,100,000 so'm income from the lesson.")).toBe(true);
    expect(claimsMoney("I've logged your income: 1.2m.")).toBe(true);
    expect(claimsMoney("This month you've logged 1.2m in income.")).toBe(false);
    expect(claimsMoney("Logged your lesson, sir.")).toBe(false);
    expect(claimsAction("Logged, sir.")).toBe(true);
  });
});

describe("add_task with done", () => {
  it("not on his list: added as done, for half its points, in its area", async () => {
    const now = at("2026-12-18T18:42");
    vi.setSystemTime(now);
    const result = await runTool("add_task", { title: "Lesson with Group A", duration: 90, project: "Teaching", done: true }, now, "I just finished my lesson with Group A, an hour and a half");
    expect(result).toMatchObject({ ok: true, logged: true, points: "+20 Work" });
    const made = rows().find((row) => row.title === "Lesson with Group A")!;
    expect(made.status).toBe("done");
    expect(events().find((event) => event.key.startsWith(`done:${made.id}:`))).toMatchObject({ points: 20, category: "work", reason: "Lesson with Group A (done, not planned)" });
  });

  it("on his list today: that task is ticked, with full points, and no copy is made", async () => {
    const planned = task("Group A lesson", "2026-12-18T17:00");
    const now = at("2026-12-18T18:42");
    vi.setSystemTime(now);
    const result = await runTool("add_task", { title: "Lesson with Group A", duration: 90, done: true }, now, "I finished my lesson with Group A");
    expect(result).toMatchObject({ ok: true, task_id: planned.id, ticked_planned: true, points: "+40 Work" });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].status).toBe("done");
  });

  it("a repeating lesson whose open one is from yesterday: today's counts on time, not late", async () => {
    const repeating = task("Individual lesson", "2026-12-17T16:00", { repeat_rule: "daily", duration_minutes: 60 });
    const now = at("2026-12-18T17:25");
    vi.setSystemTime(now);
    const result = await runTool("add_task", { title: "Individual lesson", duration: 60, done: true }, now, "I finished my individual lesson");
    expect(result).toMatchObject({ ok: true, task_id: repeating.id, ticked_planned: true, points: "+30 Work" });
    expect(events().find((event) => event.key.startsWith(`done:${repeating.id}:`))).toMatchObject({ points: 30, reason: "Individual lesson" });
  });

  it("a later day's lesson is left alone: today's goes in as done", async () => {
    task("Group A lesson", "2026-12-19T10:00");
    const now = at("2026-12-18T18:42");
    vi.setSystemTime(now);
    const result = await runTool("add_task", { title: "Group A lesson", duration: 90, project: "Teaching", done: true }, now, "I taught Group A today");
    expect(result).toMatchObject({ ok: true, logged: true });
    expect(rows().filter((row) => row.status === "done")).toHaveLength(1);
    expect(rows().filter((row) => row.status === "todo")).toHaveLength(1);
  });
});

describe("in one message, through Tony", () => {
  it("the lesson and its money: one receipt, Undo for the lesson, the income saved", async () => {
    const thought = await say("I just finished my lesson with Group A, an hour and a half. They paid me 1.2 million", at("2026-12-18T18:42"), [
      tools(["add_task", { title: "Lesson with Group A", duration: 90, project: "Teaching", done: true }], ["expense", { action: "income", amount: 1200000, source: "groups", note: "Group A lesson" }]),
      says("Noted, sir: +1,200,000 so'm from Group A."),
    ]);
    expect(thought?.reply).toContain("✓ **Lesson with Group A** done · +20 Work · not on your plan, so half");
    expect(thought?.reply).toContain("+1,200,000 so'm");
    expect(thought?.doneUndo).toEqual([{ taskId: expect.any(Number), created: true }]);
    expect(state.db.rows("income")).toMatchObject([{ amount: 1200000, source: "groups" }]);
  });

  it("money said to be logged when nothing was saved: the claim goes", async () => {
    const thought = await say("they paid me for the lesson", at("2026-12-18T18:50"), [says("Logged 1,100,000 so'm income from the lesson, sir.")]);
    expect(thought?.reply).not.toContain("Logged 1,100,000");
    expect(thought?.reply).toContain("I haven't logged any money yet");
    expect(state.db.rows("income")).toHaveLength(0);
  });
});
