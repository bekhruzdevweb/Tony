"use client";

import Image from "next/image";
import { type GoalAction } from "./dashboard";
import { WeekTab, type PlanAction } from "./week-plan";
import { GrowthScreen } from "./growth";
import { MoneyScreen, type MoneyAction } from "./money";
import { TodayScreen } from "./today";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AppState } from "@/lib/app-types";
import type { Task } from "@/lib/tasks";
import { formatTime } from "@/lib/time";
import { Menu, type Theme } from "./menu";
import { ChatScreen, FiltersScreen, HabitsScreen, InboxScreen, ProjectScreen, SearchScreen } from "./screens";
import { TaskSheet, type SheetTarget } from "./task-sheet";
import { Icon, RowActionsContext, isOpen, type RowActions } from "./ui";
import { splitToday } from "@/lib/today";
import { addMinutes, localDate } from "@/lib/time";
import { applyTelegramTheme, haptic, pushBack, tonyFetch, webApp } from "./telegram";
import { useTony } from "./use-tony";
import { youtubeId } from "@/lib/link-view";
import { VideoSheet } from "./video";

type Main = "today" | "week" | "tony" | "growth" | "money";
type Tab = Main | "inbox" | "search" | "filters" | "habits" | `project:${number}`;

const tabIcon = (paths: React.ReactNode) => (
  <svg viewBox="0 0 24 24" className="size-[26px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {paths}
  </svg>
);

/** Tony 2.0's five tabs (the mockups' bar): the day, the week, Tony himself, the game, and money. */
const TABS: { id: Main; label: string; icon: React.ReactNode }[] = [
  {
    id: "today",
    label: "Today",
    icon: tabIcon(
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="3" />
        <path d="M3.5 9.5h17M8 3v4M16 3v4" />
        <circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none" />
      </>,
    ),
  },
  {
    id: "week",
    label: "Week",
    icon: tabIcon(
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="3" />
        <path d="M3.5 9.5h17M8 3v4M16 3v4M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" />
      </>,
    ),
  },
  {
    id: "tony",
    label: "Tony",
    icon: tabIcon(
      <>
        <circle cx="12" cy="12" r="6.2" />
        <ellipse cx="12" cy="12" rx="10" ry="3.4" transform="rotate(-20 12 12)" />
      </>,
    ),
  },
  { id: "growth", label: "Growth", icon: tabIcon(<path d="M4 19.5h16M6 15l4-4 3 3 5-6M15 8h3v3" />) },
  {
    id: "money",
    label: "Money",
    icon: tabIcon(
      <>
        <rect x="3.5" y="6" width="17" height="13" rx="3" />
        <path d="M3.5 10h17" />
        <circle cx="16.5" cy="14.5" r="1.2" fill="currentColor" stroke="none" />
      </>,
    ),
  },
];
const isMain = (value: string | undefined): value is Main => TABS.some((tab) => tab.id === value);
/** Tabs on the grey ground (white cards); the rest keep their white page. */
const GROUPED = new Set<Tab>(["today", "week", "growth", "money"]);

// The sidebar can be hidden to give the work the whole screen; the choice is remembered.
const SIDEBAR_EVENT = "tony-sidebar";
const subscribeSidebar = (listen: () => void) => {
  window.addEventListener(SIDEBAR_EVENT, listen);
  return () => window.removeEventListener(SIDEBAR_EVENT, listen);
};
const readSidebarHidden = () => localStorage.getItem("tony-sidebar") === "hidden";

// The theme lives in localStorage (and on <html>, set before paint by the layout).
const THEME_EVENT = "tony-theme";
const subscribeTheme = (listen: () => void) => {
  window.addEventListener(THEME_EVENT, listen);
  return () => window.removeEventListener(THEME_EVENT, listen);
};
const readTheme = (): Theme => {
  const saved = localStorage.getItem("tony-theme");
  return saved === "dark" || saved === "system" ? saved : "light";
};

export function TonyApp({ initial, initialTab, initialPlan, initialWatch, initialOpen }: { initial: AppState; initialTab?: string; initialPlan?: string; initialWatch?: string; initialOpen?: string }) {
  const tony = useTony(initial);
  const { state, act, say, toast, signedOut } = tony;
  // "?tab=week" (the Sunday invitation's button) opens the Week tab; any of the five can be opened so.
  const [tab, setTab] = useState<Tab>(isMain(initialTab) ? initialTab : "today");
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  // Opened from Telegram's "📘 What Tony learned" or "🛠 Fix list" (19 Dec): the menu, on that page.
  const [menu, setMenu] = useState(initialOpen === "learned");
  const [menuView, setMenuView] = useState<"learned" | undefined>(initialOpen === "learned" ? "learned" : undefined);
  const sidebarHidden = useSyncExternalStore(subscribeSidebar, readSidebarHidden, () => false);
  const setSidebarHidden = (hidden: boolean) => {
    localStorage.setItem("tony-sidebar", hidden ? "hidden" : "shown");
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  };
  const theme = useSyncExternalStore<Theme>(subscribeTheme, readTheme, () => "light");
  const now = new Date(state.now);

  useEffect(() => {
    // Inside Telegram the app keeps its own bright look (his theme choice still applies); elsewhere it can be installed.
    if (webApp()) return applyTelegramTheme();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  // Telegram's Back button closes the task sheet (the menu handles its own).
  const sheetOpen = sheet !== null;
  useEffect(() => (sheetOpen ? pushBack(() => setSheet(null)) : undefined), [sheetOpen]);

  useEffect(() => {
    if (signedOut) window.location.reload();
  }, [signedOut]);

  const changeTheme = (next: Theme) => {
    if (next === "system") {
      localStorage.setItem("tony-theme", "system");
      delete document.documentElement.dataset.theme;
    } else {
      localStorage.setItem("tony-theme", next);
      document.documentElement.dataset.theme = next;
    }
    window.dispatchEvent(new Event(THEME_EVENT));
  };

  const patch = (id: number, change: Partial<Task>) => (s: AppState) => ({
    ...s,
    tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...change } : t)),
  });

  /** The round checkbox: complete with a tick and a light haptic, or reopen. */
  const toggle = useCallback(
    (task: Task) => {
      if (isOpen(task)) {
        haptic("success");
        // What it earned, as a toast: "Done, sir. +20 Work."
        void act("complete_task", { id: task.id }, patch(task.id, { status: "done", completed_at: new Date().toISOString() })).then((result) => {
          if (result.ok && result.reply) say(result.reply);
        });
      } else {
        void act("update_task", { id: task.id, status: "todo" }, patch(task.id, { status: task.due_at ? "todo" : "inbox" }));
      }
    },
    [act, say],
  );

  /** Start on a task (the focus card's Start): it is marked started, in plain code. */
  const start = (task: Task) => void act("update_task", { id: task.id, status: "in_progress" }, patch(task.id, { status: "in_progress" }));

  const tell = async (text: string) => {
    const result = await act("say", { text });
    if (result.ok && result.reply && tab !== "tony") say(result.reply);
  };

  /** Planning in the chat (phase 5): Tony's first card, from the chat, Today's row or the Week tab. Plain code. */
  const plan = async (kind: "tomorrow" | "week") => {
    setTab("tony");
    await act("chat_plan", { kind });
  };
  /** An answer on one of his cards: plain code, never the model. */
  const answerCard = async (id: number, payload: Record<string, unknown>) => {
    const result = await act("chat_card", { ...payload, id });
    if (result.ok) haptic("success");
    return result.ok;
  };

  // Opened from Telegram's "▶️ Watch in Tony" (19 Dec): the video plays in a sheet over the app.
  const [watching, setWatching] = useState<string | null>(() => (initialWatch && /^https:\/\//.test(initialWatch) && youtubeId(initialWatch) ? initialWatch : null));
  useEffect(() => {
    if (!initialWatch && !initialOpen) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("watch");
      url.searchParams.delete("open");
      window.history.replaceState(null, "", url);
    } catch {
      // The address keeps it; nothing else depends on it.
    }
  }, [initialWatch, initialOpen]);
  useEffect(() => (watching ? pushBack(() => setWatching(null)) : undefined), [watching]);

  // Opened from Telegram's "Pick tomorrow's Big 3" (17 Dec: it opened the website): the mini app, straight into
  // planning tomorrow in the chat, unless tomorrow is planned or a planning card from the last half hour waits there.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || initialPlan !== "tomorrow") return;
    opened.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("plan");
      window.history.replaceState(null, "", url);
    } catch {
      // The address stays as it was; the guard below still keeps a second start away.
    }
    const last = [...initial.messages].reverse().find((message) => message.role === "tony" && message.card);
    const waiting = last?.card && !last.card.sealed && (last.card.kind === "wrapup" || last.card.kind === "big3") && Date.now() - Date.parse(last.created_at) < 30 * 60_000;
    if (initial.game?.tomorrowPlanned || waiting) return;
    // After the first paint, so the chat is on screen when the planning starts.
    setTimeout(() => void plan("tomorrow"), 0);
    // Once, when the app opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const voice = async (audio: Blob, seconds = 0) => {
    try {
      const response = await tonyFetch("/api/app/voice", { method: "POST", headers: { "Content-Type": audio.type || "audio/webm", "X-Voice-Seconds": String(seconds) }, body: audio });
      const result = await response.json();
      if (result.state) tony.setState(result.state);
      if (!result.ok) say(result.error, "error");
    } catch {
      say("No connection. The voice note was not sent.", "error");
    }
  };

  // Row actions (hover on a wide screen, long-press on a phone): plain updates, no AI.
  const [rowMenu, setRowMenu] = useState<Task | null>(null);
  const [addingPart, setAddingPart] = useState<number | null>(null);
  useEffect(() => (rowMenu ? pushBack(() => setRowMenu(null)) : undefined), [rowMenu]);
  const redate = useCallback(
    (task: Task, choice: "today" | "tomorrow" | "next-week" | "none") => {
      if (choice === "none") return void act("update_task", { id: task.id, clear_due: true });
      const base = new Date(state.now);
      const offset = choice === "today" ? 0 : choice === "tomorrow" ? 1 : (8 - ((new Date(base.getTime() + 5 * 3_600_000).getUTCDay() + 6) % 7)) % 7 || 7;
      const day = localDate(addMinutes(base, offset * 24 * 60));
      // A task with no time stays one with no time on its new day (it became a 20:00 task with a reminder, 19 Dec).
      if (task.anytime) return void act("update_task", { id: task.id, anytime: true, day });
      const time = task.due_at ? formatTime(new Date(task.due_at)) : "09:00";
      // A time already gone today moves to the next hour instead.
      let due_at = `${day}T${time}`;
      if (choice === "today" && Date.parse(`${due_at}:00+05:00`) <= base.getTime()) {
        const next = addMinutes(base, 60 - (base.getMinutes() % 60));
        due_at = `${localDate(next)}T${formatTime(next)}`;
      }
      void act("update_task", { id: task.id, due_at });
    },
    [act, state.now],
  );
  const actions: RowActions = {
    edit: (task, focus) => setSheet({ task, focus }),
    date: redate,
    priority: (task, priority) => void act("update_task", { id: task.id, priority }, patch(task.id, { priority })),
    remove: (task) => void act("update_task", { id: task.id, status: "dropped" }, (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== task.id) })),
    menu: (task) => {
      haptic("tap");
      setRowMenu(task);
    },
    parts: (taskId) => state.subtasks.filter((part) => part.task_id === taskId).sort((a, b) => a.position - b.position || a.id - b.id),
    tickPart: (part) => {
      haptic(part.done ? "tap" : "success");
      void act("tick_subtask", { id: part.id, done: !part.done }, (s) => ({ ...s, subtasks: s.subtasks.map((p) => (p.id === part.id ? { ...p, done: !part.done } : p)) })).then((result) => {
        if (result.ok && result.reply) say(result.reply);
      });
    },
    addPart: (taskId, title) => void act("add_subtask", { task_id: taskId, title }),
    adding: addingPart,
    setAdding: setAddingPart,
  };

  // The Habits screen's check-in: plain code on the server, the outcome as a note.
  const checkHabit = async (taskId: number) => {
    haptic("success");
    const result = await act("check_habit", { id: taskId });
    if (result.ok && result.reply) say(result.reply);
  };

  const reschedule = async (to: "today" | "tomorrow") => {
    const result = await act("reschedule_overdue", { to });
    if (result.ok && result.reply) say(result.reply);
  };

  const screen = { state, now, onOpen: (task: Task) => setSheet({ task }), onToggle: toggle, onAdd: (target?: { day?: string; projectId?: number }) => setSheet(target ?? {}) };
  const open = state.tasks.filter(isOpen);
  const todayCount = (() => {
    const split = splitToday(state.tasks, now);
    return split.carried.length + split.timed.length;
  })();
  const projectId = tab.startsWith("project:") ? Number(tab.slice(8)) : undefined;

  const goal = (action: GoalAction, payload: Record<string, unknown>) => void act(action, payload);
  /** Two free times for a task the week's planning asks about (Tony's own scheduling code). */
  const times = useCallback(async (id: number) => {
    const result = await act("plan_times", { id });
    return result.ok ? (result.times ?? []) : [];
  }, [act]);

  return (
    <RowActionsContext.Provider value={actions}>
    <div className="flex h-dvh bg-background">
      {/* Wide screens (Telegram fullscreen, desktop): a sidebar with the five tabs, then the rest. */}
      <aside className={`safe-top hidden w-[260px] shrink-0 flex-col border-r border-hairline bg-sidebar ${sidebarHidden ? "" : "md:flex"}`}>
        <div className="flex h-14 items-center gap-2.5 px-4">
          <button type="button" onClick={() => setMenu(true)} aria-label="Tony: settings" className="flex items-center gap-2.5 rounded-md py-1 pr-2 hover:bg-hairline">
            <Image src="/brand/avatar.png" alt="" width={28} height={28} loading="eager" className="size-7 rounded-full" />
            <span className="text-[14px] font-semibold">Tony</span>
          </button>
          <span className="flex-1" />
          <button type="button" onClick={() => setSidebarHidden(true)} aria-label="Hide the sidebar" title="Hide the sidebar" className="grid size-8 place-items-center rounded-md text-secondary hover:bg-hairline">{Icon.sidebar}</button>
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-4 text-[14px]">
          <button type="button" onClick={() => setSheet({})} className="mb-1 flex h-9 w-full items-center gap-2.5 rounded-md px-2 font-semibold text-primary hover:bg-hairline">
            <span className="grid size-6 place-items-center rounded-full bg-primary text-white">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M12 6v12M6 12h12" /></svg>
            </span>
            Add task
          </button>
          {TABS.map((item) => (
            <SideItem key={item.id} icon={item.icon} label={item.label} count={item.id === "today" ? todayCount : undefined} active={tab === item.id} onClick={() => setTab(item.id)} />
          ))}
          <p className="mt-5 mb-1 px-2 text-[13px] font-semibold text-secondary">More</p>
          <SideItem icon={Icon.inbox} label="Inbox" count={open.filter((t) => t.status === "inbox").length} active={tab === "inbox"} onClick={() => setTab("inbox")} />
          <SideItem icon={Icon.search} label="Search" active={tab === "search"} onClick={() => setTab("search")} />
          <SideItem icon={Icon.habit} label="Habits" count={(state.habits ?? []).filter((h) => h.dueToday && !h.doneToday).length} active={tab === "habits"} onClick={() => setTab("habits")} />
          <SideItem icon={Icon.filter} label="Filters & Labels" active={tab === "filters"} onClick={() => setTab("filters")} />
          <p className="mt-5 mb-1 px-2 text-[13px] font-semibold text-secondary">Life areas</p>
          {state.projects.map((project) => (
            <SideItem
              key={project.id}
              icon={<span style={{ color: project.color }}>{Icon.hash}</span>}
              label={project.name}
              count={open.filter((t) => t.project_id === project.id).length}
              active={tab === `project:${project.id}`}
              onClick={() => setTab(`project:${project.id}`)}
            />
          ))}
        </nav>
        <div className="safe-bottom border-t border-hairline px-2 py-2 text-[14px]">
          <SideItem icon={Icon.plan} label="Tony's plans" onClick={() => setMenu(true)} />
          <SideItem icon={Icon.settings} label="Settings" onClick={() => setMenu(true)} />
        </div>
      </aside>

      <div className={`safe-top relative flex min-w-0 flex-1 flex-col ${GROUPED.has(tab) ? "bg-page" : "bg-background"} ${sidebarHidden ? "md:pl-12" : ""}`}>
      {sidebarHidden && (
        <button type="button" onClick={() => setSidebarHidden(false)} aria-label="Show the sidebar" title="Show the sidebar" className="absolute top-3 left-3 z-20 hidden size-8 place-items-center rounded-md text-secondary hover:bg-surface md:grid">{Icon.sidebar}</button>
      )}
      {/* Phones: the avatar opens projects and settings (on Today it sits in the greeting). */}
      {tab !== "today" && (
        <div className="flex h-12 shrink-0 items-center px-3 md:hidden">
          <button type="button" aria-label="Projects and settings" onClick={() => setMenu(true)} className="grid size-11 place-items-center">
            <span className="grid size-9 place-items-center rounded-full bg-primary-soft text-[15px] font-semibold text-primary-ink">B</span>
          </button>
          <span className="flex-1" />
          <button type="button" aria-label="Search" onClick={() => setTab("search")} className="grid size-11 place-items-center text-secondary">
            {Icon.search}
          </button>
        </div>
      )}

      <div key={tab} className="view-in flex min-h-0 flex-1 flex-col">
      {tab === "today" && (
        <TodayScreen
          {...screen}
          onPlanTomorrow={() => void plan("tomorrow")}
          onQuickAdd={tell}
          onReschedule={reschedule}
          onBig3={(action, payload) => void act(action, payload)}
          onSkip={(task) => void act("update_task", { id: task.id, status: "skipped" }, (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== task.id) }))}
          onStart={start}
          onMenu={() => setMenu(true)}
          onInbox={() => setTab("inbox")}
        />
      )}
      {tab === "week" && (
        <WeekTab
          {...screen}
          onGoal={goal}
          onPlan={(action: PlanAction, payload) => void act(action, payload).then((result) => result.ok && result.reply && say(result.reply))}
          onTimes={times}
          onTony={() => void plan("week")}
        />
      )}
      {tab === "tony" && <ChatScreen state={state} onSend={tell} onVoice={voice} onPlan={plan} onCard={answerCard} />}
      {tab === "growth" && <GrowthScreen state={state} now={now} onGoal={goal} />}
      {tab === "money" && <MoneyScreen state={state} now={now} onMoney={(action: MoneyAction, payload) => act(action, payload)} />}
      {tab === "inbox" && <InboxScreen {...screen} />}
      {tab === "search" && <SearchScreen {...screen} />}
      {tab === "filters" && <FiltersScreen {...screen} onProject={(id) => setTab(`project:${id}`)} />}
      {tab === "habits" && <HabitsScreen state={state} onCheck={checkHabit} />}
      {projectId !== undefined && <ProjectScreen {...screen} projectId={projectId} />}
      </div>

      <nav aria-label="Tabs" className="safe-bottom shrink-0 border-t border-hairline bg-background/95 backdrop-blur-md md:hidden">
        <div className="grid h-[54px] grid-cols-5 px-1">
          {TABS.map((item) => (
            <TabButton key={item.id} item={item} active={tab === item.id} onSelect={setTab} />
          ))}
        </div>
      </nav>

      </div>

      {rowMenu && (
        <RowMenu
          task={rowMenu}
          onClose={() => setRowMenu(null)}
          onEdit={() => (setRowMenu(null), setSheet({ task: rowMenu }))}
          onComment={() => (setRowMenu(null), setSheet({ task: rowMenu, focus: "notes" }))}
          onAddPart={() => (setRowMenu(null), setAddingPart(rowMenu.id))}
          onDate={(choice) => (setRowMenu(null), redate(rowMenu, choice))}
          onPriority={(p) => (setRowMenu(null), actions.priority(rowMenu, p))}
          onDelete={() => (setRowMenu(null), actions.remove(rowMenu))}
        />
      )}

      {menu && (
        <Menu
          tony={tony}
          now={now}
          theme={theme}
          onTheme={changeTheme}
          onClose={() => (setMenu(false), setMenuView(undefined))}
          onOpen={(task) => setSheet({ task })}
          onToggle={toggle}
          onGo={(next) => (setMenu(false), setMenuView(undefined), setTab(next))}
          initialView={menuView}
        />
      )}

      {sheet && (
        <TaskSheet
          key={sheet.task?.id ?? `new-${sheet.day ?? ""}-${sheet.projectId ?? ""}`}
          target={sheet}
          projects={state.projects}
          media={sheet.task ? state.media.filter((item) => item.task_id === sheet.task!.id) : []}
          onClose={() => setSheet(null)}
          onSave={async (action, payload) => {
            const ok = (await act(action, payload)).ok;
            if (ok) haptic("success");
            return ok;
          }}
          onDelete={(task) => {
            setSheet(null);
            void act("update_task", { id: task.id, status: "dropped" }, (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== task.id) }));
          }}
          onToggle={toggle}
          onStart={start}
          onMove={redate}
        />
      )}

      {watching && <VideoSheet url={watching} onClose={() => setWatching(null)} />}

      {toast && (
        <div role="status" className="toast-in pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-4 pt-[calc(env(safe-area-inset-top)+12px)]">
          <p className={`max-w-sm rounded-2xl px-4 py-3 text-sub shadow-xl ${toast.tone === "error" ? "bg-overdue text-white" : "bg-ink text-background"}`}>{toast.text}</p>
        </div>
      )}
    </div>
    </RowActionsContext.Provider>
  );
}

function SideItem({ icon, label, count, active, onClick }: { icon: React.ReactNode; label: string; count?: number; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-left transition-colors ${active ? "bg-primary/12 font-medium text-primary" : "hover:bg-hairline"}`}
    >
      <span className={`grid size-6 place-items-center [&_svg]:size-[18px] ${active ? "" : "text-secondary"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && <span className="text-[12px] text-secondary">{count}</span>}
    </button>
  );
}

/** Long-press on a phone (and "More" on a wide screen): what can be done to one task. */
function RowMenu(props: {
  task: Task;
  onClose: () => void;
  onEdit: () => void;
  onComment: () => void;
  onAddPart: () => void;
  onDate: (choice: "today" | "tomorrow" | "next-week" | "none") => void;
  onPriority: (priority: number) => void;
  onDelete: () => void;
}) {
  const { task, onClose, onEdit, onComment, onAddPart, onDate, onPriority, onDelete } = props;
  const item = "flex h-11 w-full items-center gap-3 px-4 text-left text-[15px] hover:bg-surface";
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label={task.title} onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom w-full max-w-md overflow-hidden rounded-t-sheet bg-background pb-2 shadow-2xl md:rounded-xl">
        <p className="truncate border-b border-hairline px-4 py-3 text-[14px] font-semibold">{task.title}</p>
        <button type="button" className={item} onClick={onEdit}>
          <span className="text-secondary">{Icon.pencil}</span>Edit
        </button>
        <button type="button" className={item} onClick={onComment}>
          <span className="text-secondary">{Icon.comment}</span>Comment
        </button>
        <button type="button" className={item} onClick={onAddPart}>
          <span className="w-[18px] text-center text-secondary">+</span>Add subtask
        </button>
        <div className="border-t border-hairline px-4 pt-3 pb-1 text-[12px] font-semibold text-secondary">Date</div>
        <div className="grid grid-cols-4 gap-1 px-3 pb-2">
          {([["Today", "today", "var(--today)"], ["Tomorrow", "tomorrow", "var(--tomorrow)"], ["Next week", "next-week", "var(--week)"], ["No date", "none", "var(--secondary)"]] as const).map(([label, choice, color]) => (
            <button key={choice} type="button" onClick={() => onDate(choice)} className="flex flex-col items-center gap-1 rounded-lg py-2 text-[12px] hover:bg-surface">
              <span style={{ color }} className="[&_svg]:size-5">{Icon.calendar}</span>
              {label}
            </button>
          ))}
        </div>
        <div className="border-t border-hairline px-4 pt-3 pb-1 text-[12px] font-semibold text-secondary">Priority</div>
        <div className="grid grid-cols-3 gap-1 px-3 pb-2">
          {[1, 2, 4].map((p) => (
            <button key={p} type="button" onClick={() => onPriority(p)} aria-pressed={task.priority === p} className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-[13px] ${task.priority === p ? "bg-surface font-semibold" : "hover:bg-surface"}`}>
              <span className="size-3 rounded-full" style={{ background: `var(--p${p})` }} />{p === 1 ? "Urgent" : p === 2 ? "Important" : "Normal"}
            </button>
          ))}
        </div>
        <button type="button" className={`${item} border-t border-hairline text-overdue`} onClick={onDelete}>
          Delete task
        </button>
      </div>
    </div>
  );
}

function TabButton({ item, active, onSelect }: { item: (typeof TABS)[number]; active: boolean; onSelect: (tab: Tab) => void }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => {
        haptic("select");
        onSelect(item.id);
      }}
      className={`flex flex-col items-center justify-center gap-[3px] text-[10.5px] transition-colors ${active ? "font-semibold text-primary" : "font-medium text-secondary"}`}
    >
      {item.icon}
      {item.label}
    </button>
  );
}
