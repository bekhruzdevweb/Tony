/**
 * 10 Dec, planning the week together: the pure rules behind the card.
 */
import { describe, expect, it } from "vitest";
import { buttonLabel, fallbackGroups, sessionMinutes, settleGroups, suggestPriorities, themeOf } from "../src/lib/week-plan-rules";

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

describe("themes", () => {
  it("Instagram, Telegram and YouTube work is content creation; IELTS is its own; watching is the watch list", () => {
    expect(themeOf("Write Telegram posts like Freya's Talking").name).toBe("Content creation");
    expect(themeOf("Upload reel to Instagram and 3 stories").name).toBe("Content creation");
    expect(themeOf("Shoot this kind of b-roll").name).toBe("Content creation");
    expect(themeOf("IELTS line graph study").name).toBe("IELTS");
    expect(themeOf("Watch: Instagram Masterclass (Brock Johnson)").name).toBe("Watch list");
    expect(themeOf("Buy a zippered shirt").name).toBe("Errands");
  });

  it("without the model, tasks group by theme, largest first", () => {
    const groups = fallbackGroups([task(1, "Shoot this kind of b-roll"), task(2, "Post a video on YouTube"), task(3, "IELTS line graph study"), task(4, "Update about me post on Instagram")]);
    expect(groups.map((group) => [group.name, group.ids])).toEqual([
      ["Content creation", [1, 2, 4]],
      ["IELTS", [3]],
    ]);
  });

  it("the model's groups are made safe: unknown and repeated ids go, a task it forgot is placed by theme", () => {
    const tasks = [task(1, "Shoot this kind of b-roll"), task(2, "Post a video on YouTube"), task(3, "IELTS line graph study")];
    const groups = settleGroups([{ name: "Content creation", emoji: "📸", ids: [1, 99, 1] }, { name: "", ids: [] }], tasks);
    expect(groups.map((group) => [group.name, group.ids])).toEqual([
      ["Content creation", [1, 2]],
      ["IELTS", [3]],
    ]);
  });

  it("a session is its tasks' lengths together, between 45 minutes and 3 hours", () => {
    expect(sessionMinutes([{ title: "Buy milk" }])).toBe(45);
    expect(sessionMinutes([{ title: "Shoot b-roll" }, { title: "Post a video on YouTube" }, { title: "Write a script" }])).toBe(180);
  });

  it("a button keeps whole words", () => {
    expect(buttonLabel("Launch beginner and elementary course")).toBe("Launch beginner and elementary course");
    expect(buttonLabel("Watch: Instagram Masterclass (Brock Johnson) part two")).toBe("Watch: Instagram Masterclass (Brock…");
  });
});
