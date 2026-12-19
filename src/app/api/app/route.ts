import { clearBig3, setBig3 } from "@/lib/big3";
import { addCycleGoal, removeCycleGoal, setCycleGoalDone, startCycle } from "@/lib/cycle";
import { addWeekGoal, removeWeekGoal, setWeekGoalDone } from "@/lib/week-goals";
import { planningWeek, weekStart } from "@/lib/week-rules";
import { markdownToPlain } from "@/lib/rich";
import { formatTime, localDate } from "@/lib/time";
import type { AppResult } from "@/lib/app-types";
import { loadAppState } from "@/lib/app-state";
import { getBot, redrawPlanCard } from "@/lib/bot";
import { appPlanAction, timesFor } from "@/lib/week-plan";
import { afterWords, big3Before, cardStep, startPlan } from "@/lib/chat-plan";
import { env } from "@/lib/env";
import { refreshBoard } from "@/lib/today-board";
import { handleMessage } from "@/lib/brain/handle";
import { runTool } from "@/lib/brain/tools";
import { rescheduleOverdue } from "@/lib/reschedule";
import { addSubtasks, allDone, removeSubtask, setSubtaskDone } from "@/lib/subtasks";
import { requireDb } from "@/lib/db";
import { applyPlan, buildPlan, dismissPlan } from "@/lib/planner";
import { hasSession } from "@/lib/session";
import { updateSettings } from "@/lib/settings";
import { moveToLane } from "@/lib/actions";
import { habitFor, isHabit, streakLine } from "@/lib/habits";
import { finishTask } from "@/lib/recurrence";
import { addRepeat, changeRepeat, deleteLine, logExpense, logIncome, revokeDone, setBudget, setGoal, updateLine } from "@/lib/game";
import type { Task } from "@/lib/tasks";
import { setFixStatus } from "@/lib/mistakes";

// Chat goes through the AI model, which can take a few seconds.
export const maxDuration = 60;

const json = (body: AppResult, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const denied = () => json({ ok: false, error: "Signed out" }, 401);

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** The app's screens read everything from here. */
export async function GET() {
  if (!(await hasSession())) return denied();
  try {
    return json({ ok: true, state: await loadAppState() });
  } catch (error) {
    console.error("App state failed:", error);
    return json({ ok: false, error: "Could not load your tasks" }, 500);
  }
}

type Body = Record<string, unknown> & { action?: string };

/** One endpoint for everything the app changes. Every answer carries the fresh state. */
export async function POST(request: Request) {
  if (!(await hasSession())) return denied();
  const body = (await request.json().catch(() => ({}))) as Body;

  try {
    let reply: string | undefined;
    let problem: string | undefined;
    /** Free times for a task the week's planning asks about (plan_times). */
    let times: string[] | undefined;

    switch (body.action) {
      // The same code the AI's tools use, so app and Telegram behave alike.
      case "add_task":
      case "update_task":
      case "complete_task":
      case "forget": {
        const result = await runTool(body.action, body);
        if (!result.ok) problem = result.error;
        // The game (Tony 2.0): a tick shows what it earned; an untick takes it back.
        else if (body.action === "complete_task" && typeof result.points === "string") reply = `Done, sir. ${result.points}.`;
        else if (body.action === "update_task" && (body.status === "todo" || body.status === "inbox") && Number.isFinite(Number(body.id))) await revokeDone(Number(body.id));
        break;
      }

      // The fix list (19 Dec): a line marked fixed, or open again. Plain code.
      case "fix_status": {
        const id = Number(body.id);
        if (!Number.isSafeInteger(id) || (body.status !== "open" && body.status !== "fixed")) {
          problem = "Unknown change";
          break;
        }
        const done = await setFixStatus(id, body.status);
        if (!done.ok) problem = done.error;
        break;
      }

      // A rule he teaches Tony from the app ("What Tony learned"): kept as a lesson, as his corrections are.
      case "lesson_add": {
        const text = typeof body.text === "string" ? body.text.trim().replace(/^lesson:\s*/i, "").slice(0, 280) : "";
        if (!text) {
          problem = "Write the rule first.";
          break;
        }
        const result = await runTool("remember", { fact: `Lesson: ${text}`, layer: "always" });
        if (!result.ok) problem = result.error;
        break;
      }

      // A move between the Plan board's lanes (Phase H): Today, This week, Someday. Plain code.
      case "lane": {
        const id = Number(body.id);
        const to = body.to === "today" || body.to === "week" || body.to === "someday" ? body.to : undefined;
        if (!Number.isSafeInteger(id) || !to) {
          problem = "Unknown move";
          break;
        }
        reply = await moveToLane(id, to);
        break;
      }

      // A habit's check-in for today, from the Habits screen. Plain code.
      case "check_habit": {
        const found = await requireDb().from("tasks").select().eq("id", Number(body.id)).maybeSingle();
        const habit = found.data as Task | null;
        if (!habit || !isHabit(habit)) {
          problem = "That habit is gone";
          break;
        }
        const before = await habitFor(habit.id);
        if (before?.doneToday) {
          reply = "Already done today, sir.";
          break;
        }
        await finishTask(habit, "done");
        const after = await habitFor(habit.id);
        reply = after ? `Done, sir. ${streakLine(after)}.` : "Done, sir.";
        break;
      }

      // Quick add and Chat: Tony reads it, exactly as he reads a Telegram message.
      // "Reschedule" on Overdue: every overdue task to today or tomorrow, at its own time.
      case "reschedule_overdue": {
        const moved = await rescheduleOverdue(body.to === "tomorrow" ? "tomorrow" : "today");
        reply = moved ? `Moved ${moved} ${moved === 1 ? "task" : "tasks"} to ${body.to === "tomorrow" ? "tomorrow" : "today"}, sir.` : "Nothing overdue, sir.";
        break;
      }

      case "say": {
        const text = typeof body.text === "string" ? body.text.trim().slice(0, 2000) : "";
        if (!text) {
          problem = "Nothing to send";
          break;
        }
        // Request by request, as in Telegram; if the model fails twice, nothing is saved.
        const replies: string[] = [];
        // Tomorrow's Big 3 before his words: if they change it, Tony's answer carries the card (plan by voice, 17 Dec).
        const before = await big3Before().catch(() => undefined);
        for (const item of await handleMessage(text, { channel: "app" })) {
          if (item.kind === "clean") replies.push("The chat in Telegram is cleaned with /clean, sir.");
          else if (item.kind === "failed" || item.kind === "link" || item.kind === "placed" || item.kind === "free" || item.kind === "rules") replies.push(markdownToPlain(item.reply));
          else if (item.kind === "choose") replies.push(`${item.question} ${item.options.map((option) => option.text).join(" / ")}`);
          // Originals are sent in Telegram, and /undo lives there too, with its buttons.
          else if (item.kind === "media" || item.kind === "send") replies.push("It's in your Telegram chat with me, sir: send me the same words there and I'll send the original.");
          else if (item.kind === "undo") replies.push("Send /undo in Telegram, sir: the last ten changes are listed there, each with an undo button.");
          else {
            const thought = item.thought;
            // The app has no buttons in Chat: a plan waits under Plans, and options are listed.
            if (thought.planId !== undefined) replies.push("I have proposed a plan, sir. It is under Plans (tap my picture), with my reasons and an Apply button.");
            else if (thought.choices) replies.push(`${thought.choices.question} (${thought.choices.options.join(" / ")})`);
            // No buttons in the app's chat: the free slots are named, and a proposal waits for his "yes".
            else if (thought.slot?.kind === "ask") replies.push(`${markdownToPlain(thought.reply)} (${thought.slot.options.map((option) => formatTime(option.at)).join(" / ")}, or say another time)`);
            else if (thought.slot?.kind === "split") replies.push(`${markdownToPlain(thought.reply)} (Tap Split in Telegram, or say a time.)`);
            else if (thought.proposal) replies.push(`${markdownToPlain(thought.reply)} Say "yes" and it's done.`);
            else if (thought.showUndo) replies.push("Send /undo in Telegram, sir: the last ten changes are listed there, each with an undo button.");
            // The app's chat shows plain text: the rich markdown is flattened (lists stay one per line).
            else replies.push(markdownToPlain(thought.reply));
          }
        }
        reply = replies.join("\n\n");
        if (before) await afterWords(before);
        break;
      }

      // Planning in the chat (phase 5, 17 Dec): Tony's cards, each tap plain code, never the model.
      case "chat_plan": {
        const result = await startPlan(body.kind === "week" ? "week" : "tomorrow");
        if (!result.ok) problem = result.error;
        break;
      }
      case "chat_card": {
        const result = await cardStep(Number(body.id), body);
        if (!result.ok) problem = result.error;
        else if (env.telegramOwnerId !== undefined) await redrawPlanCard(env.telegramOwnerId).catch(() => undefined);
        break;
      }

      case "plan": {
        const result = await buildPlan({ scope: body.scope === "week" ? "week" : "day" });
        if ("nothing" in result) problem = result.nothing;
        break;
      }

      case "apply_plan":
      case "dismiss_plan": {
        const id = Number(body.id);
        if (!Number.isSafeInteger(id)) {
          problem = "Unknown plan";
          break;
        }
        if (body.action === "apply_plan") {
          const done = await applyPlan(id);
          reply = done.applied ? `Applied, sir: ${done.applied} ${done.applied === 1 ? "task" : "tasks"} scheduled.` : undefined;
          if (!done.applied) problem = "Nothing was left to apply";
        } else {
          await dismissPlan(id);
        }
        break;
      }

      case "settings": {
        const patch: Record<string, unknown> = {};
        for (const key of ["brief_morning", "brief_evening", "quiet_start", "quiet_end"] as const) {
          if (body[key] === undefined) continue;
          if (typeof body[key] !== "string" || !CLOCK.test(body[key])) {
            problem = "Times must look like 08:00";
            break;
          }
          patch[key] = body[key];
        }
        if (!problem && body.persistent_schedule !== undefined) {
          const steps = Array.isArray(body.persistent_schedule) ? body.persistent_schedule.map(Number) : [];
          const valid = steps.length > 0 && steps.length <= 12 && steps.every((n) => Number.isInteger(n) && n >= 0 && n <= 24 * 60);
          if (!valid) problem = "The schedule is a list of minutes, such as 0, 15, 30, 60";
          else patch.persistent_schedule = [...new Set(steps)].sort((a, b) => a - b);
        }
        if (!problem && Object.keys(patch).length > 0) await updateSettings(patch);
        break;
      }

      // A task's parts, from the app: add, tick or untick, remove. Plain code.
      case "add_subtask": {
        const title = typeof body.title === "string" ? body.title.trim() : "";
        if (!title || !Number.isFinite(Number(body.task_id))) problem = "A part needs a title";
        else await addSubtasks(Number(body.task_id), [title]);
        break;
      }
      case "tick_subtask": {
        const result = await setSubtaskDone(Number(body.id), body.done !== false);
        if (!result) problem = "That part is gone";
        else if (body.done !== false && allDone(result.subtasks)) reply = "Every part is done, sir. Tick the task itself when you are ready.";
        break;
      }
      case "remove_subtask": {
        await removeSubtask(Number(body.id));
        break;
      }

      // Today's Big 3 (Phase Q): three a day at most, chosen and cleared in plain code.
      case "big3_set": {
        const day = typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : localDate(new Date());
        const chosen = await setBig3(Number(body.id), day);
        if (!chosen.ok) problem = chosen.error;
        break;
      }
      case "big3_clear": {
        if (!(await clearBig3(Number(body.id)))) problem = "That task is gone";
        break;
      }

      // The weekly planner's outcomes (Phase P): plain code, five a week at most.
      case "week_goal_add": {
        const week = typeof body.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.week) ? weekStart(body.week) : planningWeek(localDate(new Date()));
        const added = await addWeekGoal({ title: typeof body.title === "string" ? body.title : "", week, projectId: Number.isFinite(Number(body.project_id)) && body.project_id !== null && body.project_id !== undefined ? Number(body.project_id) : null });
        if (!added.ok) problem = added.error;
        break;
      }
      case "week_goal_done": {
        if (!(await setWeekGoalDone(Number(body.id), body.done !== false))) problem = "That outcome is gone";
        break;
      }
      case "week_goal_remove": {
        if (!(await removeWeekGoal(Number(body.id)))) problem = "That outcome is gone";
        break;
      }

      // The 12-week year (Phase T): plain code, three goals at most.
      case "cycle_start": {
        const day = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : localDate(new Date());
        const started = await startCycle(day);
        if (!started.ok) problem = started.error;
        break;
      }
      case "cycle_goal_add": {
        const added = await addCycleGoal(typeof body.title === "string" ? body.title : "");
        if (!added.ok) problem = added.error;
        break;
      }
      case "cycle_goal_done": {
        if (!(await setCycleGoalDone(Number(body.id), body.done !== false))) problem = "That goal is gone";
        break;
      }
      case "cycle_goal_remove": {
        if (!(await removeCycleGoal(Number(body.id)))) problem = "That goal is gone";
        break;
      }

      case "add_project": {
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
        const color = typeof body.color === "string" && COLOR.test(body.color) ? body.color : "#5B8BFF";
        if (!name) {
          problem = "A project needs a name";
          break;
        }
        const { error } = await requireDb().from("projects").insert({ name, color, sort_order: 100 });
        if (error) problem = error.code === "23505" ? "That project already exists" : "Could not add the project";
        break;
      }

      // Planning the week in the app (Tony 2.0, phase 4): the same steps as the Telegram card's taps, in plain code.
      case "plan_place":
      case "plan_someday":
      case "plan_skip":
      case "plan_keep":
      case "plan_finish":
      case "plan_pick": {
        const result = await appPlanAction(body.action, body);
        if (result.failed) problem = result.toast || "That did not go through";
        else reply = result.toast;
        if (env.telegramOwnerId !== undefined) await redrawPlanCard(env.telegramOwnerId);
        break;
      }
      // Money (phase 6, 17 Dec): lines spent and earned, fixed or taken back, and the budget. Plain code, no AI.
      case "expense_add":
      case "income_add": {
        const line = { amount: Number(body.amount), note: typeof body.note === "string" ? body.note : null, day: typeof body.day === "string" ? body.day : null };
        const earned = body.action === "income_add";
        const result = earned ? await logIncome({ ...line, source: String(body.source ?? "other") }) : await logExpense({ ...line, category: String(body.category ?? "other") });
        if (!result.ok) problem = result.error;
        // "Repeats monthly" (idea 7): the same line on the same day each month, waiting under Coming up.
        else if (body.repeat === true) {
          const repeat = await addRepeat({ earned, amount: line.amount, note: line.note, group: earned ? body.source : body.category, day: Number(result.day.slice(8, 10)) });
          if (!repeat.ok) problem = repeat.error;
        }
        break;
      }
      case "repeat_skip":
      case "repeat_stop": {
        const result = await changeRepeat(String(body.id ?? ""), body.action === "repeat_stop" ? { stop: true } : { skip: typeof body.month === "string" ? body.month : undefined });
        if (!result.ok) problem = result.error;
        break;
      }
      case "goal_set": {
        const result = await setGoal(body.keep ?? null);
        if (!result.ok) problem = result.error;
        break;
      }
      case "expense_update":
      case "income_update": {
        const result = await updateLine(body.action === "income_update" ? "income" : "expenses", Number(body.id), { amount: body.amount, category: body.category, source: body.source, note: body.note, day: body.day });
        if (!result.ok) problem = result.error;
        break;
      }
      case "expense_delete":
      case "income_delete": {
        const result = await deleteLine(body.action === "income_delete" ? "income" : "expenses", Number(body.id));
        if (!result.ok) problem = result.error;
        break;
      }
      case "budget_set": {
        const result = await setBudget({ month: body.month, limits: body.limits });
        if (!result.ok) problem = result.error;
        break;
      }

      case "plan_times": {
        times = await timesFor(Number(body.id));
        break;
      }

      default:
        return json({ ok: false, error: "Unknown action" }, 400);
    }

    // A change made in the app shows on the pinned Today message in Telegram as well.
    const bot = getBot();
    if (bot && env.telegramOwnerId !== undefined) await refreshBoard(bot, env.telegramOwnerId);

    const state = await loadAppState();
    return problem ? json({ ok: false, error: problem, state }) : json({ ok: true, state, reply, ...(times ? { times } : {}) });
  } catch (error) {
    console.error(`App action ${body.action} failed:`, error);
    return json({ ok: false, error: "That did not go through. Please try again." }, 500);
  }
}
