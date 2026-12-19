"use client";

import { useEffect, useState } from "react";
import type { AppWeekPlan as AppPlan, AppState } from "@/lib/app-types";
import { POINTS } from "@/lib/game-rules";
import { formatTime, localDate } from "@/lib/time";
import { MAX_WEEK_GOALS, shiftDay } from "@/lib/week-rules";
import { CalendarScreen } from "./calendar";
import type { GoalAction } from "./dashboard";
import { CARD } from "./game-ui";
import { WeekGlance } from "./week-glance";
import type { ScreenProps } from "./screens";
import { haptic, pushBack } from "./telegram";

const TZ = "Asia/Tashkent";
const fmt = (at: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, ...options }).format(at);
const utc = (day: string) => new Date(`${day}T12:00:00Z`);

/** The actions the planning takes in the app; each runs Tony's own planning code, and the Telegram card follows. */
export type PlanAction = "plan_place" | "plan_someday" | "plan_skip" | "plan_keep" | "plan_finish" | "plan_pick";

/** "Sat 10:00", or "Today 18:00" / "Tomorrow 09:30". */
function whenLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = localDate(at);
  const today = localDate(now);
  const name = day === today ? "Today" : day === shiftDay(today, 1) ? "Tomorrow" : fmt(at, { weekday: "short" });
  return `${name} ${formatTime(at)}`;
}

/** "14 – 20 December" or "28 December – 3 January". */
function weekSpan(monday: string): string {
  const sunday = shiftDay(monday, 6);
  const day = (date: string, month: boolean) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", ...(month ? { month: "long" } : {}) }).format(utc(date));
  return monday.slice(5, 7) === sunday.slice(5, 7) ? `${day(monday, false)} – ${day(sunday, true)}` : `${day(monday, true)} – ${day(sunday, true)}`;
}

const hoursOf = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60}` : (minutes / 60).toFixed(1).replace(/\.0$/, ""));
const lengthOf = (minutes: number) => (minutes < 60 ? `${minutes} min` : minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}` : `${Math.floor(minutes / 60)}h ${minutes % 60}min`);

/**
 * The Week tab (Tony 2.0, phase 4): Plan, the mockup's planning screen, and Calendar, the calendar as before.
 */
export function WeekTab(props: ScreenProps & { onGoal: (action: GoalAction, payload: Record<string, unknown>) => void; onPlan: (action: PlanAction, payload: Record<string, unknown>) => void; onTimes: (id: number) => Promise<string[]>; onTony: () => void }) {
  const [view, setView] = useState<"plan" | "calendar">("plan");
  const toggle = (
    <div className="grid grid-cols-2 rounded-[10px] bg-[color-mix(in_srgb,var(--secondary)_14%,transparent)] p-0.5" role="tablist" aria-label="Plan or calendar">
      {(["plan", "calendar"] as const).map((option) => (
        <button key={option} type="button" role="tab" aria-selected={view === option} onClick={() => (haptic("select"), setView(option))} className={`h-8 rounded-[8px] px-3.5 text-[13px] font-semibold ${view === option ? "bg-background shadow-sm" : "text-secondary"}`}>
          {option === "plan" ? "List" : "Calendar"}
        </button>
      ))}
    </div>
  );
  if (view === "calendar") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 justify-end px-4 pt-2 md:px-6 md:pt-4">{toggle}</div>
        <CalendarScreen {...props} />
      </div>
    );
  }
  // The week at a glance (17 Dec): planning itself moved into the chat with Tony.
  return <WeekGlance state={props.state} now={props.now} onGoal={props.onGoal} onTony={props.onTony} toggle={toggle} onOpen={props.onOpen} onToggle={props.onToggle} onAdd={props.onAdd} />;
}

/** The in-app planning page of phase 4; its steps move into the chat with Tony (phase 5). */
export function WeekPlan({ state, now, onGoal, onPlan, onTimes, onTony, toggle }: { state: AppState; now: Date; onGoal: (action: GoalAction, payload: Record<string, unknown>) => void; onPlan: (action: PlanAction, payload: Record<string, unknown>) => void; onTimes: (id: number) => Promise<string[]>; onTony: () => void; toggle: React.ReactNode }) {
  const plan = state.weekPlan ?? null;
  const [asking, setAsking] = useState<AppPlan["items"][number] | null>(null);
  const season = state.game?.season;
  const seasonWeek = state.cycle?.state === "running" && plan ? Math.floor((Date.parse(`${plan.week}T12:00:00Z`) - Date.parse(`${state.cycle.start_on}T12:00:00Z`)) / (7 * 86_400_000)) + 1 : undefined;

  return (
    <div className="flex-1 overflow-y-auto bg-page pb-10">
      <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 md:px-8">
        <header className="flex items-end justify-between gap-3 px-1 pt-3 md:pt-8">
          <div className="min-w-0">
            <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Week</h1>
            {plan && (
              <p className="text-[15px] text-secondary">
                {weekSpan(plan.week)}
                {season && seasonWeek && seasonWeek >= 1 && seasonWeek <= 12 ? ` · Season ${season}, week ${seasonWeek}` : ""}
              </p>
            )}
          </div>
          <div className="shrink-0 pb-1">{toggle}</div>
        </header>

        {!plan ? (
          <section className={`${CARD} p-[18px]`}>
            <h2 className="text-[17px] font-semibold">Nothing to plan yet</h2>
            <p className="mt-1 text-[14px] text-secondary">The week&apos;s planning opens here on Sunday.</p>
          </section>
        ) : (
          <>
            <Priorities plan={plan} onGoal={onGoal} onPick={(title) => onPlan("plan_pick", { title })} />
            <WhenForEach plan={plan} now={now} onAsk={setAsking} onPlan={onPlan} />
            <Load plan={plan} now={now} />
            <Finish plan={plan} now={now} onFinish={() => onPlan("plan_finish", {})} onTony={onTony} />
          </>
        )}
      </div>
      {asking && plan && <WhenSheet item={asking} now={now} week={plan.week} onTimes={onTimes} onClose={() => setAsking(null)} onPlan={onPlan} />}
    </div>
  );
}

/** The week's priorities (the weekly goals), numbered; suggestions to add in one tap; his own in words. */
function Priorities({ plan, onGoal, onPick }: { plan: AppPlan; onGoal: (action: GoalAction, payload: Record<string, unknown>) => void; onPick: (title: string) => void }) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const chosen = new Set(plan.goals.map((goal) => goal.title.toLowerCase()));
  const offers = plan.suggestions.filter((title) => !chosen.has(title.toLowerCase()));
  const full = plan.goals.length >= MAX_WEEK_GOALS;
  return (
    <section className={`${CARD} flex flex-col gap-2.5 px-[18px] py-4`} aria-label="Priorities">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[17px] font-semibold">Priorities</h2>
        <span className="text-[13px] text-secondary">{plan.goals.length ? `${plan.goals.length} of ${MAX_WEEK_GOALS}` : "what this week is for"}</span>
      </div>
      {plan.goals.map((goal, index) => (
        <div key={goal.id} className="flex items-baseline gap-3">
          <button type="button" onClick={() => onGoal("week_goal_done", { id: goal.id, done: !goal.done })} aria-label={goal.done ? `Reached: ${goal.title}. Tap to undo` : `Mark reached: ${goal.title}`} className="w-3.5 shrink-0 text-[15px] font-bold text-primary">
            {goal.done ? "✓" : index + 1}
          </button>
          <span className={`min-w-0 flex-1 text-[15px] leading-5 ${goal.done ? "text-secondary line-through" : ""}`}>{goal.title}</span>
          <button type="button" onClick={() => onGoal("week_goal_remove", { id: goal.id })} aria-label={`Remove: ${goal.title}`} className="-my-3 grid size-11 shrink-0 place-items-center text-[17px] text-secondary/60">
            ×
          </button>
        </div>
      ))}
      {!full && offers.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {offers.slice(0, 4).map((title) => (
            <button key={title} type="button" onClick={() => onPick(title)} className="flex h-9 max-w-full items-center gap-1.5 rounded-full bg-primary-soft px-3 text-[13.5px] font-medium text-primary-ink">
              <span className="text-[15px] leading-none">+</span>
              <span className="truncate">{title}</span>
            </button>
          ))}
        </div>
      )}
      {!full &&
        (adding ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const title = draft.trim();
              if (!title) return;
              onGoal("week_goal_add", { title, week: plan.week });
              setDraft("");
              setAdding(false);
            }}
          >
            <input autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="A priority for this week" aria-label="A priority for this week" className="h-11 min-w-0 flex-1 rounded-[12px] bg-page px-3 text-[15px] outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40" />
            <button type="submit" disabled={!draft.trim()} className="h-11 rounded-[12px] px-3 text-[15px] font-semibold text-primary disabled:opacity-40">
              Add
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="flex min-h-11 items-center gap-3 text-[15px] text-primary">
            <span className="w-3.5 text-[18px] leading-none">+</span>Add a priority
          </button>
        ))}
    </section>
  );
}

/** "When for each?" (the mockup): last week's unfinished, each with its time or "When?"; a clash opens under its row. */
function WhenForEach({ plan, now, onAsk, onPlan }: { plan: AppPlan; now: Date; onAsk: (item: AppPlan["items"][number]) => void; onPlan: (action: PlanAction, payload: Record<string, unknown>) => void }) {
  const live = plan.items.filter((item) => item.state === "open" || item.state === "planned" || item.state === "done");
  const planned = plan.items.filter((item) => item.state === "planned").length;
  const parked = plan.items.filter((item) => item.state === "someday").length;
  const skipped = plan.items.filter((item) => item.state === "skipped").length;
  const todo = plan.items.filter((item) => item.state === "open" || item.state === "planned").length;
  return (
    <section className={`${CARD} py-1.5`} aria-label="When for each?">
      <div className="flex flex-col gap-0.5 px-[18px] pt-3 pb-1">
        <h2 className="text-[17px] font-semibold">{live.length ? "When for each?" : "Nothing left from last week"}</h2>
        {live.length > 0 && (
          <p className="text-[13px] text-secondary">
            Unfinished from last week · {planned} of {todo} planned
          </p>
        )}
      </div>
      <ul>
        {live.map((item) => {
          const clash = plan.clash?.id === item.id ? plan.clash : null;
          const done = item.state === "done";
          return (
            <li key={item.id} className="px-[18px]">
              <div className="flex min-h-[52px] items-center gap-3 border-b border-hairline">
                <span className={`grid size-5 shrink-0 place-items-center rounded-full ${done ? "bg-primary" : "border-[1.8px]"}`} style={done ? undefined : { borderColor: item.urgent ? "var(--p1)" : "color-mix(in srgb, var(--secondary) 45%, transparent)" }}>
                  {done && (
                    <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
                      <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <span className={`min-w-0 flex-1 py-2.5 text-[15px] leading-5 ${done ? "text-secondary line-through" : ""}`}>{item.title}</span>
                {!done && (
                  <button type="button" onClick={() => onAsk(item)} className="flex min-h-11 shrink-0 items-center" aria-label={item.at ? `${item.title}: ${whenLabel(item.at, now)}. Change` : `When for ${item.title}?`}>
                    <span
                      className={`inline-flex h-8 items-center rounded-full px-3 text-[14px] font-semibold ${clash ? "bg-[color-mix(in_srgb,var(--c-work)_14%,transparent)] text-[color-mix(in_srgb,var(--c-work)_75%,black)]" : item.at ? "bg-primary-soft text-primary-ink" : "bg-primary text-white"}`}
                    >
                      {item.at ? whenLabel(item.at, now) : "When?"}
                    </span>
                  </button>
                )}
              </div>
              {clash && (
                <div className="fade-in mt-2.5 mb-3 flex flex-col gap-2.5 rounded-[14px] bg-[color-mix(in_srgb,var(--c-work)_9%,var(--background))] px-3.5 py-3">
                  <p className="text-[14px] leading-[19px] text-[color-mix(in_srgb,var(--c-work)_70%,black)]">
                    <span className="font-semibold">
                      {whenLabel(clash.at, now)} already has {clash.with}
                      {clash.urgent ? ", and both are urgent" : ""}.
                    </span>{" "}
                    {clash.free ? `Move ${item.title.length > 34 ? "it" : item.title} to ${whenLabel(clash.free, now)}?` : "One of them needs another time."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {clash.free && (
                      <button type="button" onClick={() => onPlan("plan_place", { id: item.id, at: clash.free })} className="h-11 rounded-full bg-[color-mix(in_srgb,var(--c-work)_88%,black)] px-4 text-[14px] font-semibold text-white">
                        Move to {whenLabel(clash.free, now).replace(/^\w+ /, "")}
                      </button>
                    )}
                    <button type="button" onClick={() => onPlan("plan_keep", {})} className="h-11 rounded-full bg-background px-4 text-[14px] font-semibold text-[color-mix(in_srgb,var(--c-work)_70%,black)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--c-work)_35%,transparent)]">
                      Keep both
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {(parked > 0 || skipped > 0 || plan.routines > 0) && (
        <p className="px-[18px] pt-2.5 text-[13px] text-secondary">
          {[parked && `${parked} for someday`, skipped && `${skipped} left as they are`, plan.routines && `${plan.routines} missed ${plan.routines === 1 ? "routine comes" : "routines come"} round anyway`].filter(Boolean).join(" · ")}
        </p>
      )}
      <p className="px-[18px] pt-2.5 pb-2.5 text-[13px] text-secondary">Tap a time, or just tell Tony: “posts Saturday at 10”.</p>
    </section>
  );
}

/** More than this in a day, and the day is full. */
const FULL_DAY = 6 * 60;

/** The week's load (the mockup): hours planned each day, a full day in orange, and where a task could go instead. */
function Load({ plan, now }: { plan: AppPlan; now: Date }) {
  const today = localDate(now);
  const top = Math.max(FULL_DAY + 60, ...plan.load.map((day) => day.minutes));
  const full = plan.load.filter((day) => day.minutes > FULL_DAY && day.day >= today);
  const free = plan.load.filter((day) => day.day >= today && day.minutes <= FULL_DAY).sort((a, b) => a.minutes - b.minutes)[0];
  const name = (day: string, long = false) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: long ? "long" : "short" }).format(utc(day));
  return (
    <section className={`${CARD} flex flex-col gap-3 px-[18px] pt-4 pb-3.5`} aria-label="Load">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[17px] font-semibold">Load</h2>
        <span className="text-[13px] text-secondary">hours planned</span>
      </div>
      <div className="grid h-24 grid-cols-7 items-end gap-2">
        {plan.load.map((day) => {
          const over = day.minutes > FULL_DAY;
          return (
            <div key={day.day} className="flex h-24 flex-col items-center justify-end gap-1" role="img" aria-label={`${name(day.day, true)}: ${hoursOf(day.minutes)} hours`}>
              <span className="text-[11px] text-secondary tabular-nums">{day.minutes ? hoursOf(day.minutes) : ""}</span>
              <span className="block w-full max-w-7 rounded-[6px]" style={{ height: Math.max(day.minutes ? 4 : 0, Math.round((day.minutes / top) * 80)), background: over ? "var(--c-work)" : day.day === today ? "var(--primary)" : "color-mix(in srgb, var(--primary) 26%, transparent)" }} />
            </div>
          );
        })}
      </div>
      <div className="grid grid-cols-7 gap-2">
        {plan.load.map((day) => (
          <span key={day.day} className={`text-center text-[11px] ${day.day === today ? "font-semibold text-primary" : day.minutes > FULL_DAY ? "font-semibold text-[color-mix(in_srgb,var(--c-work)_75%,black)]" : "text-secondary"}`}>
            {name(day.day)}
          </span>
        ))}
      </div>
      {full.length > 0 && (
        <p className="text-[14px] leading-[19px] text-[color-mix(in_srgb,var(--c-work)_70%,black)]">
          {name(full[0].day, true)} is full: {hoursOf(full[0].minutes)} hours planned.{free ? ` Move one task to ${name(free.day, true)}?` : ""}
        </p>
      )}
    </section>
  );
}

/** Plan with Tony (his words), and Finish: the week set, +80 Discipline by Monday 12:00. */
function Finish({ plan, now, onFinish, onTony }: { plan: AppPlan; now: Date; onFinish: () => void; onTony: () => void }) {
  const late = now.getTime() > Date.parse(plan.deadline);
  return (
    <div className="space-y-2.5">
      <div className="flex gap-2.5">
        <button type="button" onClick={onTony} className="flex h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-background text-[16px] font-semibold text-primary-ink">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden>
            <circle cx="12" cy="12" r="6.2" />
            <ellipse cx="12" cy="12" rx="10" ry="3.4" transform="rotate(-20 12 12)" />
          </svg>
          Plan with Tony
        </button>
        <button type="button" disabled={plan.finished} onClick={() => (haptic("success"), onFinish())} className="h-[50px] flex-1 rounded-full bg-primary text-[16px] font-semibold text-white disabled:bg-[color-mix(in_srgb,var(--gain)_14%,var(--background))] disabled:text-gain">
          {plan.finished ? "✓ Week set" : "Finish"}
        </button>
      </div>
      <p className="text-center text-[13px] text-secondary">
        {plan.finished ? (
          <>The week is set{plan.onTelegram ? " (the Telegram card says so too)" : ""}.</>
        ) : late ? (
          "Monday 12:00 has passed: this plan earns no points, but it still steers your week."
        ) : (
          <>
            Finish by {fmt(new Date(plan.deadline), { weekday: "long" })} 12:00 · <span className="font-semibold text-gain">+{POINTS.week} Discipline</span>
          </>
        )}
      </p>
    </div>
  );
}

/** "When for …?": two free times Tony found (his routine and the week's load in mind), any other time, someday, or skip. */
function WhenSheet({ item, now, week, onTimes, onClose, onPlan }: { item: AppPlan["items"][number]; now: Date; week: string; onTimes: (id: number) => Promise<string[]>; onClose: () => void; onPlan: (action: PlanAction, payload: Record<string, unknown>) => void }) {
  const [times, setTimes] = useState<string[] | null>(null);
  const [custom, setCustom] = useState("");
  useEffect(() => pushBack(onClose), [onClose]);
  useEffect(() => {
    let live = true;
    onTimes(item.id)
      .then((found) => live && setTimes(found))
      .catch(() => live && setTimes([]));
    return () => {
      live = false;
    };
  }, [item.id, onTimes]);
  const place = (at: string) => {
    onPlan("plan_place", { id: item.id, at });
    onClose();
  };
  const today = localDate(now);
  const first = today > week ? today : week;
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label={`When for ${item.title}?`} onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom w-full max-w-md rounded-t-sheet bg-page px-4 pt-4 pb-6 md:rounded-[24px]">
        <h2 className="px-1 text-[20px] leading-6 font-bold tracking-[-0.3px]">When for {item.title}?</h2>
        <p className="mt-1 px-1 text-[14px] text-secondary">
          About {lengthOf(item.minutes)}
          {item.urgent ? " · urgent" : ""}
        </p>
        <div className={`${CARD} mt-4 flex flex-col gap-2 p-3`}>
          <p className="px-1 text-[13px] font-semibold text-secondary">Free times</p>
          {times === null && <p className="px-1 py-2 text-[14px] text-secondary">Looking at your week…</p>}
          {times?.length === 0 && <p className="px-1 py-2 text-[14px] text-secondary">No free time left this week. Pick a time below.</p>}
          {times?.map((at, index) => (
            <button key={at} type="button" onClick={() => place(at)} className={`h-12 rounded-[14px] text-[16px] font-semibold ${index === 0 ? "bg-primary text-white" : "bg-primary-soft text-primary-ink"}`}>
              {whenLabel(at, now)}
            </button>
          ))}
          <div className="mt-1 flex items-center gap-2">
            <input type="datetime-local" value={custom} min={`${first}T00:00`} max={`${shiftDay(week, 6)}T23:59`} onChange={(event) => setCustom(event.target.value)} aria-label="Another day and time" className="h-12 min-w-0 flex-1 rounded-[14px] bg-page px-3 text-[15px] outline-none focus:ring-2 focus:ring-primary/40" />
            <button type="button" disabled={!custom} onClick={() => place(new Date(`${custom}:00+05:00`).toISOString())} className="h-12 shrink-0 rounded-[14px] px-4 text-[15px] font-semibold text-primary disabled:opacity-40">
              Set
            </button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button type="button" onClick={() => (onPlan("plan_someday", { id: item.id }), onClose())} className="h-12 rounded-[14px] bg-background text-[15px] font-semibold">
            Someday
          </button>
          <button type="button" onClick={() => (onPlan("plan_skip", { id: item.id }), onClose())} className="h-12 rounded-[14px] bg-background text-[15px] font-semibold">
            Skip
          </button>
          <button type="button" onClick={onClose} className="h-12 rounded-[14px] bg-background text-[15px] font-semibold text-secondary">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
