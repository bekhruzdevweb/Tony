"use client";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BIG3, big3Done, big3For } from "@/lib/big3-rules";
import { layoutDay } from "@/lib/day-calendar";
import { CATEGORY_NAMES, POINTS, inboxPoints, signed, staleInbox, streakFactor } from "@/lib/game-rules";
import { staysPut } from "@/lib/stays-put";
import type { Task } from "@/lib/tasks";
import { formatTime, localDate, minuteOfDay } from "@/lib/time";
import { splitToday } from "@/lib/today";
import { shiftDay } from "@/lib/week-rules";
import { Timeline } from "./dashboard";
import { FocusMode } from "./focus-mode";
import { CARD, CoreSheet, LevelCard, WeekStrip, xpPreview } from "./game-ui";
import type { ScreenProps } from "./screens";
import { haptic } from "./telegram";
import { RowActionsContext, formatMinutes, isOpen } from "./ui";

const TZ = "Asia/Tashkent";
const OWNER = "Behruzbek";
const fmt = (at: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, ...options }).format(at);

type Extra = {
  /** His words to Tony ("IELTS at 9 for 90 minutes"): Tony makes the task. */
  onQuickAdd: (text: string) => Promise<void>;
  /** Everything left over from earlier days moves, in one tap. */
  onReschedule: (to: "today" | "tomorrow") => void;
  onBig3: (action: "big3_set" | "big3_clear", payload: Record<string, unknown>) => void;
  onSkip: (task: Task) => void;
  /** Start on a task: it is marked started (the focus timer runs here). */
  onStart: (task: Task) => void;
  /** Phones: the avatar opens projects and settings. */
  onMenu: () => void;
  /** The inbox, from the warning that it is costing points. */
  onInbox: () => void;
  /** The nightly "Plan tomorrow": planning tomorrow with Tony in the chat. */
  onPlanTomorrow?: () => void;
};

/** A day's reading order: timed tasks by their clock time, then the ones with no time. */
const clockRank = (task: Task) => (task.anytime || !task.due_at ? 24 * 60 + (task.main_priority ? 0 : 1) : minuteOfDay(new Date(task.due_at)));
const byClock = (a: Task, b: Task) => clockRank(a) - clockRank(b) || a.id - b.id;

/**
 * Today (Tony 2.0, phase 2): the level card with the core, the week in points, the focus of the day with a timer,
 * today's list with what each task is worth, then what is left over, the prayers, the Big 3 and the day's blocks.
 */
export function TodayScreen(props: ScreenProps & Extra) {
  const { state, now, onOpen, onToggle, onAdd, onQuickAdd, onReschedule, onBig3, onSkip, onStart, onMenu, onInbox } = props;
  const today = localDate(now);
  const game = state.game ?? null;
  const [core, setCore] = useState(false);
  // Focus mode (17 Dec): Start fills the screen with the core and the session's countdown.
  const [focus, setFocus] = useState<{ task: Task; at: number } | null>(null);

  const { carried: late, timed, done } = splitToday(state.tasks, now);
  const carried = late.filter((task) => !staysPut(task));
  const missed = late.filter(staysPut);
  const list = [...timed, ...done].filter((task) => task.kind !== "prayer").sort(byClock);
  const left = list.filter(isOpen).length;
  const areaOf = (task: Task) => state.projects.find((project) => project.id === task.project_id);
  const earned = new Map((game?.earned ?? []).map((entry) => [entry.taskId, entry.points]));
  const worth = (task: Task) => xpPreview(task, areaOf(task)?.name, today);
  const { blocks } = layoutDay(state.tasks, today);

  const hour = Number(fmt(now, { hour: "numeric", hour12: false })) % 24;
  const greeting = hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="flex-1 overflow-y-auto bg-page pb-10">
      <div className="mx-auto w-full max-w-[1100px] px-4 md:px-8">
        <header className="flex items-start justify-between gap-3 px-1 pt-3 md:pt-8">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-secondary">{fmt(now, { weekday: "long", day: "numeric", month: "long" })}</p>
            <h1 className="mt-1 text-[30px] leading-[34px] font-bold tracking-[-0.4px]">
              {greeting},<br />
              {OWNER}
            </h1>
          </div>
          <button type="button" onClick={onMenu} aria-label="Projects and settings" className="mt-1 grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft text-[16px] font-semibold text-primary-ink md:hidden">
            {OWNER[0]}
          </button>
        </header>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
          <div className="min-w-0 space-y-4">
            {game && <LevelCard game={game} done={list.length - left} total={list.length} onOpen={() => setCore(true)} />}
            {game && <WeekStrip game={game} today={today} />}
            <FocusCard tasks={timed.filter((task) => task.kind !== "prayer")} today={today} worth={worth} areaName={(task) => areaOf(task)?.name} onToggle={onToggle} onStart={(task) => (onStart(task), setFocus({ task, at: Date.now() }))} />

            <TaskLists state={state} now={now} list={list} left={left} worth={worth} earned={earned} onOpen={onOpen} onToggle={onToggle} onAdd={onAdd} onQuickAdd={onQuickAdd} onPlan={props.onPlanTomorrow} />

            {carried.length > 0 && (
              <Folded title="Overdue" count={carried.length} tone="loss" hint="Left over from earlier days. Done late, a task pays half." actions={
                <>
                  <button type="button" onClick={() => onReschedule("today")} className="h-8 rounded-full bg-primary-soft px-3 text-[13px] font-semibold text-primary-ink">All to today</button>
                  <button type="button" onClick={() => onReschedule("tomorrow")} className="h-8 rounded-full px-2.5 text-[13px] font-medium text-secondary">Tomorrow</button>
                </>
              }>
                {carried.map((task) => (
                  <DayRow key={task.id} task={task} now={now} overdue points={worth(task).points} onOpen={onOpen} onToggle={onToggle} />
                ))}
              </Folded>
            )}

            {game && <InboxWarning tasks={state.tasks} startedAt={game.startedAt} now={now} onInbox={onInbox} />}

            {missed.length > 0 && (
              <Folded title="Missed" count={missed.length} hint="Not done, and kept on their own day. Skip one, or move it yourself.">
                {missed.map((task) => (
                  <DayRow key={task.id} task={task} now={now} overdue points={worth(task).points} onOpen={onOpen} onToggle={onToggle} after={
                    <button type="button" onClick={() => onSkip(task)} className="h-8 shrink-0 rounded-full bg-page px-3 text-[12.5px] font-medium text-secondary">Skip</button>
                  } />
                ))}
              </Folded>
            )}
          </div>

          <div className="min-w-0 space-y-4">
            <Prayers state={state} now={now} onToggle={onToggle} />
            <Big3Card state={state} today={today} hour={hour} onBig3={onBig3} onToggle={onToggle} onOpen={onOpen} />
            {blocks.length > 0 && (
              <section className={`${CARD} p-[18px]`} aria-label="The day's blocks">
                <h2 className="text-[17px] font-semibold">Time blocks</h2>
                <p className="text-[13px] text-secondary">Today hour by hour.</p>
                <Timeline blocks={blocks} now={now} colorOf={(task) => areaOf(task)?.color ?? "var(--primary)"} onOpen={onOpen} />
              </section>
            )}
          </div>
        </div>
      </div>
      {core && game && <CoreSheet game={game} onClose={() => setCore(false)} />}
      {focus && game && (
        <FocusMode
          title={focus.task.title}
          detail={[areaOf(focus.task)?.name, `${Math.min(25, focus.task.duration_minutes ?? 25)} min`].filter(Boolean).join(" · ")}
          minutes={Math.min(25, focus.task.duration_minutes ?? 25)}
          startedAt={focus.at}
          stage={game.stage}
          rings={game.rings}
          onClose={() => setFocus(null)}
          onDone={() => (onToggle(focus.task), setFocus(null))}
        />
      )}
    </div>
  );
}

/** One task of the day (the mockup's row): its circle, its time, its name, and what it is worth or earned. */
export function DayRow({ task, now, points, overdue, label, after, onOpen, onToggle }: { task: Task; now: Date; points?: number; overdue?: boolean; label?: string; after?: ReactNode; onOpen: (task: Task) => void; onToggle: (task: Task) => void }) {
  const actions = useContext(RowActionsContext);
  const pressed = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const longPressed = useRef(false);
  const done = !isOpen(task);
  const due = task.due_at ? new Date(task.due_at) : undefined;
  const day = due ? localDate(due) : undefined;
  const time = label ?? (!due ? "" : overdue && day !== localDate(now) ? fmt(due, { day: "numeric", month: "short" }) : task.anytime ? "Any" : formatTime(due));
  const ring = task.priority === 1 ? "var(--p1)" : task.priority === 2 ? "var(--p2)" : undefined;
  const parts = actions?.parts(task.id) ?? [];

  // Long-press (phones): the row's menu, to move, edit or delete it.
  const startPress = (event: React.PointerEvent) => {
    if (event.pointerType === "mouse" || !actions) return;
    longPressed.current = false;
    pressed.current = setTimeout(() => {
      longPressed.current = true;
      actions.menu(task);
    }, 480);
  };
  const endPress = () => clearTimeout(pressed.current);

  return (
    <li className="flex min-h-[50px] items-center pl-[7px]" onPointerDown={startPress} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress} onContextMenu={(event) => actions && event.preventDefault()}>
      <button type="button" onClick={() => onToggle(task)} aria-label={done ? `Mark not done: ${task.title}` : `Mark done: ${task.title}`} className="grid size-11 shrink-0 place-items-center">
        <span
          className={`grid size-[22px] place-items-center rounded-full ${done ? "check-pop bg-primary" : "border-[1.8px]"}`}
          style={done ? undefined : { borderColor: ring ?? "color-mix(in srgb, var(--secondary) 45%, transparent)" }}
        >
          {done && (
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
              <path className="check-draw" d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2 border-b border-hairline pr-[18px]">
        <button type="button" onClick={() => (longPressed.current ? (longPressed.current = false) : onOpen(task))} className="flex min-h-[50px] min-w-0 flex-1 items-center gap-2.5 py-2 text-left">
          {time && <span className={`${label ? "min-w-[46px] whitespace-nowrap" : "w-[46px]"} shrink-0 text-[15px] font-semibold tabular-nums ${done ? "text-secondary" : overdue ? "text-loss" : "text-ink"} ${(task.anytime || label) && !overdue ? "text-[13px] font-medium text-secondary" : ""}`}>{time}</span>}
          <span className={`min-w-0 flex-1 truncate text-[15px] ${done ? "text-secondary line-through" : "text-ink"}`}>{task.title}</span>
          {task.status === "in_progress" && <span className="shrink-0 rounded-full bg-primary-soft px-2 py-px text-[11.5px] font-semibold text-primary-ink">Started</span>}
          {parts.length > 0 && <span className="shrink-0 text-[12px] text-secondary tabular-nums">{parts.filter((part) => part.done).length}/{parts.length}</span>}
          {points !== undefined && points !== 0 && <span className={`shrink-0 text-[13px] tabular-nums ${done ? "font-semibold text-gain" : "text-secondary"}`}>{signed(points)}</span>}
        </button>
        {after}
      </div>
    </li>
  );
}

type ListView = "today" | "tomorrow" | "all";

/**
 * His tasks, not only today's (17 Dec, 21:21: "I'm seeing the three big tasks, but what about the others? Where do I
 * see them?"): Today; Tomorrow, the Big 3 first and the rest by time; and All, everything open by when it is due,
 * the ones with no date last. Each row ticks and opens as on Today.
 */
function TaskLists(props: {
  state: ScreenProps["state"];
  now: Date;
  list: Task[];
  left: number;
  worth: (task: Task) => { points: number };
  earned: Map<number, number>;
  onOpen: (task: Task) => void;
  onToggle: (task: Task) => void;
  onAdd: ScreenProps["onAdd"];
  onQuickAdd: (text: string) => Promise<void>;
  onPlan?: () => void;
}) {
  const { state, now, list, left, worth, earned, onOpen, onToggle, onAdd, onQuickAdd, onPlan } = props;
  const [view, setView] = useState<ListView>("today");
  const today = localDate(now);
  const tomorrow = shiftDay(today, 1);
  const game = state.game ?? null;
  const dayOf = (task: Task) => (task.due_at ? localDate(new Date(task.due_at)) : null);
  const shown = (task: Task) => task.kind !== "prayer" && task.status !== "dropped" && task.status !== "skipped";
  const big3 = (task: Task) => task.big3_on === tomorrow;
  const nextDay = state.tasks.filter((task) => shown(task) && dayOf(task) === tomorrow).sort((a, b) => Number(big3(b)) - Number(big3(a)) || byClock(a, b));
  const open = state.tasks.filter((task) => isOpen(task) && task.kind !== "prayer");
  // Tonight's planning counts as one of today's (21:02: "nothing yet" stood over the open "Plan tomorrow").
  const planning = Boolean(game && !game.tomorrowPlanned && formatTime(now) >= (game.planAt ?? "21:00"));
  const todayLeft = left + (planning ? 1 : 0);
  const counts: Record<ListView, number> = { today: todayLeft, tomorrow: nextDay.filter(isOpen).length, all: open.length };
  const status = view === "today" ? (list.length === 0 && !planning ? "nothing planned" : todayLeft === 0 ? "all done" : `${todayLeft} left`) : view === "tomorrow" ? `${nextDay.filter(big3).length} of 3 Big 3` : `${open.length} open`;

  const groups: { title: string; tasks: Task[]; label?: (task: Task) => string | undefined; overdue?: boolean }[] =
    view === "all"
      ? [
          { title: "Overdue", tasks: open.filter((task) => dayOf(task) !== null && dayOf(task)! < today).sort(byDue), overdue: true },
          { title: "Today", tasks: open.filter((task) => dayOf(task) === today).sort(byClock) },
          { title: "Tomorrow", tasks: open.filter((task) => dayOf(task) === tomorrow).sort(byClock) },
          { title: "Later", tasks: open.filter((task) => dayOf(task) !== null && dayOf(task)! > tomorrow).sort(byDue), label: (task: Task) => fmt(new Date(task.due_at!), { weekday: "short", day: "numeric" }) },
          { title: "No date", tasks: open.filter((task) => dayOf(task) === null).sort((a, b) => a.created_at.localeCompare(b.created_at)) },
        ].filter((group) => group.tasks.length > 0)
      : [];
  const big3Chip = <span className="shrink-0 rounded-full bg-primary-soft px-2 py-px text-[11.5px] font-semibold text-primary-ink">Big 3</span>;

  return (
    <section className={`${CARD} py-1.5`} aria-label="Tasks">
      <div className="flex items-center justify-between gap-3 px-[18px] pt-3 pb-2">
        <div className="grid flex-1 grid-cols-3 rounded-[10px] bg-[color-mix(in_srgb,var(--secondary)_14%,transparent)] p-0.5" role="tablist" aria-label="Which tasks">
          {(["today", "tomorrow", "all"] as const).map((option) => (
            <button key={option} type="button" role="tab" aria-selected={view === option} onClick={() => (haptic("select"), setView(option))} className={`flex h-8 items-center justify-center gap-1.5 rounded-[8px] text-[13.5px] font-semibold ${view === option ? "bg-background shadow-sm" : "text-secondary"}`}>
              {option === "today" ? "Today" : option === "tomorrow" ? "Tomorrow" : "All"}
              {counts[option] > 0 && <span className={`text-[12px] tabular-nums ${view === option ? "text-secondary" : "opacity-70"}`}>{counts[option]}</span>}
            </button>
          ))}
        </div>
      </div>
      <p className="px-[18px] pb-1 text-[13px] text-secondary">{view === "today" ? fmt(now, { weekday: "long", day: "numeric", month: "long" }) : view === "tomorrow" ? fmt(new Date(`${tomorrow}T12:00:00+05:00`), { weekday: "long", day: "numeric", month: "long" }) : "Everything open, by when it is due"} · {status}</p>

      {view === "today" && (
        <>
          <ul>
            {game && <PlanRow game={game} now={now} onPlan={onPlan} />}
            {list.map((task) => (
              <DayRow key={task.id} task={task} now={now} points={isOpen(task) ? worth(task).points : earned.get(task.id)} onOpen={onOpen} onToggle={onToggle} />
            ))}
          </ul>
          <QuickAdd onSheet={() => onAdd({ day: today })} onSend={onQuickAdd} />
        </>
      )}

      {view === "tomorrow" && (
        <>
          <ul>
            {game && !game.tomorrowPlanned && <PlanRow game={game} now={now} onPlan={onPlan} always />}
            {nextDay.map((task) => (
              <DayRow key={task.id} task={task} now={now} points={isOpen(task) ? worth(task).points : undefined} after={big3(task) ? big3Chip : undefined} onOpen={onOpen} onToggle={onToggle} />
            ))}
            {nextDay.length === 0 && <li className="px-[18px] py-3 text-[15px] text-secondary">Nothing on tomorrow yet.</li>}
          </ul>
          <AddRow label="Add for tomorrow" onAdd={() => onAdd({ day: tomorrow })} />
        </>
      )}

      {view === "all" && (
        <>
          {groups.map((group) => (
            <div key={group.title}>
              <p className={`flex items-baseline justify-between px-[18px] pt-3 pb-0.5 text-[13px] font-semibold ${group.overdue ? "text-loss" : "text-secondary"}`}>
                <span>{group.title}</span>
                <span className="font-normal tabular-nums">{group.tasks.length}</span>
              </p>
              <ul>
                {group.tasks.map((task) => (
                  <DayRow key={task.id} task={task} now={now} overdue={group.overdue} label={group.label?.(task)} points={worth(task).points} after={big3(task) && dayOf(task) === tomorrow ? big3Chip : undefined} onOpen={onOpen} onToggle={onToggle} />
                ))}
              </ul>
            </div>
          ))}
          {groups.length === 0 && <p className="px-[18px] py-3 text-[15px] text-secondary">Nothing open. A clear list, sir.</p>}
          <AddRow label="New task" onAdd={() => onAdd()} />
        </>
      )}
    </section>
  );
}

const byDue = (a: Task, b: Task) => (a.due_at ?? "~").localeCompare(b.due_at ?? "~") || a.id - b.id;

/** A list's last row: the form for a new task. */
export function AddRow({ label, onAdd }: { label: string; onAdd: () => void }) {
  return (
    <button type="button" onClick={() => (haptic("select"), onAdd())} className="flex h-12 w-full items-center gap-1 pr-3 pl-[7px] text-left text-[15px] font-medium text-primary">
      <span className="grid size-11 shrink-0 place-items-center">
        <svg viewBox="0 0 22 22" className="size-[22px]" aria-hidden>
          <path d="M11 5v12M5 11h12" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
        </svg>
      </span>
      {label}
    </button>
  );
}

/**
 * The nightly "Plan tomorrow" (17 Dec: "daily planning is a task which repeats every single day ... high priority,
 * and I do it in the evening"): from its time until tomorrow's Big 3 are chosen, like a task with the urgent ring.
 * Worth the planning points with the streak's bonus (planning night after night builds Discipline); missing it by
 * 23:00 costs Discipline. A tap plans tomorrow with Tony.
 */
function PlanRow({ game, now, onPlan, always }: { game: NonNullable<ScreenProps["state"]["game"]>; now: Date; onPlan?: () => void; always?: boolean }) {
  const at = game.planAt ?? "21:00";
  const done = game.tomorrowPlanned === true;
  if (!done && !always && formatTime(now) < at) return null;
  const streak = game.planStreak ?? 0;
  const points = Math.round(POINTS.plan * streakFactor(done ? streak : streak + 1));
  return (
    <li className="flex min-h-[58px] items-center pl-[7px]">
      <button type="button" onClick={() => (haptic("select"), onPlan?.())} aria-label={done ? "Tomorrow is planned" : "Plan tomorrow"} className="grid size-11 shrink-0 place-items-center">
        <span className={`grid size-[22px] place-items-center rounded-full ${done ? "bg-primary" : "border-[1.8px]"}`} style={done ? undefined : { borderColor: "var(--p1)" }}>
          {done && (
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
              <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      </button>
      <button type="button" onClick={() => (haptic("select"), onPlan?.())} className="flex min-h-[58px] min-w-0 flex-1 items-center gap-2.5 border-b border-hairline py-2 pr-[18px] text-left">
        <span className={`w-[46px] shrink-0 text-[15px] font-semibold tabular-nums ${done ? "text-secondary" : "text-ink"}`}>{at}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`truncate text-[15px] ${done ? "text-secondary line-through" : "text-ink"}`}>Plan tomorrow</span>
          <span className="truncate text-[12.5px] text-secondary">
            {done ? "Tomorrow's Big 3 chosen" : "Choose tomorrow's Big 3 with Tony"}
            {streak > 0 ? ` · ${streak} ${streak === 1 ? "night" : "nights"} in a row` : ""}
          </span>
        </span>
        <span className={`shrink-0 text-[13px] tabular-nums ${done ? "font-semibold text-gain" : "font-semibold text-primary"}`}>{signed(points)}</span>
      </button>
    </li>
  );
}

/** The list's last row: "New task" opens the form; words typed here go to Tony, who makes the task. */
function QuickAdd({ onSheet, onSend }: { onSheet: () => void; onSend: (text: string) => Promise<void> }) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setDraft("");
    await onSend(text);
    setSending(false);
  };
  return (
    <form
      className="flex items-center gap-1 pr-3 pl-[7px]"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <button type="button" onClick={onSheet} aria-label="New task" className="grid size-11 shrink-0 place-items-center text-primary">
        <svg viewBox="0 0 22 22" className="size-[22px]" aria-hidden>
          <path d="M11 5v12M5 11h12" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
        </svg>
      </button>
      <input value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="New task, or tell Tony" placeholder="New task, or tell Tony" enterKeyHint="send" className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:font-medium placeholder:text-primary" />
      {draft.trim() && (
        <button type="submit" disabled={sending} className="h-8 shrink-0 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-white disabled:opacity-50">
          Add
        </button>
      )}
    </form>
  );
}

/** A card that starts folded: its title and count, its buttons, and the rows when opened. */
function Folded({ title, count, hint, tone, actions, children }: { title: string; count: number; hint: string; tone?: "loss"; actions?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={`${CARD} py-1.5`} aria-label={title}>
      <div className="flex items-center gap-2 px-[18px] py-2">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left">
          <svg viewBox="0 0 24 24" className={`size-4 shrink-0 text-secondary transition-transform ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m9 6 6 6-6 6" />
          </svg>
          <span className={`text-[17px] font-semibold ${tone === "loss" ? "text-loss" : ""}`}>{title}</span>
          <span className="text-[15px] text-secondary">{count}</span>
        </button>
        {actions}
      </div>
      {open && (
        <div className="fade-in">
          <p className="px-[18px] pb-1 text-[13px] text-secondary">{hint}</p>
          <ul>{children}</ul>
        </div>
      )}
    </section>
  );
}

const FOCUS_MINUTES = 25;
const BREAK_MINUTES = 5;
type Timer = { taskId: number; mode: "focus" | "break"; endsAt: number | null; left: number };
const TIMER_KEY = "tony-timer";
const readTimer = (): Timer | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(TIMER_KEY) ?? "null") as Timer | null;
    return saved && typeof saved.taskId === "number" ? saved : null;
  } catch {
    return null;
  }
};
/** The clock, read in taps only (a render reads the `clock` state the timer keeps). */
const nowMs = () => Date.now();
const writeTimer = (timer: Timer | null) => {
  try {
    if (timer) localStorage.setItem(TIMER_KEY, JSON.stringify(timer));
    else localStorage.removeItem(TIMER_KEY);
  } catch {
    // Storage can be off (a private window): the timer then lives only while the screen is open.
  }
};

/**
 * The focus of the day (the mockup's card): his main priority, else the first of today's Big 3, else the most urgent
 * task; Change picks another. Start marks it started and runs 25 minutes of focus, then offers a 5 minute break.
 */
function FocusCard({ tasks, today, worth, areaName, onToggle, onStart }: { tasks: Task[]; today: string; worth: (task: Task) => { points: number; category: keyof typeof CATEGORY_NAMES }; areaName: (task: Task) => string | undefined; onToggle: (task: Task) => void; onStart: (task: Task) => void }) {
  const open = tasks.filter(isOpen);
  const rank = (task: Task) => (task.main_priority ? 0 : task.big3_on === today ? 1 : 2);
  const ordered = [...open].sort((a, b) => rank(a) - rank(b) || a.priority - b.priority || byClock(a, b));
  const [picked, setPicked] = useState<number | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [timer, setTimer] = useState<Timer | null>(null);
  const [clock, setClock] = useState(0);

  // What he chose stays chosen for the day; a running timer survives a change of screen.
  useEffect(() => {
    const restore = setTimeout(() => {
      const saved = Number(localStorage.getItem(`tony-focus-${today}`));
      if (Number.isFinite(saved) && saved > 0) setPicked(saved);
      setTimer(readTimer());
    }, 0);
    return () => clearTimeout(restore);
  }, [today]);
  const running = Boolean(timer?.endsAt);
  useEffect(() => {
    if (!running) return;
    const read = () => setClock(Date.now());
    const first = setTimeout(read, 0);
    const beat = setInterval(read, 500);
    return () => (clearTimeout(first), clearInterval(beat));
  }, [running]);

  const fromTimer = timer ? open.find((task) => task.id === timer.taskId) : undefined;
  const focus = fromTimer ?? ordered.find((task) => task.id === picked) ?? ordered[0];
  const change = (next: Timer | null) => (setTimer(next), writeTimer(next));
  // While it runs, `left` is what was left when it (re)started: the clock only ever counts down from there.
  const remaining = timer ? Math.max(0, timer.endsAt ? Math.min(timer.left, Math.round((timer.endsAt - clock) / 1000)) : timer.left) : 0;

  // The time is up: focus turns into a break (not started), a break back into focus.
  useEffect(() => {
    if (!timer?.endsAt || remaining > 0) return;
    haptic("success");
    const next: Timer = timer.mode === "focus" ? { taskId: timer.taskId, mode: "break", endsAt: null, left: BREAK_MINUTES * 60 } : { taskId: timer.taskId, mode: "focus", endsAt: null, left: FOCUS_MINUTES * 60 };
    const settle = setTimeout(() => (setTimer(next), writeTimer(next)), 0);
    return () => clearTimeout(settle);
  }, [timer, remaining]);

  if (!focus) {
    return (
      <section className={`${CARD} p-[18px]`} aria-label="Focus of the day">
        <p className="text-[13px] font-semibold tracking-[0.2px] text-primary">FOCUS OF THE DAY</p>
        <p className="mt-2 text-[15px] text-secondary">Nothing open for today. Choose tomorrow&apos;s Big 3 and start strong.</p>
      </section>
    );
  }

  const value = worth(focus);
  const area = areaName(focus);
  const mine = timer && timer.taskId === focus.id ? timer : null;
  const shown = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
  const total = (mine?.mode === "break" ? BREAK_MINUTES : FOCUS_MINUTES) * 60;
  const start = () => {
    haptic("tap");
    if (focus.status !== "in_progress") onStart(focus);
    setClock(nowMs());
    change({ taskId: focus.id, mode: "focus", endsAt: nowMs() + FOCUS_MINUTES * 60_000, left: FOCUS_MINUTES * 60 });
  };

  return (
    <section className={`${CARD} flex flex-col gap-3 p-[18px]`} aria-label="Focus of the day">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-semibold tracking-[0.2px] text-primary">{mine ? (mine.mode === "focus" ? "FOCUSING" : "BREAK") : "FOCUS OF THE DAY"}</p>
        {!mine && ordered.length > 1 && (
          <button type="button" onClick={() => setChoosing(!choosing)} aria-expanded={choosing} className="min-h-11 text-[14px] text-secondary">
            Change
          </button>
        )}
        {mine && (
          <button type="button" onClick={() => change(null)} className="min-h-11 text-[14px] text-secondary">
            Stop
          </button>
        )}
      </div>
      {choosing && (
        <ul className="fade-in -mx-1.5 -mt-1 rounded-[14px] bg-page p-1.5">
          {ordered.map((task) => (
            <li key={task.id}>
              <button type="button" onClick={() => (setPicked(task.id), localStorage.setItem(`tony-focus-${today}`, String(task.id)), setChoosing(false))} className={`flex min-h-11 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[15px] ${task.id === focus.id ? "bg-background font-semibold" : ""}`}>
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="shrink-0 text-[13px] text-secondary">{task.main_priority ? "main" : task.big3_on === today ? "Big 3" : task.anytime || !task.due_at ? "" : formatTime(new Date(task.due_at))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => (change(null), onToggle(focus))} aria-label={`Mark done: ${focus.title}`} className="-m-2.5 grid size-11 shrink-0 place-items-center">
          <span className="size-[22px] rounded-full border-2 border-primary" />
        </button>
        <p className="text-[19px] leading-6 font-semibold tracking-[-0.2px]">{focus.title}</p>
      </div>
      {mine ? (
        <div className="flex items-center gap-4 pl-[34px]">
          <div className="min-w-0 flex-1">
            <p className="text-[34px] leading-none font-bold tracking-[-0.5px] tabular-nums">{shown}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-track">
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(1 - remaining / total) * 100}%`, background: mine.mode === "focus" ? "var(--primary)" : "var(--done)" }} />
            </div>
          </div>
          {mine.endsAt ? (
            <button type="button" onClick={() => change({ ...mine, endsAt: null, left: remaining })} className="h-11 shrink-0 rounded-full bg-primary-soft px-5 text-[15px] font-semibold text-primary-ink">
              Pause
            </button>
          ) : (
            <button type="button" onClick={() => (setClock(nowMs()), change({ ...mine, endsAt: nowMs() + mine.left * 1000 }))} className="h-11 shrink-0 rounded-full bg-primary px-5 text-[15px] font-semibold text-white">
              {mine.left === total ? (mine.mode === "break" ? "Start break" : "Start") : "Resume"}
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 pl-[34px]">
          <p className="min-w-0 text-[14px] text-secondary" title={area}>
            {[CATEGORY_NAMES[value.category], focus.duration_minutes ? formatMinutes(focus.duration_minutes) : undefined].filter(Boolean).join(" · ")}
            {" · "}
            <span className="font-semibold whitespace-nowrap text-primary-ink">+{value.points + (focus.main_priority ? POINTS.main : 0)} XP</span>
          </p>
          <button type="button" onClick={start} className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary px-5 text-[15px] font-semibold text-white">
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
              <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
            </svg>
            Start
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * His inbox rule (17 Dec): items left there undone more than three days cost Discipline every night. Shown once any
 * do, with what tonight will cost and the way out (do it, give it a day, or delete it).
 */
function InboxWarning({ tasks, startedAt, now, onInbox }: { tasks: Task[]; startedAt: string; now: Date; onInbox: () => void }) {
  const stale = staleInbox(tasks, startedAt, now);
  if (stale.length === 0) return null;
  return (
    <section className={`${CARD} flex items-center gap-3 p-[18px]`} aria-label="Inbox">
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] font-semibold">
          Inbox <span className="font-normal text-secondary">· {stale.length} waiting over {POINTS.inboxDays} days</span>
        </h2>
        <p className="text-[13px] text-secondary">
          <span className="font-semibold text-loss">{signed(inboxPoints(stale.length))} XP</span> Discipline at 23:00. Do them, give them a day, or delete them.
        </p>
      </div>
      <button type="button" onClick={onInbox} className="h-9 shrink-0 rounded-full bg-primary-soft px-3.5 text-[13px] font-semibold text-primary-ink">
        Open
      </button>
    </section>
  );
}

/** Today's five prayers: tap one to mark it prayed (+10 Faith when marked before the next one starts). */
function Prayers({ state, now, onToggle }: Pick<ScreenProps, "state" | "now" | "onToggle">) {
  const today = localDate(now);
  const prayers = state.tasks
    .filter((task) => task.kind === "prayer" && task.due_at && localDate(new Date(task.due_at)) === today && task.status !== "skipped" && task.status !== "dropped")
    .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  if (prayers.length === 0) return null;
  // A prayer can be marked until the next one starts: the one whose time it is now, and the ones whose time has gone.
  const started = prayers.filter((task) => new Date(task.due_at!).getTime() <= now.getTime()).length - 1;
  const marked = prayers.filter((task) => !isOpen(task)).length;
  return (
    <section className={`${CARD} px-[18px] pt-3.5 pb-4`} aria-label="Prayers today">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[17px] font-semibold">Prayers</h2>
        <span className="text-[13px] text-secondary">{marked} of {prayers.length}</span>
      </div>
      <div className="mt-2.5 grid grid-cols-5 gap-1.5">
        {prayers.map((task, index) => {
          const done = !isOpen(task);
          const current = !done && index === started;
          const missed = !done && index < started;
          return (
            <button
              key={task.id}
              type="button"
              onClick={() => onToggle(task)}
              aria-label={done ? `${task.title}, prayed. Tap to undo` : current ? `${task.title}: its time now. Mark it prayed` : missed ? `${task.title}: its time has passed. Mark it prayed` : `Mark ${task.title} as prayed`}
              className={`flex flex-col items-center gap-1 rounded-[14px] py-2 ${done ? "bg-[color-mix(in_srgb,var(--c-faith)_14%,transparent)]" : current ? "shadow-[inset_0_0_0_1.5px_var(--c-faith)]" : "bg-page"}`}
            >
              <span className={`grid size-[22px] place-items-center rounded-full ${done ? "bg-[var(--c-faith)]" : "border-[1.8px] border-secondary/40"}`}>
                {done && (
                  <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
                    <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
              <span className="text-[12.5px] font-semibold">{task.title}</span>
              {current ? (
                <span className="text-[11.5px] font-semibold text-[var(--c-faith)]">now</span>
              ) : missed ? (
                <span className="text-[11.5px] font-medium text-loss">missed</span>
              ) : (
                <span className="text-[11.5px] text-secondary tabular-nums">{formatTime(new Date(task.due_at!))}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The Big 3, for today or tomorrow: in the evening it opens on tomorrow, which is planned once three are chosen. */
function Big3Card({ state, today, hour, onBig3, onToggle, onOpen }: { state: ScreenProps["state"]; today: string; hour: number; onBig3: Extra["onBig3"]; onToggle: (task: Task) => void; onOpen: (task: Task) => void }) {
  const tomorrow = shiftDay(today, 1);
  const [day, setDay] = useState(hour >= 18 ? tomorrow : today);
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("");
  const chosen = big3For(state.tasks.filter((task) => task.kind !== "prayer"), day);
  const areaOf = (task: Task) => state.projects.find((project) => project.id === task.project_id);
  const candidates = state.tasks
    .filter((task) => isOpen(task) && task.kind !== "prayer" && task.big3_on !== day)
    .map((task) => ({ task, onDay: Boolean(task.due_at && localDate(new Date(task.due_at)) <= day) }))
    .filter((entry) => entry.onDay || entry.task.status === "inbox")
    .filter((entry) => !filter.trim() || entry.task.title.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(b.onDay) - Number(a.onDay) || b.task.id - a.task.id)
    .slice(0, 30);
  const planned = chosen.length >= POINTS.planMin;
  const sub =
    day === today
      ? "Finish these and the day is a success."
      : planned
        ? `Tomorrow is planned. +${POINTS.plan} XP`
        : `Choose ${POINTS.planMin} by 23:00: +${POINTS.plan} XP, or ${signed(POINTS.noPlan)} if not.`;

  return (
    <section className={`${CARD} p-[18px]`} aria-label="Big 3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold whitespace-nowrap">{day === today ? "Today's Big 3" : "Tomorrow's Big 3"}</h2>
          <p className={`text-[13px] ${day !== today && planned ? "font-semibold text-gain" : "text-secondary"}`}>{sub}</p>
        </div>
        <div className="grid shrink-0 grid-cols-2 rounded-[10px] bg-page p-0.5" role="tablist" aria-label="Which day">
          {[today, tomorrow].map((option) => (
            <button key={option} type="button" role="tab" aria-selected={day === option} onClick={() => (setDay(option), setPicking(false))} className={`h-8 rounded-[8px] px-2.5 text-[13px] font-semibold ${day === option ? "bg-background shadow-sm" : "text-secondary"}`}>
              {option === today ? "Today" : "Tomorrow"}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-3 space-y-2">
        {chosen.map((task, index) => {
          const finished = big3Done(task, day, (iso) => localDate(new Date(iso)));
          const area = areaOf(task);
          return (
            <li key={task.id} className="flex items-center gap-1 rounded-[14px] bg-page py-1 pr-1 pl-1">
              <button type="button" aria-label={finished ? `Done: ${task.title}` : `Mark done: ${task.title}`} disabled={finished} onClick={() => onToggle(task)} className="grid size-11 shrink-0 place-items-center">
                <span className={`grid size-[22px] place-items-center rounded-full text-[12px] font-bold ${finished ? "bg-primary text-white" : "border-[1.8px] border-primary text-primary"}`}>
                  {finished ? (
                    <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
                      <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    index + 1
                  )}
                </span>
              </button>
              <button type="button" onClick={() => onOpen(task)} className="min-w-0 flex-1 py-1 text-left">
                <span className={`block truncate text-[15px] font-medium ${finished ? "text-secondary line-through" : "text-ink"}`}>{task.title}</span>
                <span className="block truncate text-[12.5px] text-secondary">{[area?.name, task.anytime || !task.due_at ? "no time" : formatTime(new Date(task.due_at)), task.duration_minutes ? formatMinutes(task.duration_minutes) : undefined].filter(Boolean).join(" · ")}</span>
              </button>
              <button type="button" aria-label={`Take out of the Big 3: ${task.title}`} onClick={() => onBig3("big3_clear", { id: task.id })} className="grid size-11 shrink-0 place-items-center text-[18px] text-secondary/70">
                ×
              </button>
            </li>
          );
        })}
        {Array.from({ length: Math.max(0, BIG3 - chosen.length) }, (_, index) => (
          <li key={`slot-${index}`}>
            <button type="button" onClick={() => setPicking(!picking)} className="flex h-[52px] w-full items-center gap-2.5 rounded-[14px] border border-dashed border-secondary/35 pl-4 text-left text-[15px] text-primary">
              <span className="text-[18px] leading-none">+</span> Choose a task
            </button>
          </li>
        ))}
      </ul>
      {picking && chosen.length < BIG3 && (
        <div className="fade-in mt-3 rounded-[14px] bg-page p-2">
          <input autoFocus className="h-10 w-full rounded-[10px] bg-background px-3 text-[15px] outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40" placeholder="Find a task" aria-label="Find a task" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <ul className="mt-1.5 max-h-60 overflow-y-auto">
            {candidates.map(({ task, onDay }) => (
              <li key={task.id}>
                <button type="button" onClick={() => (onBig3("big3_set", { id: task.id, day }), setFilter(""), chosen.length + 1 >= BIG3 && setPicking(false))} className="flex min-h-11 w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[15px] hover:bg-background">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: areaOf(task)?.color ?? "var(--p4)" }} />
                  <span className="min-w-0 flex-1 truncate">{task.title}</span>
                  <span className="shrink-0 text-[12px] text-secondary">{onDay ? (day === today ? "today" : "that day") : "inbox"}</span>
                </button>
              </li>
            ))}
            {candidates.length === 0 && <li className="px-2.5 py-2 text-[13px] text-secondary">Nothing matches. Add the task first, then choose it.</li>}
          </ul>
        </div>
      )}
      {day === today && hour >= 18 && <p className="mt-3 text-[13px] text-secondary">It&apos;s evening: plan tomorrow on the Tomorrow tab.</p>}
    </section>
  );
}
