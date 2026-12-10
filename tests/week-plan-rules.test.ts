/**
 * 10 Dec, planning the week together: the pure rules behind the card.
 */
import { describe, expect, it } from "vitest";
import { buttonLabel, isUrgent, planningOrder, suggestPriorities, taskMinutes, upgradeFlow, type Flow } from "../src/lib/week-plan-rules";

const task = (id: number, title: string, extra: Record<string, unknown> = {}) => ({ id, title, priority: 4, due_at: `2026-12-0${(id % 9) + 1}T10:00:00Z`, ...extra });

describe("the priorities Tony suggests", () => {
  const overdue = [
    task(1, "Write Telegram posts like Freya's Talking", { due_at: "2026-12-04T15:00:00Z" }),
    task(2, "IELTS line graph study", { due_at: "2026-12-08T02:00:00Z" }),
    task(3, "Launch beginner and elementary course", { priority: 2, due_at: "2026-12-09T07:00:00Z" }),
    task(4, "Daily stretching", { repeat_rule: "daily", priority: 1 }),
  ];

  it("urgent first, then what serves his 12-week goal (IELTS 8.0), never a routine", () => {
    expect(suggestPriorities({ unfinishedGoals: [], overdue, focus: ["IELTS 8.0"] })).toEqual(["Launch beginner and elementary course", "IELTS line graph study"]);
  });

  it("last week's outcomes left unfinished come first; what he already chose is not offered again", () => {
    expect(suggestPriorities({ unfinishedGoals: ["Post 4 reels"], overdue, chosen: ["Launch beginner and elementary course"] })).toEqual(["Post 4 reels", "Write Telegram posts like Freya's Talking"]);
  });
});

describe("the list (10 Dec 17:28: \"he might be sending me a list … and ask when to plan each one\")", () => {
  it("shows his main priority first, then by priority, then the oldest", () => {
    const tasks = [task(1, "Shoot this kind of b-roll", { due_at: "2026-12-07T10:00:00Z" }), task(2, "Post a video on YouTube", { priority: 1 }), task(3, "IELTS line graph study", { due_at: "2026-12-05T10:00:00Z" }), task(4, "Launch the course", { main_priority: true })];
    expect(planningOrder(tasks).map((entry) => entry.id)).toEqual([4, 2, 3, 1]);
  });

  it("urgent is his main priority, or priority 1 or 2", () => {
    expect(isUrgent({ priority: 2 })).toBe(true);
    expect(isUrgent({ priority: 4, main_priority: true })).toBe(true);
    expect(isUrgent({ priority: 3 })).toBe(false);
  });

  it("a task takes its own length, or a guess from its title, between 15 minutes and 3 hours", () => {
    expect(taskMinutes({ title: "Buy milk", duration_minutes: 10 })).toBe(15);
    expect(taskMinutes({ title: "Shoot b-roll", duration_minutes: 90 })).toBe(90);
    expect(taskMinutes({ title: "Write the book", duration_minutes: 600 })).toBe(180);
  });

  it("a planning begun as themes earlier that day goes on as the list, keeping what was set", () => {
    const flow: Flow = {
      at: "2026-12-10T11:25:00Z",
      facts: "",
      mode: "replan",
      stage: "group",
      week: "2026-12-07",
      suggestions: [],
      groups: [
        { name: "Content creation", emoji: "📸", ids: [1, 2], minutes: 120 },
        { name: "IELTS", emoji: "📚", ids: [3], minutes: 60 },
        { name: "Watch list", emoji: "🎧", ids: [4], minutes: 45 },
      ],
      group: 2,
      sessions: [{ group: 0, at: "2026-12-11T14:00:00Z" }],
      someday: [1],
    };
    const upgraded = upgradeFlow(flow);
    expect(upgraded).toMatchObject({ stage: "left", items: [1, 2, 3, 4], planned: { "1": "2026-12-11T14:00:00Z", "2": "2026-12-11T14:00:00Z" }, someday: [3], skipped: [] });
    expect(upgraded.groups).toBeUndefined();
    expect(upgradeFlow(upgraded)).toBe(upgraded);
  });

  it("a button keeps whole words", () => {
    expect(buttonLabel("Launch beginner and elementary course")).toBe("Launch beginner and elementary course");
    expect(buttonLabel("Watch: Instagram Masterclass (Brock Johnson) part two")).toBe("Watch: Instagram Masterclass (Brock…");
  });
});
