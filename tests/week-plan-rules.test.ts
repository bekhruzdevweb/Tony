/**
 * 10 Dec, planning the week together: the pure rules behind the card.
 */
import { describe, expect, it } from "vitest";
import { buttonLabel, fallbackGroups, platformOf, sessionMinutes, settleGroups, suggestPriorities } from "../src/lib/week-plan-rules";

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

describe("one at a time (10 Dec 16:29: \"too much grouping\")", () => {
  it("knows the platform a task is for", () => {
    expect(platformOf("Write Telegram posts like Freya's Talking")).toBe("telegram");
    expect(platformOf("Upload reel to Instagram and 3 stories")).toBe("instagram");
    expect(platformOf("Post a video on YouTube")).toBe("youtube");
    expect(platformOf("Shoot this kind of b-roll")).toBeUndefined();
  });

  it("without the model, every task is on its own, the one that matters most first", () => {
    const groups = fallbackGroups([task(1, "Shoot this kind of b-roll"), task(2, "Post a video on YouTube", { priority: 1 }), task(3, "IELTS line graph study")]);
    expect(groups.map((group) => [group.name, group.ids])).toEqual([
      ["Post a video on YouTube", [2]],
      ["Shoot this kind of b-roll", [1]],
      ["IELTS line graph study", [3]],
    ]);
  });

  it("the model's sitting is kept to the rules: platforms apart, a video to watch alone, three at most", () => {
    // His case (the card at 16:25): Telegram posts are not part of the Instagram reel, YouTube is its own, and a
    // task naming no platform is not guessed into one of three.
    const tasks = [
      task(1, "Write Telegram posts like Freya's Talking"),
      task(2, "Shoot this kind of b-roll"),
      task(3, "Upload reel to Instagram and 3 stories"),
      task(4, "Post a video on YouTube"),
      task(5, "Watch: Instagram Masterclass (Brock Johnson)"),
    ];
    const groups = settleGroups([{ name: "Content creation", ids: [1, 2, 3, 4, 5, 99, 1] }], tasks);
    expect(groups.map((group) => [group.name, group.ids])).toEqual([
      ["Write Telegram posts like Freya's Talking", [1]],
      ["Shoot this kind of b-roll", [2]],
      ["Upload reel to Instagram and 3 stories", [3]],
      ["Post a video on YouTube", [4]],
      ["Watch: Instagram Masterclass (Brock Johnson)", [5]],
    ]);
    // The steps of one reel stay together, with what made them one sitting.
    const reel = settleGroups([{ name: "Instagram reel", ids: [2, 3], note: "shoot it, then post it" }], tasks.slice(1, 3));
    expect(reel).toEqual([{ name: "Instagram reel", ids: [2, 3], minutes: expect.any(Number), note: "shoot it, then post it" }]);
    const four = [1, 2, 3, 4].map((id) => task(id, `Film part ${id} of the grammar reel`));
    expect(settleGroups([{ name: "Grammar reel", ids: [1, 2, 3, 4] }], four).map((group) => group.ids)).toEqual([[1, 2, 3], [4]]);
  });

  it("a task the model left out comes on its own at the end; a sitting of one is named by its task", () => {
    const tasks = [task(1, "Shoot this kind of b-roll"), task(2, "Post a video on YouTube"), task(3, "IELTS line graph study")];
    const groups = settleGroups([{ name: "Reel", ids: [1] }, { name: "", ids: [] }], tasks);
    expect(groups.map((group) => [group.name, group.ids])).toEqual([
      ["Shoot this kind of b-roll", [1]],
      ["Post a video on YouTube", [2]],
      ["IELTS line graph study", [3]],
    ]);
  });

  it("a task takes its own length; a sitting its tasks' together, between 45 minutes and 3 hours", () => {
    expect(sessionMinutes([{ title: "Buy milk", duration_minutes: 15 }])).toBe(15);
    expect(sessionMinutes([{ title: "Buy milk", duration_minutes: 10 }, { title: "Buy bread", duration_minutes: 10 }])).toBe(45);
    expect(sessionMinutes([{ title: "Shoot b-roll" }, { title: "Post a video on YouTube" }, { title: "Write a script" }])).toBe(180);
  });

  it("a button keeps whole words", () => {
    expect(buttonLabel("Launch beginner and elementary course")).toBe("Launch beginner and elementary course");
    expect(buttonLabel("Watch: Instagram Masterclass (Brock Johnson) part two")).toBe("Watch: Instagram Masterclass (Brock…");
  });
});
