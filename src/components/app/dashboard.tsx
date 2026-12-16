"use client";

import { useState } from "react";
import { layoutDay } from "@/lib/day-calendar";
import type { AppGrowth } from "@/lib/app-types";
import type { Task } from "@/lib/tasks";
import { localDate, minuteOfDay } from "@/lib/time";
import { MAX_WEEK_GOALS, weekStart } from "@/lib/week-rules";
import { clockOf, inkOn } from "./block-style";
import { type ScreenProps } from "./screens";
import { isOpen } from "./ui";

/**
 * Pieces of the old dashboard (27 Nov) that live on in Tony 2.0: the 12-week year (now on Growth), the week's
 * priorities (now on Week) and the day's time blocks (now on Today).
 */
const card = "rounded-[22px] bg-background p-[18px]";

export type GoalAction = "week_goal_add" | "week_goal_done" | "week_goal_remove" | "cycle_start" | "cycle_goal_add" | "cycle_goal_done" | "cycle_goal_remove";
type Extra = { onGoal: (action: GoalAction, payload: Record<string, unknown>) => void };

const tick = (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

/**
 * The week's priorities (the weekly goals, Phase S): up to five outcomes for the week, ticked as they are reached.
 * Folded to one line on the Week tab, so the calendar keeps its room; the full plan for the week comes with phase 4.
 */
export function WeekGoalsCard({ state, now, onGoal }: { state: ScreenProps["state"]; now: Date; onGoal: Extra["onGoal"] }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const today = localDate(now);
  const goals = (state.weekGoals ?? []).filter((goal) => goal.week_start === weekStart(today));
  const done = goals.filter((goal) => goal.done).length;
  return (
    <section className="rounded-[18px] bg-background ring-1 ring-hairline" aria-label="This week's priorities">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-12 w-full items-center gap-2.5 px-4 text-left">
        <span className="text-[15px] font-semibold">Priorities</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-secondary">
          {goals.length ? `${done} of ${goals.length} · ${goals.filter((goal) => !goal.done).map((goal) => goal.title).join(" · ") || "all reached"}` : "What this week is for"}
        </span>
        <svg viewBox="0 0 24 24" className={`size-4 shrink-0 text-secondary transition-transform ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
      {open && (
        <div className="fade-in px-4 pb-3">
          <ul>
            {goals.map((goal, index) => (
              <li key={goal.id} className="group flex items-center">
                <button type="button" onClick={() => onGoal("week_goal_done", { id: goal.id, done: !goal.done })} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-1 text-left">
                  <span className={`grid size-[22px] shrink-0 place-items-center rounded-full text-[12px] font-bold ${goal.done ? "bg-primary text-white" : "border-[1.8px] border-primary text-primary"}`}>{goal.done ? tick : index + 1}</span>
                  <span className={`min-w-0 text-[15px] leading-snug ${goal.done ? "text-secondary line-through" : "text-ink"}`}>{goal.title}</span>
                </button>
                <button type="button" aria-label={`Remove: ${goal.title}`} onClick={() => onGoal("week_goal_remove", { id: goal.id })} className="grid size-11 shrink-0 place-items-center text-[18px] text-secondary/60">
                  ×
                </button>
              </li>
            ))}
          </ul>
          {goals.length < MAX_WEEK_GOALS && (
            <form
              className="mt-1 flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const title = draft.trim();
                if (!title) return;
                onGoal("week_goal_add", { title });
                setDraft("");
              }}
            >
              <input className="h-11 min-w-0 flex-1 rounded-[12px] bg-page px-3 text-[15px] outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40" placeholder="Add a priority for this week" aria-label="Add a priority for this week" value={draft} onChange={(event) => setDraft(event.target.value)} />
              <button type="submit" disabled={!draft.trim()} className="h-11 rounded-[12px] px-3 text-[15px] font-semibold text-primary disabled:opacity-40">
                Add
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

/** The 12-week year (Phase T): up to three goals and the days left. */
export function CycleCard({ cycle, onGoal, season, today }: { cycle: NonNullable<ScreenProps["state"]["cycle"]> | null | undefined; onGoal: Extra["onGoal"]; season?: AppGrowth["season"]; today?: string }) {
  const [draft, setDraft] = useState("");
  if (!cycle || cycle.state === "over") {
    return (
      <section className={card} aria-label="12-week year">
        <h2 className="text-[17px] font-semibold">12-week year</h2>
        <p className="mt-1 text-[12.5px] text-secondary">{cycle ? "The 12 weeks are over. Start the next ones when you are ready." : "Three big goals for the next 84 days."}</p>
        <button type="button" onClick={() => onGoal("cycle_start", {})} className="mt-3 h-10 rounded-[11px] bg-primary px-4 text-[14px] font-semibold text-white">Start today</button>
      </section>
    );
  }
  const total = 84;
  const passed = cycle.state === "ahead" ? 0 : cycle.day;
  // The game's season is this 12-week year (Growth): each of its twelve weeks as a square, green or red by its points.
  const weeks = cycle.state === "running" && season && season.start === cycle.start_on ? season.weeks : undefined;
  return (
    <section className={card} aria-label="12-week year">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold">{weeks ? `Season ${season!.number}` : "12-week year"}</h2>
          <p className="text-[12.5px] text-secondary">{cycle.state === "ahead" ? `Starts in ${cycle.startsIn} ${cycle.startsIn === 1 ? "day" : "days"}` : weeks ? `Your 12-week year · week ${cycle.week} of 12` : `Week ${cycle.week} of 12`}</p>
        </div>
        <div className="text-right">
          <span className="text-[28px] leading-none font-semibold tracking-tight text-ink">{cycle.left}</span>
          <span className="ml-1 text-[12.5px] text-secondary">days left</span>
        </div>
      </div>
      {weeks ? (
        <SeasonWeeks weeks={weeks} today={today ?? ""} />
      ) : (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-track">
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(passed / total) * 100}%` }} />
        </div>
      )}
      <ul className="mt-2">
        {cycle.goals.map((goal) => (
          <li key={goal.id} className="group flex items-center">
            <button type="button" onClick={() => onGoal("cycle_goal_done", { id: goal.id, done: !goal.done })} className="flex min-h-10 min-w-0 flex-1 items-center gap-3 py-1 text-left">
              <span className={`grid size-[22px] shrink-0 place-items-center rounded-full border-[1.8px] ${goal.done ? "border-primary bg-primary text-white" : "border-secondary/50"}`}>
                {goal.done && <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
              </span>
              <span className={`min-w-0 text-[15.5px] leading-snug font-medium ${goal.done ? "text-secondary line-through" : "text-ink"}`}>{goal.title}</span>
            </button>
            <button type="button" aria-label={`Remove goal: ${goal.title}`} onClick={() => onGoal("cycle_goal_remove", { id: goal.id })} className="grid size-8 shrink-0 place-items-center rounded-full text-[17px] text-secondary/60 hover:text-ink">×</button>
          </li>
        ))}
      </ul>
      {cycle.goals.length < 3 && (
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const title = draft.trim();
            if (!title) return;
            onGoal("cycle_goal_add", { title });
            setDraft("");
          }}
        >
          <input className="h-10 min-w-0 flex-1 rounded-[12px] bg-page px-3 text-[15px] outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40" placeholder="A measurable goal for the 12 weeks" aria-label="Add a 12-week goal" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" disabled={!draft.trim()} className="h-10 rounded-[11px] px-3 text-[14px] font-semibold text-primary disabled:opacity-40">Add</button>
        </form>
      )}
    </section>
  );
}

/** The season's twelve weeks: each a square, deeper green the more it won, red when it lost; this week ringed. */
function SeasonWeeks({ weeks, today }: { weeks: { monday: string; points: number }[]; today: string }) {
  const best = weeks.reduce((top, week) => (week.points > top.points ? week : top), { monday: "", points: 0 });
  const total = weeks.reduce((sum, week) => sum + (week.monday <= today ? week.points : 0), 0);
  const tone = (points: number) => {
    if (points === 0) return "var(--track)";
    const strength = Math.round(30 + Math.min(1, Math.abs(points) / 400) * 70);
    return `color-mix(in srgb, ${points > 0 ? "var(--gain)" : "var(--loss)"} ${strength}%, transparent)`;
  };
  return (
    <div className="mt-3">
      <div className="grid grid-cols-12 gap-1">
        {weeks.map((week, index) => {
          const ahead = week.monday > today;
          const now = !ahead && today <= addDaysLocal(week.monday, 6);
          return (
            <div key={week.monday} className="flex flex-col items-center gap-1">
              <span
                role="img"
                aria-label={`Week ${index + 1}: ${ahead ? "ahead" : `${week.points > 0 ? "+" : week.points < 0 ? "−" : ""}${Math.abs(week.points)} XP`}`}
                title={ahead ? undefined : `${week.points > 0 ? "+" : week.points < 0 ? "−" : ""}${Math.abs(week.points)} XP`}
                className={`block h-7 w-full rounded-[7px] ${ahead ? "border border-dashed border-secondary/30" : ""} ${now ? "shadow-[0_0_0_2px_var(--primary)]" : ""}`}
                style={ahead ? undefined : { background: tone(week.points) }}
              />
              <span className={`text-[10.5px] tabular-nums ${now ? "font-bold text-primary" : "text-secondary"}`}>{index + 1}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[12.5px] text-secondary">
        This season <span className={`font-semibold ${total > 0 ? "text-gain" : total < 0 ? "text-loss" : "text-ink"}`}>{total > 0 ? "+" : total < 0 ? "−" : ""}{Math.abs(total)} XP</span>
        {best.points > 0 && (
          <>
            {" · "}best week {weeks.indexOf(best) + 1} (<span className="font-semibold text-gain">+{best.points}</span>)
          </>
        )}
      </p>
    </div>
  );
}

const addDaysLocal = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const HOUR_PX = 60;

/**
 * Time blocking as he drew it (25 Nov, his reference): the hours down the left with a line at each, an axis,
 * and each block a bold solid slab of its area's colour, exactly as tall as its length, with its hours in the
 * corner and its name large in the middle. Blocks that follow each other touch. A red line marks now.
 */
export function Timeline({ blocks, now, colorOf, onOpen }: { blocks: ReturnType<typeof layoutDay>["blocks"]; now: Date; colorOf: (task: Task) => string; onOpen: (task: Task) => void }) {
  const nowMinute = minuteOfDay(now);
  const from = Math.floor(Math.min(...blocks.map((block) => block.start)) / 60);
  const to = Math.min(24, Math.ceil(Math.max(...blocks.map((block) => block.start + block.minutes)) / 60));
  const hours = Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const top = (minute: number) => ((minute - from * 60) / 60) * HOUR_PX;
  const PAD = 10;
  return (
    <div className="relative mt-4" style={{ height: (to - from) * HOUR_PX + PAD * 2 }}>
      {hours.map((hour) => (
        <div key={hour} className="absolute inset-x-0 flex items-center" style={{ top: top(hour * 60) + PAD - 8, height: 16 }}>
          <span className="w-12 shrink-0 text-[12px] font-medium text-secondary tabular-nums">{String(hour % 24).padStart(2, "0")}:00</span>
          <span className="h-px flex-1 bg-ink/15" />
        </div>
      ))}
      {/* The axis the blocks hang from. */}
      <span className="absolute w-px bg-ink/25" style={{ left: 64, top: 0, bottom: 0 }} />
      <div className="absolute" style={{ left: 76, right: 6, top: PAD, bottom: PAD }}>
        {blocks.map(({ task, start, minutes, column, columns }) => {
          const open = isOpen(task);
          const color = open ? colorOf(task) : "#d1d1d6";
          const ink = open ? inkOn(color) : "#6e6e73";
          const height = Math.max((minutes / 60) * HOUR_PX - 2, 26);
          const roomy = height >= 62;
          return (
            <button
              key={task.id}
              type="button"
              onClick={() => onOpen(task)}
              className="absolute flex flex-col overflow-hidden rounded-[14px] px-3 text-left"
              style={{ top: top(start) + 1, height, left: `calc(${(column / columns) * 100}% + 1px)`, width: `calc(${100 / columns}% - 2px)`, background: color, color: ink, paddingTop: roomy ? 7 : 0, paddingBottom: roomy ? 7 : 0, justifyContent: roomy ? "flex-start" : "center" }}
            >
              {roomy ? (
                <>
                  <span className="text-[11.5px] leading-none font-medium tabular-nums opacity-80">{clockOf(start)} – {clockOf(start + minutes)}</span>
                  <span className={`flex min-h-0 flex-1 items-center justify-center text-center leading-tight font-bold tracking-tight ${open ? "" : "line-through"} ${columns > 1 ? "text-[14px]" : height >= 110 ? "text-[20px]" : "text-[16.5px]"}`}>
                    <span className="line-clamp-2">{task.title}</span>
                  </span>
                </>
              ) : (
                <span className="flex items-baseline gap-2">
                  <span className="shrink-0 text-[11px] font-medium tabular-nums opacity-80">{clockOf(start)} – {clockOf(start + minutes)}</span>
                  <span className={`min-w-0 truncate text-[14px] font-bold tracking-tight ${open ? "" : "line-through"}`}>{task.title}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {nowMinute >= from * 60 && nowMinute <= to * 60 && (
        <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: top(nowMinute) + PAD - 5, height: 10 }} aria-label={`Now, ${clockOf(nowMinute)}`}>
          <span className="w-12 shrink-0" />
          <span className="-ml-0.5 size-2.5 shrink-0 rounded-full bg-overdue ring-2 ring-background" style={{ marginLeft: 11 }} />
          <span className="h-[2px] flex-1 rounded-full bg-overdue" />
        </div>
      )}
    </div>
  );
}
