"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { AppState } from "@/lib/app-types";
import { addDays, mondayOf } from "@/lib/game-rules";
import type { Task } from "@/lib/tasks";
import { localDate } from "@/lib/time";
import type { GoalAction } from "./dashboard";
import { CARD } from "./game-ui";
import { haptic, pushBack } from "./telegram";
import { AddRow, DayRow } from "./today";

/*
 * The Week tab as the week at a glance (17 Dec, his question "why is it here? what's the point of it?"): planning
 * moved into the chat with Tony, so this page only shows the week — its priorities, then each day with what is on it
 * (done days as a count, today marked, the days ahead with their times and hours) — and one way to plan: with Tony.
 */

const utc = (day: string) => new Date(`${day}T12:00:00Z`);
const dayName = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(utc(day));
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const hours = (minutes: number) => (minutes >= 60 ? `${+(minutes / 60).toFixed(1)}h` : minutes ? `${minutes}m` : "");
const FULL_DAY = 360;

export function WeekGlance(props: {
  state: AppState;
  now: Date;
  onGoal: (action: GoalAction, payload: Record<string, unknown>) => void;
  onTony: () => void;
  toggle: ReactNode;
  /** A day opens to all of its tasks (17 Dec: "+2 more" led nowhere). */
  onOpen: (task: Task) => void;
  onToggle: (task: Task) => void;
  onAdd: (target?: { day?: string }) => void;
}) {
  const { state, now, onGoal, onTony, toggle, onOpen, onToggle, onAdd } = props;
  const [opened, setOpened] = useState<string | null>(null);
  const today = localDate(now);
  const monday = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const goals = (state.weekGoals ?? []).filter((goal) => goal.week_start === monday);
  const ofDay = (day: string) =>
    state.tasks
      .filter((task: Task) => task.due_at && localDate(new Date(task.due_at)) === day && (task as Task & { kind?: string }).kind !== "prayer" && task.status !== "skipped")
      .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
  const all = days.flatMap(ofDay);
  const done = all.filter((task) => task.status === "done").length;
  const planned = all.reduce((sum, task) => sum + (task.duration_minutes ?? 30), 0);
  const season = state.game ? `week ${Math.max(1, Math.ceil(state.game.seasonDay / 7))}` : null;
  const sunday = new Date(`${today}T12:00:00Z`).getUTCDay() === 0;

  return (
    <div className="flex-1 overflow-y-auto bg-page pb-12">
      <div className="mx-auto w-full max-w-[720px] space-y-7 px-4 md:px-8">
        <header className="flex items-end justify-between gap-3 px-1 pt-3 md:pt-8">
          <div className="min-w-0">
            <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Week</h1>
            <p className="text-[15px] text-secondary">
              {dayName(days[0], { day: "numeric" })} – {dayName(days[6], { day: "numeric", month: "short" })}
              {season ? ` · ${season}` : ""}
            </p>
          </div>
          <div className="mb-1">{toggle}</div>
        </header>

        <section className={`${CARD} -mt-2 flex items-center gap-4 px-[18px] py-4`} aria-label="The week so far">
          <svg viewBox="0 0 44 44" className="size-[52px] shrink-0 -rotate-90" aria-hidden>
            <circle cx={22} cy={22} r={18} fill="none" stroke="var(--track)" strokeWidth={5} />
            <circle cx={22} cy={22} r={18} fill="none" stroke="var(--primary)" strokeWidth={5} strokeLinecap="round" strokeDasharray={113.1} strokeDashoffset={113.1 * (1 - (all.length ? done / all.length : 0))} />
          </svg>
          <div className="min-w-0 flex-1">
            <p className="text-[22px] leading-7 font-bold tracking-[-0.4px] tabular-nums">
              {done} of {all.length} done
            </p>
            <p className="text-[14px] text-secondary">
              {hours(planned) || "Nothing"} planned · {goals.filter((goal) => goal.done).length} of {goals.length} priorities
            </p>
          </div>
        </section>

        <section aria-label="Priorities">
          <div className="flex min-h-9 items-end justify-between px-1">
            <h2 className="text-[22px] leading-7 font-bold tracking-[-0.4px]">Priorities</h2>
            <span className="pb-0.5 text-[13px] text-secondary">what this week is for</span>
          </div>
          <div className={`${CARD} mt-3 py-1`}>
            {goals.length === 0 && <p className="px-[18px] py-4 text-[15px] text-secondary">No priorities yet. Plan the week with Tony and pick two or three.</p>}
            {goals.map((goal) => (
              <button key={goal.id} type="button" onClick={() => (haptic("select"), onGoal("week_goal_done", { id: goal.id, done: !goal.done }))} aria-pressed={goal.done} className="flex min-h-[54px] w-full items-center gap-3 px-[18px] text-left">
                <span className={`grid size-[24px] shrink-0 place-items-center rounded-full ${goal.done ? "bg-gain text-white" : "border-[1.5px] border-secondary/45"}`} aria-hidden>
                  {goal.done && (
                    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 12.5 4.5 4.5L19 7.5" />
                    </svg>
                  )}
                </span>
                <span className={`flex-1 border-b border-hairline py-3 text-[16px] leading-5 font-medium ${goal.done ? "text-secondary line-through" : ""}`}>{goal.title}</span>
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Days">
          <div className="flex min-h-9 items-end justify-between px-1">
            <h2 className="text-[22px] leading-7 font-bold tracking-[-0.4px]">Days</h2>
          </div>
          <div className={`${CARD} mt-3 py-1`}>
            {days.map((day) => {
              const list = ofDay(day);
              const past = day < today;
              const isToday = day === today;
              const minutes = list.reduce((sum, task) => sum + (task.duration_minutes ?? 30), 0);
              const finished = list.filter((task) => task.status === "done").length;
              return (
                <button type="button" key={day} onClick={() => (haptic("select"), setOpened(day))} aria-label={`${dayName(day, { weekday: "long", day: "numeric", month: "long" })}: all its tasks`} className={`flex w-full gap-3.5 px-[18px] py-3 text-left active:bg-page [&+&]:border-t [&+&]:border-hairline ${isToday ? "bg-primary-soft/60" : ""}`}>
                  <div className={`w-11 shrink-0 ${past ? "opacity-45" : ""}`}>
                    <p className={`text-[12px] font-semibold uppercase ${isToday ? "text-primary" : "text-secondary"}`}>{dayName(day, { weekday: "short" })}</p>
                    <p className={`text-[22px] leading-7 font-bold tabular-nums ${isToday ? "text-primary" : ""}`}>{dayName(day, { day: "numeric" })}</p>
                  </div>
                  <div className="min-w-0 flex-1 pt-0.5">
                    {past ? (
                      <p className="text-[14.5px] text-secondary">
                        {list.length === 0 ? "Nothing planned" : <><span className={finished === list.length ? "font-semibold text-gain" : "font-semibold text-ink"}>{finished === list.length ? "✓ " : ""}{finished} of {list.length} done</span>{finished < list.length ? ` · ${list.length - finished} missed` : ""}</>}
                      </p>
                    ) : list.length === 0 ? (
                      <p className="text-[14.5px] text-secondary">{day === addDays(monday, 6) ? "Free · plan next week in the evening" : "Free"}</p>
                    ) : (
                      <>
                        {list.slice(0, 3).map((task) => (
                          <p key={task.id} className={`truncate text-[14.5px] leading-6 ${task.status === "done" ? "text-secondary line-through" : ""}`}>
                            <span className="mr-2 font-semibold text-secondary tabular-nums">{task.anytime ? "Any time" : clock(task.due_at!)}</span>
                            {task.title}
                            {task.priority === 1 && task.status !== "done" && <span className="text-loss"> ●</span>}
                          </p>
                        ))}
                        {list.length > 3 && <p className="text-[13px] text-secondary">+{list.length - 3} more</p>}
                      </>
                    )}
                  </div>
                  {minutes > 0 && !past && <span className={`shrink-0 pt-1 text-[12.5px] tabular-nums ${minutes >= FULL_DAY ? "font-semibold text-[#c2570c]" : "text-secondary"}`}>{hours(minutes)}</span>}
                  <svg viewBox="0 0 24 24" className="mt-1.5 size-4 shrink-0 text-secondary/60" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </button>
              );
            })}
          </div>
        </section>

        <div>
          <button type="button" onClick={() => (haptic("select"), onTony())} className="flex h-[54px] w-full items-center justify-center gap-2 rounded-[18px] bg-primary text-[17px] font-semibold text-white shadow-[0_10px_24px_-10px_rgb(47_107_240/0.6)]">
            {sunday ? "Plan next week with Tony" : "Plan with Tony"}
          </button>
          <p className="mt-2 text-center text-[13px] text-secondary">Planning happens in the chat: priorities, last week&apos;s tasks, then the week. Finish by Monday 12:00 · +80 XP</p>
        </div>
      </div>
      {opened && <DaySheet day={opened} tasks={ofDay(opened)} now={now} onOpen={onOpen} onToggle={onToggle} onAdd={() => (setOpened(null), onAdd({ day: opened }))} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** One day of the week opened: every task on it, ticked and opened as on Today, and a new one for that day. */
function DaySheet({ day, tasks, now, onOpen, onToggle, onAdd, onClose }: { day: string; tasks: Task[]; now: Date; onOpen: (task: Task) => void; onToggle: (task: Task) => void; onAdd: () => void; onClose: () => void }) {
  useEffect(() => pushBack(onClose), [onClose]);
  const list = tasks;
  const open = list.filter((task) => task.status !== "done").length;
  const minutes = list.reduce((sum, task) => sum + (task.duration_minutes ?? 30), 0);
  const big3 = (task: Task) => task.big3_on === day;
  const chip = <span className="shrink-0 rounded-full bg-primary-soft px-2 py-px text-[11.5px] font-semibold text-primary-ink">Big 3</span>;
  const rows = [...list].sort((a, b) => Number(big3(b)) - Number(big3(a)) || Number(Boolean(a.anytime)) - Number(Boolean(b.anytime)) || Date.parse(a.due_at!) - Date.parse(b.due_at!));
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/30 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label={dayName(day, { weekday: "long", day: "numeric", month: "long" })} onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom max-h-[82dvh] w-full max-w-md overflow-y-auto rounded-t-[32px] bg-background pt-2 pb-4 shadow-[0_-12px_40px_rgb(0_0_0/0.14)] md:rounded-[32px]">
        <div className="mx-auto mb-1.5 h-[5px] w-9 rounded-full bg-black/15" aria-hidden />
        <div className="flex items-start justify-between gap-3 px-[18px] pt-1 pb-2">
          <div>
            <h2 className="text-[22px] leading-7 font-bold tracking-[-0.4px]">{dayName(day, { weekday: "long", day: "numeric", month: "long" })}</h2>
            <p className="text-[14px] text-secondary">{list.length === 0 ? "Nothing on it yet" : `${list.length} ${list.length === 1 ? "task" : "tasks"} · ${open} open · ${hours(minutes)}`}</p>
          </div>
          <button type="button" onClick={onClose} className="min-h-9 text-[16px] font-semibold text-primary">Done</button>
        </div>
        <ul>
          {rows.map((task) => (
            <DayRow key={task.id} task={task} now={now} after={big3(task) ? chip : undefined} onOpen={onOpen} onToggle={onToggle} />
          ))}
        </ul>
        <AddRow label={`Add for ${dayName(day, { weekday: "long" })}`} onAdd={onAdd} />
      </div>
    </div>
  );
}
