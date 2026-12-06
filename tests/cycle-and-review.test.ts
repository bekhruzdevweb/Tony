import { describe, expect, it } from "vitest";
import { cycleHeadline, cycleMorning, cyclePrompt, cycleStatus } from "@/lib/cycle-rules";
import { factsForPrompt, historyFacts, opener, type WeekFacts } from "@/lib/week-review-rules";
import type { HistoryEntry } from "@/lib/history-rules";

describe("the 12-week year", () => {
  it("counts the days left, today included", () => {
    expect(cycleStatus("2026-12-07", "2026-12-07")).toMatchObject({ day: 1, left: 84, week: 1, state: "running", ends: "2027-02-28" });
    expect(cycleStatus("2026-12-07", "2027-01-23")).toMatchObject({ day: 48, left: 37, week: 7 });
    expect(cycleStatus("2026-12-07", "2027-02-28")).toMatchObject({ day: 84, left: 1, week: 12 });
  });
  it("knows before and after", () => {
    expect(cycleStatus("2026-12-10", "2026-12-07")).toMatchObject({ state: "ahead", startsIn: 3 });
    expect(cycleStatus("2026-12-07", "2027-03-01")).toMatchObject({ state: "over", left: 0 });
  });
  it("words the morning line and Tony's note", () => {
    const status = cycleStatus("2026-12-07", "2027-01-23");
    expect(cycleHeadline(status)).toBe("37 days left (week 7 of 12)");
    expect(cycleMorning(status, [{ id: 1, title: "Launch the app", done: false }, { id: 2, title: "Read 6 books", done: true }])).toBe("🎯 12-week year: 37 days left (week 7 of 12)\n☐ Launch the app · ☑ Read 6 books");
    expect(cyclePrompt(undefined, [], "2026-12-07")).toMatch(/not started/);
    expect(cyclePrompt("2026-12-07", [{ id: 4, title: "Launch", done: false }], "2026-12-08")).toMatch(/#c4 ☐ Launch/);
  });
});

const update = (id: number, before: Record<string, unknown>, after: Record<string, unknown>): HistoryEntry => ({ id, task_id: id, action: "update", before: { title: "Supabase", ...before }, after: { title: "Supabase", ...after }, created_at: "2026-12-06T10:00:00Z", undone_at: null });

describe("the Sunday talk's facts", () => {
  it("counts moves per task, skips and drops from the history", () => {
    const entries = [
      ...[1, 2, 3, 4].map((n) => ({ ...update(1, { due_at: `2026-12-0${n}T10:00:00Z`, status: "todo" }, { due_at: `2026-12-0${n + 1}T10:00:00Z`, status: "todo" }), id: n })),
      update(2, { status: "todo", due_at: "2026-12-02T10:00:00Z" }, { status: "skipped", due_at: "2026-12-02T10:00:00Z" }),
      update(3, { status: "todo" }, { status: "dropped" }),
    ];
    const facts = historyFacts(entries);
    expect(facts.moved).toEqual([{ title: "Supabase", times: 4 }]);
    expect(facts.skipped).toEqual(["Supabase"]);
    expect(facts.dropped).toBe(1);
  });
  const facts: WeekFacts = { done: 12, added: 9, overdue: 3, staleInbox: 8, moved: [{ title: "Buy Supabase Pro", times: 4 }], movedTasks: 6, skipped: ["Workout: Legs B"], dropped: 1, goalsDone: 1, goalsTotal: 3, cycle: "37 days left (week 7 of 12)" };
  it("opens with what really happened and one open question", () => {
    const text = opener(facts);
    expect(text).toMatch(/moved \*\*Buy Supabase Pro\*\* 4 times/);
    expect(text).toMatch(/skipped \*\*Workout: Legs B\*\*/);
    expect(text).toMatch(/1 of 3 done/);
    expect(text).toMatch(/What is really in the way/);
  });
  it("gives the model the same facts", () => {
    expect(factsForPrompt(facts)).toMatch(/Buy Supabase Pro \(4x\)/);
  });
});
