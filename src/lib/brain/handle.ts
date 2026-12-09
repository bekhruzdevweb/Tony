import "server-only";
import { asksToClean } from "./checks";
import { think } from "./index";
import type { Interval } from "../routine-rules";
import { splitIntents } from "./reliability";
import { logEvent } from "../events";
import { carriesMedia, ownWords } from "../link-rules";
import { logMessage, type Channel } from "../messages";
import { setPendingSlot, waitingSlot } from "../settings";
import { addStepsInCode, placeTypedTime } from "../slots";
import { rulesView } from "../rules";
import { suggestFreeTime } from "../free-time";
import { asksForRules, saysFree } from "../smart-rules";
import { requireDb } from "../db";
import { asksForItem, findByLabel, itemRef, recentlySent } from "../library";
import { isNotThatOne, itemLabel } from "../library-rules";

export type Thought = Awaited<ReturnType<typeof think>>;

/** One request from his message, and how it was handled. */
export type Handled =
  | { text: string; kind: "clean" }
  /** "Send me the video": the link itself, found in plain code. */
  | { text: string; kind: "link"; reply: string }
  /** "Send me ideas for my reels": the item he filed under those very words, sent in plain code (21 Nov 20:21). */
  | { text: string; kind: "send"; reply: string; refs: string[] }
  /** "Send me that photo": the originals, found in plain code; the bot sends them and confirms only what Telegram delivered. */
  | { text: string; kind: "media"; ids: number[] }
  /** "Undo that": the last changes, to undo with a tap. */
  | { text: string; kind: "undo" }
  /** The time he typed after [✏️ Other time] (or the steps after [🧩 Steps]), placed in plain code. */
  | { text: string; kind: "placed"; reply: string }
  /** "Send me that video" with two items fitting equally: he picks, with their titles. */
  | { text: string; kind: "choose"; question: string; options: { text: string; data: string }[] }
  /** "I'm free", "I'm bored": one item from the 🌙 Free Time list, with its buttons. */
  | { text: string; kind: "free"; reply: string; rows: { text: string; data: string }[][] }
  /** "Show my rules": the list, each with 🗑. */
  | { text: string; kind: "rules"; reply: string; rows: { text: string; data: string }[][] }
  | { text: string; kind: "thought"; thought: Thought }
  | { text: string; kind: "failed"; reply: string };

/** What a question about the time holds free until he answers: the time it offers first (or both halves), for the task's length. */
export function heldBy(slot: Thought["slot"]): Interval[] {
  if (!slot) return [];
  const length = (minutes: number | undefined) => (minutes && minutes > 0 ? minutes : 30) * 60_000;
  if (slot.kind === "ask") return slot.options.slice(0, 1).map((option) => ({ start: option.at.getTime(), end: option.at.getTime() + length(slot.minutes) }));
  if (slot.kind === "split") return slot.parts.map((at) => ({ start: at.getTime(), end: at.getTime() + length(slot.minutes) }));
  // Tony's own pick is already on the list.
  return [];
}

/** Said when the model cannot be reached even after a retry. Nothing he said is turned into a task; the failure is logged. */
export const UNAVAILABLE = "I didn't catch that, sir.";

const RETRY_MS = 1500;

/** What Tony says after cleaning the chat. */
export const CLEANED = "Chat cleaned, sir.";

/** "Undo", "undo that", "undo the last one". */
export const asksToUndo = (text: string) => /^\s*(please\s+)?undo\b|\bundo (that|it|this|the last|my last|last)\b/i.test(text);

/**
 * His message, request by request: split where he clearly asked for several
 * things, each handled on its own and each confirmed on its own. "Clean the
 * chat", "send me that photo", "send me the link" and "undo" are plain code;
 * the rest goes to the brain. If the model fails, it is tried once more; if
 * it fails again, he hears "I didn't catch that, sir.", nothing is saved,
 * and the failure is logged.
 */
export async function handleMessage(
  text: string,
  options: { channel?: Channel; context?: string; split?: boolean; now?: () => Date; wait?: (ms: number) => Promise<void> } = {},
): Promise<Handled[]> {
  const { channel = "telegram", split = true } = options;
  let context = options.context;
  const clock = options.now ?? (() => new Date());
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const handled: Handled[] = [];
  // His message goes into the history once, whole, whichever request handles it first.
  let logged = false;
  const logHis = async () => {
    if (logged) return;
    logged = true;
    await logMessage("user", text, channel).catch(() => undefined);
  };

  // He tapped [✏️ Other time]: a plain time is placed in code, at once; anything else goes to the brain, told what he is answering.
  const slot = await waitingSlot(clock()).catch(() => undefined);
  // He tapped [🧩 Steps] on a task that slipped: the lines he types are its parts, added in code.
  if (slot && "steps" in slot) {
    await setPendingSlot(null, clock());
    const steps = text.split(/\n|;|,(?![^(]*\))|\s+then\s+/i).map((step) => step.replace(/^\s*(\d+[.)]|[-•*])\s*/, "").trim()).filter((step) => step.length > 1);
    if (steps.length >= 1 && steps.length <= 12 && text.length <= 600) {
      await logHis();
      const reply = await addStepsInCode(slot.task_id, steps);
      await logMessage("tony", reply, channel).catch(() => undefined);
      return [{ text, kind: "placed", reply }];
    }
  }
  if (slot && "day" in slot) {
    await setPendingSlot(null, clock());
    const placed = await placeTypedTime(text, slot, clock()).catch((error) => (console.error("Typed time failed:", error), undefined));
    if (placed) {
      await logHis();
      await logMessage("tony", placed.text, channel).catch(() => undefined);
      return [{ text, kind: "placed", reply: placed.text }];
    }
    const found = await requireDb().from("tasks").select("title").eq("id", slot.task_id).maybeSingle();
    const title = (found.data as { title?: string } | null)?.title;
    if (title) context = [context, `He tapped "Other time" for task #${slot.task_id} "${title}" on ${slot.day}: this message is the time he wants. Set it with update_task (due_at on ${slot.day}).`].filter(Boolean).join(" ");
  }

  // "I'm free", "I'm bored": one item from his 🌙 Free Time list, in code (phase c).
  if (saysFree(text)) {
    const suggestion = await suggestFreeTime(clock(), { asked: true }).catch((error) => (console.error("Free time failed:", error), undefined));
    if (suggestion) {
      await logHis();
      await logMessage("tony", suggestion.text, channel).catch(() => undefined);
      return [{ text, kind: "free", reply: suggestion.text, rows: suggestion.rows }];
    }
  }
  // "Show my rules": the list, in code (phase b).
  if (asksForRules(text)) {
    const view = await rulesView(clock());
    await logHis();
    await logMessage("tony", view.text, channel).catch(() => undefined);
    return [{ text, kind: "rules", reply: view.text, rows: view.rows }];
  }

  // A message with a forwarded post or a file is one request: the post's own sentences ("Also, …") never split it.
  const parts = split && !carriesMedia(text) ? splitIntents(text) : [text];
  // The time each earlier request just offered first is kept free for it, so the next question offers its own
  // (21 Nov 22:09: three questions for tomorrow, all "Best: 20:15"; three taps put all three at 20:15).
  const held: Interval[] = [];
  for (const [index, part] of parts.entries()) {
    if (asksToClean(part) && part.split(/\s+/).length <= 8) {
      await logHis();
      // Tony's answer is logged too, so the history keeps taking turns (two of his messages in a row would merge).
      await logMessage("tony", CLEANED, channel).catch(() => undefined);
      handled.push({ text: part, kind: "clean" });
      continue;
    }
    // "Undo it" in a forwarded post is not his request.
    if (asksToUndo(ownWords(part))) {
      await logHis();
      handled.push({ text: part, kind: "undo" });
      continue;
    }
    // Links and files ("send me the video", "the reel", "that photo") are never picked here by matching
    // words: the brain picks by meaning from his library, with what he said about each, and code sends
    // exactly that one (21 Nov: word matching sent wrong links, and several files when he asked for one).
    // The one exception is his own label: "send me ideas for my reels" is the file he filed under
    // "ideas for my reels", sent at once (21 Nov 20:21: the model never saw it and guessed twice).
    // "No, not this one": what was just sent is never sent again, and the brain is told so.
    let rejected: string[] = [];
    const said = ownWords(part);
    if (!carriesMedia(part) && (asksForItem(said) || isNotThatOne(said))) {
      rejected = isNotThatOne(said) ? await recentlySent(clock()).catch(() => [] as string[]) : [];
      const byLabel = channel === "telegram" ? await findByLabel(said, rejected).catch(() => ({}) as Awaited<ReturnType<typeof findByLabel>>) : {};
      if (byLabel.found) {
        await logHis();
        const reply = "Here it is, sir.";
        await logMessage("tony", reply, channel).catch(() => undefined);
        handled.push({ text: part, kind: "send", reply, refs: [itemRef(byLabel.found)] });
        continue;
      }
      if (byLabel.choices) {
        await logHis();
        const question = "Which one, sir?";
        await logMessage("tony", question, channel).catch(() => undefined);
        handled.push({ text: part, kind: "choose", question, options: byLabel.choices.map((item) => ({ text: itemLabel(item, clock()).slice(0, 60), data: `lib:send:${itemRef(item)}` })) });
        continue;
      }
    }
    const piece = parts.length > 1 ? { index, total: parts.length, full: text } : undefined;
    // The brain logs his message itself unless it already is in the history (and not again on a retry).
    const run = async () => {
      const already = logged;
      logged = true;
      // One plan per message (10 Dec 04:03: a voice note split in two parts, and each part proposed the week).
      const planned = handled.some((entry) => entry.kind === "thought" && entry.thought.planId !== undefined);
      const note = planned ? [context, "A plan was already proposed for an earlier part of this message: do not call plan again; answer this part in words."].filter(Boolean).join("\n") : context;
      return think(part, { channel, context: note, now: clock(), part: piece, logged: already, rejected, held: [...held] });
    };
    const offered = (thought: Thought) => {
      held.push(...heldBy(thought.slot));
      // Still a second plan: it is not shown; the first one stands.
      if (thought.planId !== undefined && handled.some((entry) => entry.kind === "thought" && entry.thought.planId !== undefined)) return { ...thought, planId: undefined, planIds: undefined };
      return thought;
    };
    try {
      handled.push({ text: part, kind: "thought", thought: offered(await run()) });
    } catch (first) {
      console.error("Brain failed, trying once more:", first);
      await wait(RETRY_MS);
      try {
        handled.push({ text: part, kind: "thought", thought: offered(await run()) });
      } catch (second) {
        console.error("Brain failed again:", second);
        await logEvent("ai_failure", { text: part, channel, error: String(second instanceof Error ? second.message : second).slice(0, 500) });
        await logMessage("tony", UNAVAILABLE, channel).catch(() => undefined);
        handled.push({ text: part, kind: "failed", reply: UNAVAILABLE });
      }
    }
  }
  return handled;
}
