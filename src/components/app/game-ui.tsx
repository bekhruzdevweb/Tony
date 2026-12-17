"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { AppGame } from "@/lib/app-types";
import { CATEGORY_NAMES, RINGS, categoryOf, daysBetween, isCategory, signed, taskPoints, xpAt, type Category } from "@/lib/game-rules";
import type { Task } from "@/lib/tasks";
import { localDate } from "@/lib/time";
import { CoreOrb } from "./core-orb";
import { pushBack } from "./telegram";

/** Each category's colour (globals.css), for dots and bars; text stays ink or secondary. */
export const CATEGORY_COLOR: Record<Category, string> = {
  discipline: "var(--c-discipline)",
  health: "var(--c-body)",
  mind: "var(--c-mind)",
  work: "var(--c-work)",
  finance: "var(--c-finance)",
  faith: "var(--c-faith)",
};
export const colorOf = (category: string) => (isCategory(category) ? CATEGORY_COLOR[category] : "var(--secondary)");
export const nameOf = (category: string) => (isCategory(category) ? CATEGORY_NAMES[category] : category);

/** The card every new screen is built from: white on the grey ground, as on iOS. */
export const CARD = "rounded-[22px] bg-background";

/** What a task is worth before it is done, as the game would count it today (its streak bonus aside). */
export function xpPreview(task: Task, area: string | undefined, today: string): { points: number; category: Category } {
  const dueDay = task.due_at ? localDate(new Date(task.due_at)) : today;
  const lateDays = Math.max(0, daysBetween(dueDay, today));
  return { points: taskPoints({ minutes: task.duration_minutes, anytime: task.anytime, priority: task.priority, lateDays }), category: categoryOf(task, area) };
}

/** A thin rounded bar: a share of a whole, in one colour. */
export function Bar({ share, color = "var(--primary)", height = 6, label }: { share: number; color?: string; height?: number; label?: string }) {
  const width = `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
  return (
    <div className="overflow-hidden rounded-full bg-track" style={{ height }} role={label ? "img" : undefined} aria-label={label}>
      <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width, background: color }} />
    </div>
  );
}

/** The small ring: how much of today is done. */
export function Ring({ share, size = 22 }: { share: number; size?: number }) {
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={3} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--primary)" strokeWidth={3} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, share)))} className="transition-[stroke-dashoffset] duration-700" />
    </svg>
  );
}

/** The core's picture at his stage (public/core): dotted rings to earn below 10, then one filled at 10, 30 and 60. */
const coreSrc = (stage: number) => `/core/stage-${stage}.png`;

/** "61 / 126 XP to level 10", or what a bad day took from under the level's floor. */
export function LevelProgress({ game }: { game: AppGame }) {
  if (game.below > 0) {
    return (
      <p className="text-[13px] text-secondary">
        <span className="font-semibold text-loss">{game.below} XP</span> to win back
      </p>
    );
  }
  if (game.level >= 100) return <p className="text-[13px] text-secondary">The top level</p>;
  return (
    <p className="text-[13px] text-secondary">
      <span className="font-semibold text-ink tabular-nums">{game.into}</span> / {game.of} XP to level {game.level + 1}
    </p>
  );
}

/**
 * The level card (the mockup's top card): the season, the level with its bar, today's progress, and the core on
 * the right, alive (turning, breathing, its dust twinkling; 17 Dec); a day in the red dims it. A tap opens "My core".
 */
export function LevelCard({ game, done, total, onOpen }: { game: AppGame; done: number; total: number; onOpen: () => void }) {
  const red = game.today < 0;
  return (
    <button type="button" onClick={onOpen} aria-label={`My core: level ${game.level}`} className={`${CARD} relative block h-[196px] w-full overflow-hidden text-left`}>
      <CoreOrb stage={game.stage} rings={game.rings} dim={red} size={232} pulse={done} energy={Math.max(-1, Math.min(1, game.today / GOOD_DAY))} className="absolute -top-[14px] -right-[34px]" />
      <div className="absolute top-5 left-5 flex w-[170px] flex-col gap-2 sm:w-[240px]">
        <p className="text-[13px] font-medium text-secondary">
          Season {game.season} · Day {game.seasonDay} of 84
        </p>
        <p key={game.level} className="rise-in text-[36px] leading-[38px] font-bold tracking-[-0.6px]">
          Level {game.level}
        </p>
        <Bar share={game.below > 0 ? 0 : game.into / Math.max(1, game.of)} label={`${game.into} of ${game.of} XP`} />
        <LevelProgress game={game} />
      </div>
      <div className="absolute bottom-[18px] left-5 flex items-center gap-2">
        {total > 0 && <Ring share={done / total} />}
        <p className="text-[14px] font-semibold">
          Today{" "}
          <span className="font-normal text-secondary">
            {total ? `${done} of ${total} done · ` : ""}
            <span className={`font-semibold ${game.today < 0 ? "text-loss" : game.today > 0 ? "text-gain" : "text-secondary"}`}>{signed(game.today)} XP</span>
          </span>
        </p>
      </div>
    </button>
  );
}

/** A full bar is a strong day: this many points. */
const GOOD_DAY = 150;

/** The week, Monday first: each day's points as a short bar (red for a day in the red), today outlined. */
export function WeekStrip({ game, today }: { game: AppGame; today: string }) {
  return (
    <div className="grid grid-cols-7 gap-1.5" aria-label="Points this week">
      {game.week.map(({ day, points }) => {
        const isToday = day === today;
        const future = day > today;
        const before = day < game.start;
        const name = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" }).format(new Date(`${day}T12:00:00Z`));
        return (
          <div
            key={day}
            role="img"
            aria-label={`${name} ${Number(day.slice(8))}: ${future || before ? "no points yet" : `${signed(points)} XP`}`}
            title={future || before ? undefined : `${signed(points)} XP`}
            className={`flex flex-col items-center gap-1 rounded-[14px] bg-background pt-2 pb-[9px] ${isToday ? "shadow-[inset_0_0_0_1.5px_var(--primary)]" : ""}`}
          >
            <span className="text-[11px] font-medium text-secondary">{name}</span>
            <span className={`text-[17px] font-semibold ${isToday ? "text-primary" : future ? "text-secondary" : "text-ink"}`}>{Number(day.slice(8))}</span>
            <span className="h-[3px] w-[26px] overflow-hidden rounded-full bg-track">
              {!future && !before && points !== 0 && <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.round((Math.abs(points) / GOOD_DAY) * 100))}%`, background: points < 0 ? "var(--loss)" : "var(--primary)" }} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const STAGES = [
  { stage: 1, label: "Now", title: "Dotted rings", text: "Three rings wait to be earned. The first one fills at Level 10." },
  { stage: 10, label: "Lv 10", title: "Level 10 · first ring", text: "About a week of planned, finished days." },
  { stage: 30, label: "Lv 30", title: "Level 30 · second ring", text: "About a month. The core grows denser as you level." },
  { stage: 60, label: "Lv 60", title: "Level 60 · third ring", text: "About six months of steady work." },
  { stage: 100, label: "Lv 100", title: "Level 100 · full core", text: "About two years. The densest core, the brightest bands." },
];

/**
 * "My core" (the mockup's Core screen): the core large at his stage, the level and what the next ring needs, the five
 * stages to look at, and Watch evolution, which plays them in turn.
 */
export function CoreSheet({ game, onClose }: { game: AppGame; onClose: () => void }) {
  const current = STAGES.findIndex((entry) => entry.stage === game.stage);
  const [shown, setShown] = useState(Math.max(0, current));
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => pushBack(onClose), [onClose]);
  useEffect(() => () => clearInterval(timer.current), []);
  const play = () => {
    clearInterval(timer.current);
    let index = 0;
    setShown(0);
    timer.current = setInterval(() => {
      index += 1;
      if (index >= STAGES.length) {
        clearInterval(timer.current);
        setShown(Math.max(0, current));
        return;
      }
      setShown(index);
    }, 1000);
  };
  const stage = STAGES[shown];
  const nextRing = game.nextRing;
  const toRing = nextRing ? Math.max(0, xpAt(nextRing) - game.xp) : 0;
  const strongest = [...game.categories].sort((a, b) => b.level - a.level || b.into - a.into)[0];

  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label="My core" onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-sheet bg-page px-4 pb-6 md:rounded-[24px]">
        <div className="flex items-center justify-between pt-3">
          <h2 className="px-1 text-[28px] font-bold tracking-[-0.5px]">My core</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full text-secondary">
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="flex flex-col items-center">
          <Image key={stage.stage} src={coreSrc(stage.stage)} alt={`The core at ${stage.title}`} width={280} height={280} className={`fade-in size-[280px] ${shown === current && game.today < 0 ? "core-dim" : ""}`} />
          <p className="-mt-2 text-[28px] leading-9 font-bold tracking-[-0.5px]">Level {game.level}</p>
          <p className="text-[15px] text-secondary">
            Season {game.season} · Day {game.seasonDay} of 84
          </p>
          <div className="mt-3 w-[220px]">
            <Bar share={game.below > 0 ? 0 : game.into / Math.max(1, game.of)} />
          </div>
          <p className="mt-1.5 text-[13px] text-secondary">
            {game.below > 0 ? (
              <>
                <span className="font-semibold text-loss">{game.below} XP</span> to win back
              </>
            ) : nextRing ? (
              <>
                <span className="font-semibold text-ink">{toRing.toLocaleString("en-US")} XP</span> to Level {nextRing} and your {["first", "second", "third"][RINGS.indexOf(nextRing as (typeof RINGS)[number])]} ring
              </>
            ) : (
              <>All three rings earned</>
            )}
          </p>
        </div>

        <div className={`${CARD} mt-4 px-3 pt-3.5 pb-4`}>
          <div className="grid grid-cols-5 gap-1">
            {STAGES.map((entry, index) => (
              <button key={entry.stage} type="button" aria-pressed={shown === index} aria-label={`The core at ${entry.title}`} onClick={() => (clearInterval(timer.current), setShown(index))} className="flex min-h-11 flex-col items-center gap-1.5">
                <span className={`grid size-[58px] place-items-center rounded-full bg-page ${shown === index ? "shadow-[0_0_0_2px_var(--primary)]" : "shadow-[0_0_0_1px_var(--hairline)]"}`}>
                  <Image src={coreSrc(entry.stage)} alt="" width={54} height={54} className="size-[54px]" />
                </span>
                <span className={`text-[12.5px] ${shown === index ? "font-bold text-primary-ink" : "font-medium text-secondary"}`}>{index === current ? "Now" : entry.label}</span>
              </button>
            ))}
          </div>
          <div className="mt-3 px-1.5">
            <p className="text-[15px] font-semibold">{shown === current ? `Now · ${stage.title}` : stage.title}</p>
            <p className="text-[14px] leading-[19px] text-secondary">{stage.text}</p>
          </div>
        </div>

        <button type="button" onClick={play} className="mt-4 flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-primary text-[16px] font-semibold text-white">
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M3 1.8v8.4L10 6z" fill="currentColor" /></svg>
          Watch evolution
        </button>

        <div className={`${CARD} mt-4 grid grid-cols-3 px-2 py-3.5`}>
          <Stat value={`${game.rings} of 3`} label="rings" />
          <Stat value={game.xp.toLocaleString("en-US")} label="XP in all" divided />
          <Stat value={strongest && strongest.level > 1 ? strongest.name : "—"} label="strongest area" />
        </div>
      </div>
    </div>
  );
}

function Stat({ value, label, divided }: { value: string; label: string; divided?: boolean }) {
  return (
    <div className={`flex flex-col items-center gap-0.5 ${divided ? "border-x border-hairline" : ""}`}>
      <span className="text-[19px] font-bold">{value}</span>
      <span className="text-[12.5px] text-secondary">{label}</span>
    </div>
  );
}
