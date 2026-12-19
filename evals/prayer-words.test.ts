/**
 * 17 Dec: Tony marks a prayer when told ("I prayed Dhuhr", "peshinni o'qidim"), exactly as the prayer's button does,
 * for the same points; and voice notes are told the prayers' names, so "Dhuhr" is not heard as "Mai".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerNamed, vocabularyEcho } from "../src/lib/prayer-rules";
import { createFakeDb, type FakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: undefined as unknown as FakeDb }));

vi.mock("../src/lib/db", () => ({
  requireDb: () => state.db.client,
  getDb: () => state.db.client,
  isDatabaseReady: async () => true,
}));

const game = await import("../src/lib/game");
const { runTool } = await import("../src/lib/brain/tools");

const at = (local: string) => new Date(`${local}:00+05:00`);
const prayer = (title: string, local: string) => state.db.insert("tasks", { title, kind: "prayer", status: "todo", priority: 4, due_at: at(local).toISOString(), created_at: at("2026-12-17T03:00").toISOString() }) as { id: number };
const events = () => state.db.rows("xp_events") as { key: string; points: number; category: string }[];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  state.db = createFakeDb();
  state.db.insert("settings", {});
  vi.setSystemTime(at("2026-12-16T09:00"));
  await game.startGame(at("2026-12-16T09:00"));
});
afterEach(() => vi.useRealTimers());

describe("the prayers by his names", () => {
  it("knows the Uzbek and Russian names and the spellings", () => {
    expect(["peshin", "Zuhr", "Dhuhr", "зухр"].map(prayerNamed)).toEqual(["Dhuhr", "Dhuhr", "Dhuhr", "Dhuhr"]);
    expect(["Bomdod", "fajr", "Shom", "Xufton", "хуфтон", "asr"].map(prayerNamed)).toEqual(["Fajr", "Fajr", "Maghrib", "Isha", "Isha", "Asr"]);
    expect(prayerNamed("lunch")).toBeUndefined();
  });

  it("the transcription prompt read back on silence counts as nothing said", () => {
    expect(vocabularyEcho("Fajr, Dhuhr, Asr, Maghrib, Isha.")).toBe(true);
    expect(vocabularyEcho("Tony, Big 3.")).toBe(true);
    expect(vocabularyEcho("I prayed Dhuhr")).toBe(false);
    expect(vocabularyEcho("")).toBe(false);
  });
});

describe("marking a prayer in words", () => {
  it("marks it as the button does, for the same points, once; not before its time", async () => {
    prayer("Fajr", "2026-12-17T06:10");
    const dhuhr = prayer("Dhuhr", "2026-12-17T12:09");
    prayer("Asr", "2026-12-17T15:20");
    const now = at("2026-12-17T12:40");
    vi.setSystemTime(now);
    expect(await runTool("prayer", { name: "Peshin" }, now)).toEqual({ ok: true, prayer: "Dhuhr", marked: true, points: "+10 Faith", line: "🕌 ✓ **Dhuhr** marked · +10 Faith" });
    expect((state.db.rows("tasks") as { id: number; status: string }[]).find((row) => row.id === dhuhr.id)!.status).toBe("done");
    expect(events().find((event) => event.key === "prayer:2026-12-17:Dhuhr")).toMatchObject({ points: 10, category: "faith" });
    expect(await runTool("prayer", { name: "Dhuhr" }, now)).toEqual({ ok: true, prayer: "Dhuhr", note: "it was already marked", line: "🕌 **Dhuhr** was already marked" });
    expect(await runTool("prayer", { name: "Asr" }, now)).toMatchObject({ ok: false, error: expect.stringContaining("its time has not come yet") });
    // Fajr told 31 minutes after its time ended (Dhuhr began 12:09), past the half hour's grace: marked, earning nothing.
    expect(await runTool("prayer", { name: "Bomdod" }, now)).toEqual({ ok: true, prayer: "Fajr", marked: true, line: "🕌 ✓ **Fajr** marked · after its time (Dhuhr began 12:09), so no points" });
    expect(await runTool("prayer", { name: "lunch" }, now)).toMatchObject({ ok: false });
  });

  it("after midnight, last night's Isha is yesterday's", async () => {
    prayer("Isha", "2026-12-17T18:40");
    const now = at("2026-12-18T00:30");
    vi.setSystemTime(now);
    expect(await runTool("prayer", { name: "Xufton" }, now)).toEqual({ ok: true, prayer: "Isha", marked: true, points: "+10 Faith", line: "🕌 ✓ **Isha** marked · +10 Faith" });
  });
});
