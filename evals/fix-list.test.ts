/**
 * 19 Dec 05:25: "sometimes I'm telling his mistakes, but he's not listening, he's not acting like you and trying to
 * fix". A correction is put right and kept as a lesson; a fault in Tony's code goes on the fix list with the
 * conversation; "I'll learn from that" with nothing kept is never said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, ChatMessage } from "../src/lib/brain/model";
import { echoesHim, promisesToLearn, statedByHim } from "../src/lib/brain/reliability";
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

const { runTool } = await import("../src/lib/brain/tools");
const { handleMessage } = await import("../src/lib/brain/handle");
const { fixList, setFixStatus, saveMistake } = await import("../src/lib/mistakes");
const { fixesForClaude } = await import("../src/components/app/learned");

const at = (local: string) => new Date(`${local}:00+05:00`);
let callId = 0;
const tools = (...calls: [string, Record<string, unknown>][]): Answer => ({
  content: null,
  tool_calls: calls.map(([name, args]) => ({ id: `call_${++callId}`, type: "function", function: { name, arguments: JSON.stringify(args) } })),
});
const says = (content: string): Answer => ({ content });
const said = (role: "user" | "tony", text: string, when: string) => state.db.insert("messages", { role, text, channel: "telegram", created_at: at(when).toISOString() });

async function say(message: string, now: Date, script: Answer[]) {
  vi.setSystemTime(now);
  state.script = [...script];
  const handled = await handleMessage(message, { now: () => new Date(), wait: async () => undefined });
  const first = handled[0];
  return first?.kind === "thought" ? first.thought : undefined;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
});
afterEach(() => vi.useRealTimers());

describe("the rules", () => {
  it("a lesson in Tony's words is kept when it comes from what he said", () => {
    const his = "I have conducted a lesson, added as a task, and I have completed so that my discipline can increase";
    const lesson = "Lesson: a lesson he taught goes in as done, with the money it brought.";
    expect(statedByHim(lesson, his)).toBe(false);
    expect(echoesHim(lesson, his)).toBe(true);
    expect(echoesHim("Lesson: always answer in Russian.", his)).toBe(false);
  });

  it("knows a promise to learn", () => {
    expect(promisesToLearn("Sorry, sir. I'll learn from that.")).toBe(true);
    expect(promisesToLearn("It won’t happen again.")).toBe(true);
    expect(promisesToLearn("I'll keep it in mind.")).toBe(true);
    expect(promisesToLearn("You can learn more on the page.")).toBe(false);
  });
});

describe("the fix list", () => {
  it("report_mistake keeps the line and the conversation around it, open", async () => {
    vi.setSystemTime(at("2026-12-19T21:04"));
    said("tony", "🌙 Evening review", "2026-12-19T21:00");
    said("user", "why did I get three messages at 21:00?", "2026-12-19T21:04");
    expect(await runTool("report_mistake", { summary: "Three messages at 21:00 instead of one" }, at("2026-12-19T21:04"))).toMatchObject({ ok: true, reported: true });
    const [row] = state.db.rows("mistakes") as { summary: string; source: string; status: string; his_text: string; context: { messages: unknown[] } }[];
    expect(row).toMatchObject({ summary: "Three messages at 21:00 instead of one", source: "words", status: "open", his_text: "why did I get three messages at 21:00?" });
    expect(row.context.messages).toHaveLength(2);
    expect(await runTool("report_mistake", { summary: " " }, at("2026-12-19T21:04"))).toMatchObject({ ok: false });
  });

  it("open ones first; a line marked fixed moves down; the open ones copy as text for Claude", async () => {
    vi.setSystemTime(at("2026-12-19T06:00"));
    said("user", "he deleted all my messages", "2026-12-19T05:20");
    await saveMistake(undefined, undefined, { summary: "Deleted my messages after answering", source: "words" });
    said("user", "it heard my lesson as a voice test", "2026-12-19T05:30");
    await saveMistake(undefined, undefined, { summary: "Heard my lesson voice note as a voice test", source: "words" });
    const [first] = await fixList();
    expect(first.summary).toBe("Heard my lesson voice note as a voice test");
    const deleted = (await fixList()).find((fix) => fix.summary.startsWith("Deleted"))!;
    expect(await setFixStatus(deleted.id, "fixed", at("2026-12-19T06:10"))).toEqual({ ok: true });
    const list = await fixList();
    expect(list.map((fix) => [fix.summary, fix.status])).toEqual([
      ["Heard my lesson voice note as a voice test", "open"],
      ["Deleted my messages after answering", "fixed"],
    ]);
    const text = fixesForClaude(list);
    expect(text).toContain("Tony's fix list: 1 open");
    expect(text).toContain("1. Heard my lesson voice note as a voice test");
    expect(text).toContain("He said: it heard my lesson as a voice test");
    expect(text).not.toContain("Deleted my messages");
  });
});

describe("a correction, through Tony", () => {
  it("put right and kept as a lesson: the receipt says so, and the page's button comes with it", async () => {
    const thought = await say("I told you, a lesson I taught goes in as done with its money", at("2026-12-19T10:03"), [
      tools(["remember", { fact: "Lesson: a lesson he taught goes in as done, with its money.", layer: "always" }]),
      says("You're right, sir."),
    ]);
    expect(thought?.reply).toContain("📘 Lesson kept: _a lesson he taught goes in as done, with its money._");
    expect(thought?.learned).toBe("lesson");
    expect(state.db.rows("memory")).toMatchObject([{ fact: "Lesson: a lesson he taught goes in as done, with its money.", layer: "always" }]);
  });

  it("a fault in the code goes on the fix list, said as it is", async () => {
    const thought = await say("why did I get three messages at 21:00?", at("2026-12-19T21:04"), [
      tools(["report_mistake", { summary: "Three messages at 21:00 instead of one" }]),
      says("That one is my code, sir, so I can't change it from the chat. It's on the fix list for the next update."),
    ]);
    expect(thought?.learned).toBe("fix");
    expect(thought?.reply).toContain("fix list");
    expect(state.db.rows("mistakes")).toHaveLength(1);
  });

  it("'I'll learn from that' with nothing kept: those words go", async () => {
    const thought = await say("you got that wrong again", at("2026-12-19T10:10"), [says("My apologies, sir. I'll learn from that.")]);
    expect(thought?.reply).not.toContain("learn from that");
  });
});
