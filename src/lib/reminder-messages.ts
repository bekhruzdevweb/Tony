import { InlineKeyboard } from "grammy";
import { b, esc, expandable, i } from "./html";
import type { Task } from "./tasks";
import { formatDue, formatTime, laterThisEvening, localDate } from "./time";

/**
 * Button payloads are "action:taskId[:argument]". Taps are handled by code,
 * never by the AI model, so stopping a reminder is instant.
 */
export type Action = "start" | "done" | "skip" | "snooze" | "move" | "tomorrow" | "resched" | "today" | "weekend" | "drop" | "week" | "someday";

export const data = (action: Action, taskId: number, arg?: number) =>
  arg === undefined ? `${action}:${taskId}` : `${action}:${taskId}:${arg}`;

export function parseAction(payload: string): { action: Action; taskId: number; arg?: number } | undefined {
  const [action, taskId, arg] = payload.split(":");
  const known: Action[] = ["start", "done", "skip", "snooze", "move", "tomorrow", "resched", "today", "weekend", "drop", "week", "someday"];
  const id = Number(taskId);
  if (!known.includes(action as Action) || !Number.isSafeInteger(id)) return undefined;
  const n = arg === undefined ? undefined : Number(arg);
  if (n !== undefined && !Number.isSafeInteger(n)) return undefined;
  return { action: action as Action, taskId: id, arg: n };
}

export const doneKeyboard = (taskId: number) => new InlineKeyboard().text("Done", data("done", taskId));

/**
 * What "Later" opens, in the same message: a little later, tomorrow, or (for a task that comes round) skip
 * today's. A one-off task has no "Skip": skipping would close it for good.
 */
export const rescheduleKeyboard = (task: Pick<Task, "id" | "repeat_rule">) => {
  const keyboard = new InlineKeyboard().text("15 min", data("snooze", task.id, 15)).text("1 hour", data("snooze", task.id, 60)).row().text("Tomorrow", data("tomorrow", task.id));
  return task.repeat_rule ? keyboard.text("Skip today", data("skip", task.id)) : keyboard;
};

/**
 * Every reminder has two buttons (10 Dec: "Done, Snooze 15 min, Reschedule … it's looking a bit messy, maybe just
 * two buttons, like done and schedule or skip"): the thing to do, and "Later", which opens the choices in place.
 */
const twoButtons = (task: Pick<Task, "id" | "persistent">) =>
  new InlineKeyboard().text(task.persistent ? "Start now" : "✓ Done", data(task.persistent ? "start" : "done", task.id)).text("Later", data("resched", task.id));

/**
 * A reminder's words: the task in bold, and under it one quiet line saying when (10 Dec 16:29: "can we use
 * another thing instead of this emoji in the tasks … I want everything to be clean and easy to understand").
 * No emoji in front: the bold name is what the eye finds, the line under it says why now.
 */
export const taskLines = (title: string, status: string) => `${b(title)}\n${i(status.charAt(0).toUpperCase() + status.slice(1))}`;

/**
 * What a task holds, for its reminder: its notes without links (the link is a button) and without the
 * copy of his message kept "so nothing is lost", folded away under the reminder. "What am I doing
 * today?" is answered by the reminder itself (22 Nov: the IELTS sessions' blocks and the week's types).
 */
export function notesBlock(notes: string | null | undefined, limit = 900): string | undefined {
  const lines = (notes ?? "")
    .split("\n")
    .map((line) => line.replace(/https?:\/\/\S+/g, "").trimEnd())
    .filter((line) => line.trim() && !/^From your message:/.test(line.trim()));
  if (lines.length === 0) return undefined;
  const text = lines.join("\n");
  return expandable(esc(text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text));
}

/** "13:15", the task's own time, for the reminder's line; nothing for a task with no time. */
const timeOf = (task: Task) => (task.due_at && !task.anytime ? formatTime(new Date(task.due_at)) : undefined);

/** A plain, one-time reminder at the due time: one line and two buttons. Texts here are Telegram HTML. */
export function dueReminder(task: Task): { text: string; keyboard: InlineKeyboard } {
  // An anytime task (Phase J): the one quiet check of its day, with no time named.
  if (task.anytime) return { text: taskLines(task.title, "Still on today's list"), keyboard: twoButtons(task) };
  const at = timeOf(task);
  return { text: taskLines(task.title, at ? `Now · ${at}` : "Now"), keyboard: twoButtons(task) };
}

/**
 * A calm reminder (Phase N, 25 Nov): the reminder at the task's time, then one repeat an hour later with the
 * same two buttons in the same places (the repeat replaces the first, so one message per task).
 */
export function calmReminder(task: Task, attempt: number): { text: string; keyboard: InlineKeyboard } {
  const keyboard = twoButtons(task);
  const at = timeOf(task);
  if (attempt > 0) return { text: taskLines(task.title, `Still open${at ? ` since ${at}` : ""}`), keyboard };
  return { text: dueReminder(task).text, keyboard };
}

/**
 * An extra reminder he asked for before the task's own time ("remind me ten minutes earlier"): a heads-up
 * that says when the task is, so it never reads as the reminder itself (22 Nov: "Sir, a reminder: Call
 * barber." at 15:50, and the same words again at 16:00). The task's own reminder still comes at its time.
 */
export function headsUpReminder(task: Task, firedAt: Date, now = firedAt): { text: string; keyboard: InlineKeyboard } {
  const due = new Date(task.due_at!);
  const minutes = Math.max(1, Math.round((due.getTime() - firedAt.getTime()) / 60_000));
  const ahead = minutes < 90 ? `In ${minutes} ${minutes === 1 ? "minute" : "minutes"}` : minutes < 12 * 60 ? `In ${Math.round(minutes / 60)} hours` : "";
  const day = localDate(due) === localDate(now) ? "" : `${formatDue(due, now).replace(/ \d{2}:\d{2}$/, "")} · `;
  return {
    text: taskLines(task.title, `${ahead ? `${ahead} · ` : ""}${day}${formatTime(due)}`),
    keyboard: new InlineKeyboard().text("✓ Done", data("done", task.id)).text("Later", data("resched", task.id)),
  };
}

/**
 * The words said aloud when two nudges of a persistent reminder went unanswered. Never "final": the chase
 * goes on after it (23 Nov 12:00: "Final call, sir: Discuss going to Tashkent", then four more nudges
 * at 13:00, 14:00, 15:00 and 16:00).
 */
export function aloudNudge(title: string, dueAt?: string): string {
  return `Sir, ${title} is still waiting.${dueAt ? ` It was due at ${dueAt}.` : ""} A tap on the reminder settles it.`;
}

/**
 * One step of a persistent reminder. `attempt` counts from 0; `nextAt` is
 * when Tony will ask again, or undefined on the closing message.
 */
export function persistentReminder(
  task: Task,
  attempt: number,
  now: Date,
  nextAt: Date | undefined,
  /** Whether a time is free; a "Move to" button is only offered for a free time. */
  isFree: (at: Date) => boolean = () => true,
): { text: string; keyboard?: InlineKeyboard } {
  if (!nextAt) return { text: `I'll leave ${b(task.title)} here for today, sir.` };

  // The three main buttons never change place from one nudge to the next, so
  // a thumb aiming at "15 min" cannot land on something else. The offer to
  // move the task gets a row of its own.
  const keyboard = new InlineKeyboard()
    .text("Starting now", data("start", task.id))
    .text("15 min", data("snooze", task.id, 15))
    .text("Skip today", data("skip", task.id));
  if (attempt === 2) {
    // The first free hour from the usual "later this evening" time; no button if none is free.
    const first = laterThisEvening(now);
    const later = [0, 1, 2, 3].map((hours) => new Date(first.getTime() + hours * 60 * 60_000)).find((at) => at.getDate() === first.getDate() && isFree(at));
    if (later) keyboard.row().text(`Move to ${formatTime(later)}`, data("move", task.id, Math.round(later.getTime() / 60_000)));
  }

  const at = timeOf(task);
  const text = taskLines(
    task.title,
    attempt === 0
      ? at ? `Now · ${at}` : "Now"
      : attempt === 1
        ? `Still waiting${at ? ` since ${at}` : ""}`
        : attempt === 2
          ? "Shall I move it to later today?"
          : `Still open. I'll check again at ${formatTime(nextAt)}.`,
  );
  return { text, keyboard };
}
