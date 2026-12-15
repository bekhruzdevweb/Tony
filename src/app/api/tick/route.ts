import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { getBot } from "@/lib/bot";
import { runBriefs } from "@/lib/briefs";
import { runCoach } from "@/lib/coach";
import { ensurePrayers } from "@/lib/prayer";
import { runGame } from "@/lib/game";
import { moveNoteListsOnce } from "@/lib/subtasks";
import { runSelfTestJob, runSmartJobs } from "@/lib/smart-jobs";
import { budgetLeft } from "@/lib/safety";
import { retireSettled, runCleanup } from "@/lib/chat-log";
import { getDb } from "@/lib/db";
import { pruneUpdates } from "@/lib/dedupe";
import { env } from "@/lib/env";
import { runTick } from "@/lib/reminders";
import { getSettings } from "@/lib/settings";
import { sweepOnceAfterDeploy } from "@/lib/sweep";
import { refreshBoard } from "@/lib/today-board";

export const maxDuration = 30;

function matches(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The reminder clock. The database calls this once a minute and presents the
 * password it generated for itself (settings.tick_secret).
 */
export async function POST(request: Request) {
  const bot = getBot();
  const chatId = env.telegramOwnerId;
  if (!bot || chatId === undefined || !getDb()) {
    return Response.json({ ok: false, error: "Tony is not fully configured" }, { status: 503 });
  }

  try {
    const { tick_secret } = await getSettings();
    const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    if (!tick_secret || !matches(given, tick_secret)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const result = await runTick(bot, chatId, new Date(), {
      // Briefs first, then at most one unasked message: a follow-up, a rule, a free-time suggestion (phases b–e).
      briefs: async (settings, now) => {
        const briefs = await runBriefs(bot, chatId, settings, now);
        if (briefs === 0) await runSmartJobs(bot, chatId, settings, now);
        // The coach's voice nudges for habits (at most two a day), within the day's budget of unasked messages.
        if ((await budgetLeft(now)) > 0) await runCoach(bot, chatId, settings, now).catch((error) => console.error("Coach failed:", error));
      },
    });
    // The 07:00 self-test, after the answer: the AI check can take a few seconds.
    after(() => runSelfTestJob(bot, chatId, new Date()));
    // Once: lists written into tasks' notes become subtasks.
    await moveNoteListsOnce().catch((error) => console.error("Moving note lists failed:", error));
    // Prayer times: once a day from 00:05 (a failed fetch is tried again next minute).
    await ensurePrayers().catch((error) => console.error("Prayer times failed:", error));
    // The game (Tony 2.0): missed prayers and reminders, the 23:00 settlement and night report, level changes.
    await runGame(bot, chatId, new Date()).catch((error) => console.error("Game failed:", error));
    // A reminder, a brief or a rolled-over task may have changed today's list.
    await refreshBoard(bot, chatId);
    // Once an hour, forget update ids too old for Telegram to resend.
    if (new Date().getMinutes() === 7) {
      await pruneUpdates().catch(() => undefined);
      // Proposed tasks never confirmed ("Looks good") are let go after two days.
      await getDb()!.from("tasks").delete().eq("status", "draft").lt("created_at", new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString()).then(({ error }) => error && console.error(`Draft cleanup: ${error.message}`));
    }
    // Last, tidy the chat: messages about tasks that are now settled, and every message whose time has come.
    await retireSettled();
    const cleaned = await runCleanup(bot, chatId).catch((error) => (console.error("Cleanup failed:", error), undefined));
    // Once after a deployment, a full sweep of the chat. After the answer, so the clock is not kept waiting.
    after(() => sweepOnceAfterDeploy(bot, chatId).catch((error) => console.error("One-time sweep failed:", error)));
    return Response.json({ ok: true, ...result, cleaned: cleaned?.deleted ?? 0 });
  } catch (error) {
    console.error("Tick failed:", error);
    return Response.json({ ok: false, error: "Tick failed" }, { status: 500 });
  }
}
