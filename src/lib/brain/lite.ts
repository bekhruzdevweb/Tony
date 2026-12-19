import type { ChatMessage, SystemPrompt, ToolDefinition } from "./model";

/**
 * A small version of Tony's request, for a provider with a small allowance.
 *
 * Groq's free tier takes 8,000 tokens a minute for the whole request, and
 * Tony's full one (prompt, 22 tools, tasks) is about 16,800: it was refused
 * with a 413 and he went silent (7 Dec) once Claude's credit ran out. The lite
 * request keeps his persona, the core rules, today's picture and the tools
 * that do nearly everything; the rest stays one message away.
 */

/** Rough size of a request: JSON text at about 3.5 characters a token. */
export const estimateTokens = (...parts: unknown[]) => Math.ceil(parts.reduce<number>((sum, part) => sum + (typeof part === "string" ? part : JSON.stringify(part)).length, 0) / 3.5);

/** What the whole request may weigh by this estimate. Real counts run about 20% higher (7 Dec: 16,800 real against about 14,000 estimated), and the answer's own allowance counts too, so 5,000 here is about 6,000 real + 1,000 for the answer, inside the 8,000 minute. */
export const LITE_BUDGET_TOKENS = 5_000;

const CORE_TOOLS = ["add_task", "update_task", "complete_task", "list_tasks", "set_reminder", "subtask", "remember", "big3", "week_goal", "week_talk", "week_plan", "cycle", "expense", "prayer", "ask", "undo", "report_mistake"];

const LITE_RULES = `You are Tony: Behruzbek's sharp, warm, witty companion and task manager. Speak English, short and plain. Call him "sir" now and then, not in every reply.
You are running on a small backup brain, so keep to the essentials.
- To change anything (add, move, finish, rename, remind, remember) CALL the tool; never say it is done without calling it. Tasks are referred to by their #id from the list below.
- A task he gives with no time goes to his inbox (add_task without due_at); never ask for a time he did not offer.
- A vague goal ("change my bio") is not a clear one: suggest a clearer version in one line, and save it once he agrees.
- Times are Asia/Tashkent. Dates are written YYYY-MM-DD, times 24-hour.
- Workouts stay on their day: never move a skipped workout to another day.
- Answer from the lists below; if something is not there, say you cannot see it and offer list_tasks. Never invent tasks, times or numbers.
- No markdown stars. Keep replies to a few lines.`;

/** The first sentence of a description, cut short. */
const brief = (text: string, max = 150) => {
  const first = text.split(/(?<=[.!?])\s/)[0] ?? text;
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
};

function slimProperties(properties: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties ?? {})) {
    const spec = (value ?? {}) as Record<string, unknown>;
    const slim: Record<string, unknown> = { type: spec.type };
    if (spec.enum) slim.enum = spec.enum;
    if (spec.items) slim.items = spec.items;
    if (typeof spec.description === "string") slim.description = brief(spec.description, 90);
    out[key] = slim;
  }
  return out;
}

export function liteTools(tools: ToolDefinition[], force?: string): ToolDefinition[] {
  return tools
    .filter((definition) => CORE_TOOLS.includes(definition.function.name) || definition.function.name === force)
    .map((definition) => {
      const parameters = definition.function.parameters as { properties?: Record<string, unknown>; required?: string[] };
      return {
        type: "function" as const,
        function: {
          name: definition.function.name,
          description: brief(definition.function.description),
          parameters: { type: "object", properties: slimProperties(parameters.properties), required: parameters.required ?? [] },
        },
      };
    });
}

/** The live part (now, tasks, memory) cut at a line break so it fits `maxChars`. */
function cutLines(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  return `${cut.slice(0, cut.lastIndexOf("\n") > 0 ? cut.lastIndexOf("\n") : maxChars)}\n(more tasks exist: use list_tasks)`;
}

/** The last few turns, starting on a user message so no tool result is left without its call. */
function recent(messages: ChatMessage[], keep: number): ChatMessage[] {
  let tail = messages.slice(-keep);
  while (tail.length > 1 && tail[0].role !== "user") tail = tail.slice(1);
  return tail;
}

export function liteRequest(system: SystemPrompt, messages: ChatMessage[], tools: ToolDefinition[], force?: string) {
  const lite = liteTools(tools, force);
  let keep = 8;
  let liveChars = 9_000;
  let chosen = recent(messages, keep);
  let prompt: SystemPrompt = { stable: LITE_RULES, live: cutLines(system.live, liveChars) };
  // Shrink the tasks, then the history, until it fits.
  while (estimateTokens(prompt.stable, prompt.live, lite, chosen) > LITE_BUDGET_TOKENS && (liveChars > 2_500 || keep > 2)) {
    if (liveChars > 2_500) liveChars -= 1_500;
    else keep -= 2;
    chosen = recent(messages, keep);
    prompt = { stable: LITE_RULES, live: cutLines(system.live, liveChars) };
  }
  return { system: prompt, messages: chosen, tools: lite };
}
