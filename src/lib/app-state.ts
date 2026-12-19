import "server-only";
import type { AppMemory, AppMessage, AppPlan, AppProject, AppState } from "./app-types";
import { getBot } from "./bot";
import { requireDb } from "./db";
import { mediaForApp } from "./media";
import { subtasksFor } from "./subtasks";
import { env } from "./env";
import { getClockStatus, getSettings } from "./settings";
import { OPEN_STATUSES, type Task } from "./tasks";
import { habitStats, planProgress, streakLine } from "./habits";
import { formatTime } from "./time";
import { weekGoals } from "./week-goals";
import { currentCycle } from "./cycle";
import { gameForApp, moneyForApp } from "./game";
import { planForApp } from "./week-plan";
import { fixList } from "./mistakes";

const clock = (value: string) => value.slice(0, 5);

/** Everything the app shows, in one read. The app re-reads it every few seconds. */
export async function loadAppState(now = new Date()): Promise<AppState> {
  const db = requireDb();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const [open, closed, projects, memory, messages, plans, settings, clockStatus] = await Promise.all([
    db.from("tasks").select().in("status", OPEN_STATUSES).order("due_at", { ascending: true, nullsFirst: false }).order("id").limit(500),
    // Recently finished tasks stay visible, struck through, for a day.
    db.from("tasks").select().in("status", ["done", "skipped"]).gte("updated_at", dayAgo).order("updated_at", { ascending: false }).limit(50),
    db.from("projects").select().order("sort_order").order("id"),
    db.from("memory").select().order("id", { ascending: false }),
    db.from("messages").select().order("id", { ascending: false }).limit(80),
    db.from("plans").select().order("id", { ascending: false }).limit(8),
    getSettings(),
    getClockStatus(now),
  ]);
  for (const result of [open, closed, projects, memory, messages, plans]) {
    if (result.error) throw new Error(`loadAppState: ${result.error.message}`);
  }

  const shown = [...(open.data as Task[]), ...(closed.data as Task[])];
  // Attachments are a nicety: if they cannot be read, the tasks still load.
  const media = await mediaForApp(shown.map((task) => task.id), now).catch((error) => (console.error("App media failed:", error), []));
  // So is the fix list (19 Dec): empty until there is one.
  const fixes = await fixList();
  const parts = await subtasksFor(shown.map((task) => task.id));
  // Habits and plans' progress are a nicety too: without them the tasks still load.
  const [habits, progress, goals, cycle, game, money, weekPlan] = await Promise.all([
    habitStats(now).catch(() => []),
    planProgress(now).catch(() => []),
    weekGoals(now).catch(() => []),
    currentCycle(now).catch(() => undefined),
    // The game and his spending (Tony 2.0) are a nicety: without them the tasks still load.
    gameForApp(now).catch((error) => (console.error("App game failed:", error), null)),
    moneyForApp(now).catch(() => null),
    // The week's planning (phase 4), shared with the Telegram card.
    planForApp(now).catch((error) => (console.error("App week plan failed:", error), null)),
  ]);

  const bot = getBot();
  let botUsername: string | null = null;
  if (bot) {
    try {
      await bot.init();
      botUsername = bot.botInfo.username;
    } catch {
      botUsername = null;
    }
  }

  return {
    now: now.toISOString(),
    tasks: shown,
    weekGoals: goals.map((goal) => ({ id: goal.id, week_start: goal.week_start, title: goal.title, done: goal.done, project_id: goal.project_id })),
    cycle: cycle ? { start_on: cycle.start_on, ...cycle.status, goals: cycle.goals.map((goal) => ({ id: goal.id, title: goal.title, done: goal.done })) } : null,
    media,
    subtasks: [...parts.values()].flat(),
    habits: habits.map((stats) => ({
      task_id: stats.task.id,
      title: stats.task.title,
      at: stats.task.due_at ? formatTime(new Date(stats.task.due_at)) : null,
      rule: stats.task.repeat_rule,
      streak: stats.streak,
      best: stats.best,
      dueToday: stats.dueToday,
      doneToday: stats.doneToday,
      line: streakLine(stats),
      recent: stats.recent,
    })),
    progress,
    game,
    money,
    weekPlan,
    projects: projects.data as AppProject[],
    memory: memory.data as AppMemory[],
    fixes,
    // A card (phase 5) rides on Tony's message; his own shows it was a voice note.
    messages: (messages.data as (AppMessage & { card?: AppMessage["card"] | null; voice_seconds?: number | null })[]).reverse().map(({ card, voice_seconds, ...message }) => ({
      ...message,
      ...(card ? { card } : {}),
      ...(voice_seconds ? { voice: { seconds: voice_seconds } } : {}),
    })),
    plans: plans.data as AppPlan[],
    settings: {
      brief_morning: clock(settings.brief_morning),
      brief_evening: clock(settings.brief_evening),
      quiet_start: clock(settings.quiet_start),
      quiet_end: clock(settings.quiet_end),
      persistent_schedule: settings.persistent_schedule,
    },
    status: {
      telegram: Boolean(env.telegramBotToken && env.telegramWebhookSecret && env.telegramOwnerId !== undefined),
      database: true,
      brain: Boolean(env.anthropicApiKey || env.aiApiKey),
      clock: clockStatus.ready,
      lastTick: clockStatus.lastTick?.toISOString() ?? null,
      model: env.anthropicApiKey ? env.anthropicModel : env.aiModel,
      voiceModel: env.sttModel,
      botUsername,
    },
  };
}
