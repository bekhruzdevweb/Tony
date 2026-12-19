/**
 * 19 Dec 17:40: "I prayed asr broo", four minutes after Maghrib began. Tony answered "Well done, sir." without saying
 * which prayer it marked, the record showed "−15 Asr not marked", and when he showed it, Tony guessed what it had
 * done ("I only said well done and never marked it"). Now: the prayer he names is the one marked, a prayer told
 * within half an hour after its time still counts (the −15 is taken back), every mark is shown from the record,
 * "I haven't prayed X" unmarks, and Tony is given today's prayers and the recent record instead of guessing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, ChatMessage } from "../src/lib/brain/model";
import { prayersIn } from "../src/lib/prayer-rules";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb, script: [] as unknown[], prompts: [] as string[] }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));
vi.mock("../src/lib/brain/model", async (original) => ({
  ...(await original<typeof import("../src/lib/brain/model")>()),
  chat: async (input: { messages: ChatMessage[]; system?: string }) => {
    state.prompts.push(JSON.stringify(input));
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
const prayer = (title: string, local: string) => state.db.insert("tasks", { title, kind: "prayer", status: "todo", priority: 4, due_at: at(local).toISOString(), created_at: at("2026-12-19T03:00").toISOString() }) as { id: number };
const events = () => state.db.rows("xp_events") as { key: string; points: number; reason: string }[];
const statusOf = (id: number) => (state.db.rows("tasks") as { id: number; status: string }[]).find((row) => row.id === id)!.status;

let asr: { id: number };
let maghrib: { id: number };
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
  state.prompts = [];
  vi.setSystemTime(at("2026-12-18T09:00"));
  await game.startGame(at("2026-12-18T09:00"));
  prayer("Dhuhr", "2026-12-19T12:37");
  asr = prayer("Asr", "2026-12-19T15:20");
  maghrib = prayer("Maghrib", "2026-12-19T17:36");
  prayer("Isha", "2026-12-19T18:55");
  // 17:36: Maghrib begins, and the tick counts Asr as not marked.
  vi.setSystemTime(at("2026-12-19T17:36"));
  await game.settlePrayers((await game.gameState())!, at("2026-12-19T17:36"));
});
afterEach(() => vi.useRealTimers());

describe("the prayer he names", () => {
  it("his words name it, with Uzbek and Russian endings", () => {
    expect(prayersIn("I prayed asr broo")).toEqual(["Asr"]);
    expect(prayersIn("peshin va asrni o'qidim")).toEqual(["Dhuhr", "Asr"]);
    expect(prayersIn("shomni o'qidim")).toEqual(["Maghrib"]);
    expect(prayersIn("I prayed")).toEqual([]);
  });

  it("told four minutes after its time: Asr is marked, it counts, and its −15 is taken back", async () => {
    expect(events().find((event) => event.key === "prayer:2026-12-19:Asr")).toMatchObject({ points: -15 });
    const now = at("2026-12-19T17:40");
    vi.setSystemTime(now);
    // The model chose Maghrib; his words named Asr, and Asr is the one marked.
    const result = await runTool("prayer", { name: "Maghrib" }, now, "I prayed asr broo");
    expect(result).toMatchObject({ ok: true, prayer: "Asr", points: "+10 Faith", line: "🕌 ✓ **Asr** marked · +10 Faith · told 4 min after its time (Maghrib began 17:36), so it still counts and the −15 is gone" });
    expect(statusOf(asr.id)).toBe("done");
    expect(statusOf(maghrib.id)).toBe("todo");
    expect(events().filter((event) => event.key === "prayer:2026-12-19:Asr")).toEqual([expect.objectContaining({ points: 10, reason: "Prayed Asr (told 4 min after)" })]);
  });

  it("told after the half hour: marked, no points, and the −15 stays", async () => {
    const now = at("2026-12-19T18:10");
    vi.setSystemTime(now);
    expect(await runTool("prayer", { name: "Asr" }, now, "asr o'qidim")).toMatchObject({ ok: true, prayer: "Asr", line: "🕌 ✓ **Asr** marked · after its time (Maghrib began 17:36), so no points" });
    expect(events().filter((event) => event.key === "prayer:2026-12-19:Asr")).toEqual([expect.objectContaining({ points: -15 })]);
  });

  it("'I haven't prayed Maghrib yet' unmarks it, and its +10 goes", async () => {
    const now = at("2026-12-19T17:41");
    vi.setSystemTime(now);
    await runTool("prayer", { name: "Maghrib" }, now, "I prayed maghrib");
    expect(events().find((event) => event.key === "prayer:2026-12-19:Maghrib")).toMatchObject({ points: 10 });
    expect(await runTool("prayer", { name: "Maghrib", action: "unmark" }, now, "I haven't prayed maghrib yet")).toMatchObject({ ok: true, unmarked: true, line: "🕌 ↩ **Maghrib** back to not prayed · its points are taken back" });
    expect(statusOf(maghrib.id)).toBe("todo");
    expect(events().find((event) => event.key === "prayer:2026-12-19:Maghrib")).toBeUndefined();
  });
});

describe("through Tony", () => {
  it("the reply shows which prayer was marked, from the record, not only 'Well done'", async () => {
    vi.setSystemTime(at("2026-12-19T17:40"));
    state.script = [tools(["prayer", { name: "Maghrib", reply: "Well done, sir." }]), says("Well done, sir.")];
    const [handled] = await handleMessage("I prayed asr broo", { now: () => new Date(), wait: async () => undefined });
    const reply = handled?.kind === "thought" ? handled.thought.reply : "";
    expect(reply).toContain("🕌 ✓ **Asr** marked · +10 Faith");
    expect(reply).not.toContain("Maghrib**");
  });

  it("Tony is told today's prayers as they stand and what changed lately, so it answers from the record", async () => {
    vi.setSystemTime(at("2026-12-19T17:40"));
    await runTool("prayer", { name: "Maghrib" }, at("2026-12-19T17:40"), "I prayed maghrib");
    state.db.insert("task_history", { task_id: maghrib.id, action: "update", before: { title: "Maghrib", status: "todo" }, after: { title: "Maghrib", status: "done" }, created_at: at("2026-12-19T17:40").toISOString() });
    vi.setSystemTime(at("2026-12-19T17:41"));
    state.script = [says("You're right, sir.")];
    await handleMessage("here u said not marked", { now: () => new Date(), wait: async () => undefined });
    const prompt = state.prompts.map((raw) => JSON.parse(raw) as unknown).map((input) => JSON.stringify(input).replace(/\\n/g, "\n")).join("\n");
    expect(prompt).toContain("Asr 15:20: ✗ not marked in time (−15)");
    expect(prompt).toMatch(/Maghrib 17:36: ✓ marked \d\d:\d\d/);
    expect(prompt).toContain("Isha 18:55: not yet");
    expect(prompt).toContain("17:40 Maghrib: done");
  });
});
