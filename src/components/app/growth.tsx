"use client";

import { useState } from "react";
import type { AppState } from "@/lib/app-types";
import { signed } from "@/lib/game-rules";
import { localDate } from "@/lib/time";
import { CycleCard, type GoalAction } from "./dashboard";
import { Bar, CARD, CoreSheet, LevelCard, colorOf, nameOf } from "./game-ui";

const TZ = "Asia/Tashkent";
const fmt = (at: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, ...options }).format(at);

/** "today, 10:20", "yesterday, 22:05", "Monday" or "14 Dec". */
export function whenOf(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = localDate(at);
  const today = localDate(now);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  if (days === 0) return `today, ${fmt(at, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  if (days === 1) return `yesterday, ${fmt(at, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  if (days < 7) return fmt(at, { weekday: "long" });
  return fmt(at, { day: "numeric", month: "short" });
}

/**
 * Growth, its first simple version (phase 2): the level card, the seven categories with their levels and this week's
 * points, the latest gains and losses, and the 12-week year. The balance chart and each category's details come with
 * phase 3.
 */
export function GrowthScreen({ state, now, onGoal }: { state: AppState; now: Date; onGoal: (action: GoalAction, payload: Record<string, unknown>) => void }) {
  const game = state.game ?? null;
  const [core, setCore] = useState(false);
  return (
    <div className="flex-1 overflow-y-auto bg-page pb-10">
      <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 md:px-8">
        <header className="px-1 pt-3 md:pt-8">
          <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Growth</h1>
          {game && (
            <p className="text-[15px] text-secondary">
              Level {game.level} · {game.xp.toLocaleString("en-US")} XP in all
            </p>
          )}
        </header>

        {!game ? (
          <section className={`${CARD} p-[18px]`}>
            <h2 className="text-[17px] font-semibold">The game has not started</h2>
            <p className="mt-1 text-[14px] text-secondary">It starts on Tony&apos;s next tick, at Level 1.</p>
          </section>
        ) : (
          <>
            <LevelCard game={game} done={0} total={0} onOpen={() => setCore(true)} />

            <section className={`${CARD} py-1.5`} aria-label="Categories">
              <div className="flex items-baseline justify-between px-[18px] pt-3 pb-1.5">
                <h2 className="text-[17px] font-semibold">Categories</h2>
                <span className="text-[13px] text-secondary">this week</span>
              </div>
              <ul>
                {game.categories.map((category) => (
                  <li key={category.id} className="ml-[18px] border-t border-hairline py-[11px] pr-[18px]">
                    <div className="flex items-center gap-2.5">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: colorOf(category.id) }} />
                      <span className="flex-1 text-[15px] font-semibold">{category.name}</span>
                      <span className={`text-[13px] font-semibold tabular-nums ${category.week > 0 ? "text-gain" : category.week < 0 ? "text-loss" : "text-secondary"}`}>{signed(category.week)}</span>
                      <span className="w-[46px] text-right text-[15px] font-bold tabular-nums">Lv {category.level}</span>
                    </div>
                    <div className="mt-[7px] pl-5">
                      <Bar share={category.into / Math.max(1, category.of)} color={colorOf(category.id)} height={4} label={`${category.name}: ${category.into} of ${category.of} XP to level ${category.level + 1}`} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className={`${CARD} py-1.5`} aria-label="Latest">
              <div className="flex items-baseline justify-between px-[18px] pt-3 pb-1.5">
                <h2 className="text-[17px] font-semibold">Latest</h2>
                <span className="text-[13px] text-secondary">gains and losses</span>
              </div>
              {game.recent.length === 0 && <p className="border-t border-hairline px-[18px] py-3 text-[14px] text-secondary">Nothing yet: finish a task and it shows here.</p>}
              <ul>
                {game.recent.map((line, index) => (
                  <li key={`${line.at}-${index}`} className="flex min-h-[50px] items-center gap-3 border-t border-hairline px-[18px]">
                    <span className={`w-11 shrink-0 text-[15px] font-bold tabular-nums ${line.points > 0 ? "text-gain" : "text-loss"}`}>{signed(line.points)}</span>
                    <span className="flex min-w-0 flex-1 flex-col py-2">
                      <span className="truncate text-[15px] leading-5">{line.reason}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-secondary">
                        <span className="size-1.5 rounded-full" style={{ background: colorOf(line.category) }} />
                        {nameOf(line.category)} · {whenOf(line.at, now)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        <CycleCard cycle={state.cycle} onGoal={onGoal} />
      </div>
      {core && game && <CoreSheet game={game} onClose={() => setCore(false)} />}
    </div>
  );
}
