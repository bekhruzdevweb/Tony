import { describe, expect, it } from "vitest";
import { TOOLS } from "@/lib/brain/tools";
import { buildSystemPrompt } from "@/lib/brain/prompt";
import { estimateTokens, liteRequest } from "@/lib/brain/lite";

describe("the lite request for the backup model", () => {
  const system = buildSystemPrompt({ now: new Date(), memory: [], tasks: [], projects: [] } as never);
  const tasks = Array.from({ length: 120 }, (_, i) => `#${i} A task with a fairly long title number ${i} | tomorrow 10:00 | important | notes: ${"x".repeat(150)}`).join("\n");
  const big = { stable: system.stable, live: `${system.live}\n${tasks}` };
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), content: `message ${i} ${"y".repeat(200)}` }));

  it("fits under Groq's free minute with room for the answer", () => {
    const lite = liteRequest(big, history, TOOLS);
    expect(estimateTokens(lite.system.stable, lite.system.live, lite.tools, lite.messages)).toBeLessThan(6_500);
  });
  it("keeps the tools that do nearly everything, and a forced one", () => {
    const names = liteRequest(big, history, TOOLS, "plan").tools.map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining(["add_task", "update_task", "complete_task", "set_reminder", "plan"]));
    expect(names).not.toContain("library");
  });
  it("starts the history on his message", () => {
    expect(liteRequest(big, history, TOOLS).messages[0].role).toBe("user");
  });
});
