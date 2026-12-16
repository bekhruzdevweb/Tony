"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import type { AppGame, AppGrowth, AppState } from "@/lib/app-types";
import { CATEGORIES, CATEGORY_NAMES, POINTS, addDays, mondayOf, signed, type Category } from "@/lib/game-rules";
import { localDate } from "@/lib/time";
import { CycleCard, type GoalAction } from "./dashboard";
import { Bar, CARD, CoreSheet, colorOf, nameOf } from "./game-ui";
import { tonyFetch } from "./telegram";

const TZ = "Asia/Tashkent";
const fmt = (at: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, ...options }).format(at);

/** "today, 10:20", "yesterday, 22:05", "Monday, 09:15" or "14 Dec". */
export function whenOf(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = localDate(at);
  const today = localDate(now);
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  const time = fmt(at, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `yesterday, ${time}`;
  if (days < 7) return `${fmt(at, { weekday: "long" })}, ${time}`;
  return fmt(at, { day: "numeric", month: "short" });
}

/** What earns and what costs points in each category, as the Strict rules count them (game-rules POINTS). */
const FEEDS: Record<Category, { gains: string; losses: string }> = {
  discipline: { gains: `tomorrow's Big 3 chosen by 23:00 (+${POINTS.plan}), clean days (+${POINTS.clean}), your main priority (+${POINTS.main}), the week planned (+${POINTS.week})`, losses: `missed tasks, late moves, unanswered reminders, inbox items left over ${POINTS.inboxDays} days` },
  body: { gains: "workouts, stretching and health tasks", losses: `missed ones, and ${POINTS.idleDays} days with none` },
  mind: { gains: "IELTS, reading, learning, watching to learn", losses: `missed ones, and ${POINTS.idleDays} days with none` },
  work: { gains: "content, teaching and business tasks", losses: `missed ones, and ${POINTS.idleDays} days with none` },
  finance: { gains: `every day's spending logged (+${POINTS.spend})`, losses: `two days with nothing logged (${signed(POINTS.noSpend)})` },
  sleep: { gains: `in bed by 23:30 and up by 07:00 (+${POINTS.sleepOnTime} each)`, losses: "late taps, and no tap at all" },
  faith: { gains: `each prayer marked in its time (+${POINTS.prayer}), all five (+${POINTS.allPrayers})`, losses: `a prayer not marked in its time (${signed(POINTS.prayerMiss)})` },
};

/** "This week", "Last week" or "7–13 Dec". */
function weekName(monday: string, current: string): string {
  if (monday === current) return "This week";
  if (monday === addDays(current, -7)) return "Last week";
  const day = (date: string) => new Date(`${date}T12:00:00Z`);
  const sunday = addDays(monday, 6);
  const sameMonth = monday.slice(5, 7) === sunday.slice(5, 7);
  const from = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", ...(sameMonth ? {} : { month: "short" }) }).format(day(monday));
  const to = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(day(sunday));
  return `${from}–${to}`;
}

/**
 * Growth (Tony 2.0, phase 3): the balance chart of the seven categories (the week's gains and losses, or their
 * levels), each category with what feeds it, the week's log of gains and losses, and the season, his 12-week year.
 */
export function GrowthScreen({ state, now, onGoal }: { state: AppState; now: Date; onGoal: (action: GoalAction, payload: Record<string, unknown>) => void }) {
  const game = state.game ?? null;
  const current = mondayOf(localDate(now));
  const [monday, setMonday] = useState(current);
  const [growth, setGrowth] = useState<AppGrowth | null>(null);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<"week" | "levels">("week");
  const [core, setCore] = useState(false);

  // The week is read when it is picked, and again whenever his points move.
  useEffect(() => {
    let live = true;
    tonyFetch(`/api/app/growth?week=${monday}`, { cache: "no-store" })
      .then((response) => response.json() as Promise<{ ok: boolean; growth?: AppGrowth | null }>)
      .then((body) => {
        if (!live) return;
        setFailed(!body.ok);
        if (body.ok) setGrowth(body.growth ?? null);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [monday, game?.xp, game?.today]);

  const shown = growth && growth.monday === monday ? growth : null;
  const first = game ? mondayOf(game.start) : current;

  return (
    <div className="flex-1 overflow-y-auto bg-page pb-10">
      <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 md:px-8">
        <header className="flex items-end justify-between gap-3 px-1 pt-3 md:pt-8">
          <div className="min-w-0">
            <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Growth</h1>
            {game && (
              <p className="text-[15px] text-secondary">
                Level {game.level} · Season {game.season}, day {game.seasonDay} of 84
              </p>
            )}
          </div>
          {game && (
            <button type="button" onClick={() => setCore(true)} aria-label={`My core: level ${game.level}`} className="grid size-14 shrink-0 place-items-center rounded-full bg-background">
              <Image src={`/core/stage-${game.stage}.png`} alt="" width={52} height={52} className={`size-[52px] ${game.today < 0 ? "core-dim" : ""}`} />
            </button>
          )}
        </header>

        {!game ? (
          <section className={`${CARD} p-[18px]`}>
            <h2 className="text-[17px] font-semibold">The game has not started</h2>
            <p className="mt-1 text-[14px] text-secondary">It starts on Tony&apos;s next tick, at Level 1.</p>
          </section>
        ) : (
          <>
            <section className={`${CARD} px-3 pt-3.5 pb-4`} aria-label="Balance">
              <div className="flex items-center justify-between gap-2 px-1.5">
                <div className="grid grid-cols-2 rounded-[10px] bg-page p-0.5" role="tablist" aria-label="What the chart shows">
                  {(["week", "levels"] as const).map((option) => (
                    <button key={option} type="button" role="tab" aria-selected={mode === option} onClick={() => setMode(option)} className={`h-8 rounded-[8px] px-3 text-[13px] font-semibold ${mode === option ? "bg-background shadow-sm" : "text-secondary"}`}>
                      {option === "week" ? "Week" : "Levels"}
                    </button>
                  ))}
                </div>
                {mode === "week" && <WeekPicker monday={monday} current={current} first={first} onPick={setMonday} />}
              </div>
              {mode === "week" ? <WeekChart growth={shown} failed={failed} /> : <LevelChart game={game} />}
            </section>

            <Categories game={game} growth={shown} weekLabel={weekName(monday, current)} />

            <Log key={monday} growth={shown} failed={failed} now={now} label={weekName(monday, current)} />
          </>
        )}

        <CycleCard cycle={state.cycle} onGoal={onGoal} season={game ? (growth?.season ?? null) : null} today={localDate(now)} />
      </div>
      {core && game && <CoreSheet game={game} onClose={() => setCore(false)} />}
    </div>
  );
}

/** ‹ This week ›: back to the week the game began, forward to this one. */
function WeekPicker({ monday, current, first, onPick }: { monday: string; current: string; first: string; onPick: (monday: string) => void }) {
  const arrow = (direction: -1 | 1, label: string) => {
    const next = addDays(monday, direction * 7);
    const off = direction < 0 ? next < first : next > current;
    return (
      <button type="button" disabled={off} onClick={() => onPick(next)} aria-label={label} className="grid size-9 place-items-center rounded-full text-primary disabled:text-secondary/35">
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d={direction < 0 ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} />
        </svg>
      </button>
    );
  };
  return (
    <div className="flex items-center">
      {arrow(-1, "The week before")}
      <span className="min-w-[78px] text-center text-[14px] font-semibold">{weekName(monday, current)}</span>
      {arrow(1, "The week after")}
    </div>
  );
}

// ── The balance chart ───────────────────────────────────────────────────

const W = 358;
const H = 280;
const CX = 179;
const CY = 150;
const R = 104;
const angle = (index: number) => ((-90 + (index * 360) / CATEGORIES.length) * Math.PI) / 180;
const at = (index: number, radius: number) => [CX + radius * Math.cos(angle(index)), CY + radius * Math.sin(angle(index))] as const;
const ring = (radius: number) => CATEGORIES.map((_, index) => at(index, radius).map((value) => value.toFixed(1)).join(",")).join(" ");
const shape = (values: number[], scale: number) => values.map((value, index) => at(index, R * Math.min(1, Math.max(0, value) / scale)).map((v) => v.toFixed(1)).join(",")).join(" ");

/** Where each category's name sits, just outside its spoke. */
function labelAt(index: number): { x: number; y: number; anchor: "start" | "middle" | "end" } {
  const a = angle(index);
  const [x, y] = at(index, R + 14);
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  if (sin > 0.8) return { x, y: y + 14, anchor: "middle" };
  return { x, y: y + (sin < -0.9 ? -4 : sin < -0.3 ? -2 : 4), anchor: cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle" };
}

/** The web: four rings and seven spokes. */
function Web() {
  return (
    <g fill="none" stroke="var(--track)" strokeWidth={1}>
      {[0.25, 0.5, 0.75, 1].map((share) => (
        <polygon key={share} points={ring(R * share)} />
      ))}
      {CATEGORIES.map((category, index) => {
        const [x, y] = at(index, R);
        return <line key={category} x1={CX} y1={CY} x2={x.toFixed(1)} y2={y.toFixed(1)} />;
      })}
    </g>
  );
}

/** A round outer ring for a week's points: 40, 60, 100, 150, 200, 300, 500… */
function niceScale(value: number): number {
  for (const step of [40, 60, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000]) if (value <= step) return step;
  return Math.ceil(value / 1000) * 1000;
}

/**
 * The week on the web: what each category won (blue, its colour at the tip) and what it lost (red, dashed), on one
 * scale, with each category's net beside its name.
 */
function WeekChart({ growth, failed }: { growth: AppGrowth | null; failed: boolean }) {
  if (!growth) {
    return <div className="grid h-[280px] place-items-center text-[14px] text-secondary">{failed ? "Could not load this week." : "Loading…"}</div>;
  }
  const won = growth.categories.map((category) => category.won);
  const lost = growth.categories.map((category) => category.lost);
  const scale = niceScale(Math.max(...won, ...lost, 1));
  const empty = growth.won === 0 && growth.lost === 0;
  const net = (category: AppGrowth["categories"][number]) => category.won - category.lost;
  const strongest = [...growth.categories].sort((a, b) => net(b) - net(a))[0];
  const weakest = [...growth.categories].sort((a, b) => net(a) - net(b))[0];
  const label = growth.categories.map((category) => `${nameOf(category.id)} ${signed(net(category))}`).join(", ");
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Points by category: ${label}`} className="mx-auto mt-1 block w-full max-w-[420px]">
        <Web />
        {growth.lost > 0 && <polygon points={shape(lost, scale)} fill="color-mix(in srgb, var(--loss) 12%, transparent)" stroke="var(--loss)" strokeWidth={1.6} strokeDasharray="4 3" strokeLinejoin="round" />}
        {growth.won > 0 && <polygon points={shape(won, scale)} fill="color-mix(in srgb, var(--primary) 14%, transparent)" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" />}
        {growth.categories.map((category, index) => {
          const [wx, wy] = at(index, (R * Math.min(scale, category.won)) / scale);
          const [lx, ly] = at(index, (R * Math.min(scale, category.lost)) / scale);
          return (
            <g key={category.id}>
              {category.lost > 0 && <circle cx={lx} cy={ly} r={3.5} fill="var(--loss)" stroke="var(--background)" strokeWidth={1.5} />}
              {category.won > 0 && <circle cx={wx} cy={wy} r={4.5} fill={colorOf(category.id)} stroke="var(--background)" strokeWidth={2} />}
            </g>
          );
        })}
        <g fontSize={12.5} fill="var(--secondary)">
          {growth.categories.map((category, index) => {
            const { x, y, anchor } = labelAt(index);
            const value = net(category);
            return (
              <text key={category.id} x={x.toFixed(1)} y={y.toFixed(1)} textAnchor={anchor}>
                {nameOf(category.id)}{" "}
                <tspan fontWeight={700} fill={value > 0 ? "var(--gain)" : value < 0 ? "var(--loss)" : "var(--ink)"}>
                  {signed(value)}
                </tspan>
              </text>
            );
          })}
        </g>
        {empty && (
          <text x={CX} y={CY + 4} textAnchor="middle" fontSize={13} fill="var(--secondary)">
            No points yet this week
          </text>
        )}
      </svg>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-2 text-[13px] text-secondary">
        <span className="flex items-center gap-1.5">
          <span className="h-[3px] w-4 rounded-full bg-primary" /> won <span className="font-semibold text-gain">{signed(growth.won)}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0 w-4 border-t-2 border-dashed border-loss" /> lost <span className="font-semibold text-loss">{signed(-growth.lost)}</span>
        </span>
        <span>outer ring {scale} XP</span>
      </div>
      {!empty && (net(strongest) > 0 || net(weakest) < 0) && (
        <p className="mt-2 px-2 text-center text-[13px] text-secondary">
          {net(strongest) > 0 && (
            <>
              Strongest: <span className="font-semibold text-ink">{nameOf(strongest.id)}</span>
            </>
          )}
          {net(strongest) > 0 && net(weakest) < 0 && " · "}
          {net(weakest) < 0 && (
            <>
              Most lost: <span className="font-semibold text-loss">{nameOf(weakest.id)}</span>
            </>
          )}
        </p>
      )}
    </>
  );
}

/** The seven levels on the web (the mockup's chart): how far each category has grown. */
function LevelChart({ game }: { game: AppGame }) {
  const values = CATEGORIES.map((id) => {
    const category = game.categories.find((entry) => entry.id === id);
    return category ? category.level - 1 + category.into / Math.max(1, category.of) : 0;
  });
  const scale = Math.max(4, Math.ceil(Math.max(...values) + 0.5));
  const flat = values.every((value) => value < 0.05);
  // Everyone at the start: a small shape, so the web still reads as his.
  const drawn = values.map((value) => Math.max(value, scale * 0.06));
  const label = game.categories.map((category) => `${category.name} ${category.level}`).join(", ");
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Category levels: ${label}`} className="mx-auto mt-1 block w-full max-w-[420px]">
        <Web />
        <polygon points={shape(drawn, scale)} fill="color-mix(in srgb, var(--primary) 14%, transparent)" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" />
        {CATEGORIES.map((id, index) => {
          const [x, y] = at(index, (R * Math.min(scale, drawn[index])) / scale);
          return <circle key={id} cx={x} cy={y} r={4.5} fill={colorOf(id)} stroke="var(--background)" strokeWidth={2} />;
        })}
        <g fontSize={12.5} fill="var(--secondary)">
          {CATEGORIES.map((id, index) => {
            const { x, y, anchor } = labelAt(index);
            const level = game.categories.find((entry) => entry.id === id)?.level ?? 1;
            return (
              <text key={id} x={x.toFixed(1)} y={y.toFixed(1)} textAnchor={anchor}>
                {CATEGORY_NAMES[id]}{" "}
                <tspan fontWeight={700} fill="var(--ink)">
                  {level}
                </tspan>
              </text>
            );
          })}
        </g>
      </svg>
      <p className="mt-1 px-2 text-center text-[13px] text-secondary">{flat ? "Every category starts at level 1 and grows with the points it earns." : `Outer ring: level ${scale + 1}.`}</p>
    </>
  );
}

// ── Categories and the log ──────────────────────────────────────────────

/** The seven categories (the mockup's list): level and bar; a tap shows what feeds it and the week's gains and losses. */
function Categories({ game, growth, weekLabel }: { game: AppGame; growth: AppGrowth | null; weekLabel: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className={`${CARD} py-1.5`} aria-label="Categories">
      <div className="flex items-baseline justify-between px-[18px] pt-3 pb-1.5">
        <h2 className="text-[17px] font-semibold">Categories</h2>
        <span className="text-[13px] text-secondary">tap for details</span>
      </div>
      <ul>
        {game.categories.map((category) => {
          const week = growth?.categories.find((entry) => entry.id === category.id);
          const net = week ? week.won - week.lost : category.week;
          const expanded = open === category.id;
          const feeds = FEEDS[category.id as Category];
          return (
            <li key={category.id} className="ml-[18px] border-t border-hairline">
              <button type="button" onClick={() => setOpen(expanded ? null : category.id)} aria-expanded={expanded} className="flex w-full flex-col gap-[7px] py-[11px] pr-[18px] text-left">
                <span className="flex w-full items-center gap-2.5">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: colorOf(category.id) }} />
                  <span className="flex-1 text-[15px] font-semibold">{category.name}</span>
                  <span className={`text-[13px] font-semibold tabular-nums ${net > 0 ? "text-gain" : net < 0 ? "text-loss" : "text-secondary"}`}>{signed(net)}</span>
                  <span className="w-[46px] text-right text-[15px] font-bold tabular-nums">Lv {category.level}</span>
                </span>
                <span className="block w-full pl-5">
                  <Bar share={category.into / Math.max(1, category.of)} color={colorOf(category.id)} height={4} label={`${category.name}: ${category.into} of ${category.of} XP to level ${category.level + 1}`} />
                </span>
              </button>
              {expanded && feeds && (
                <div className="fade-in mr-[18px] mb-3 ml-5 flex flex-col gap-1.5 rounded-[14px] bg-page px-3.5 py-3 text-[14px] leading-[19px]">
                  <p>
                    <span className="text-secondary">Gains from</span> {feeds.gains}
                  </p>
                  <p>
                    <span className="text-secondary">Losses from</span> {feeds.losses}
                  </p>
                  <p>
                    <span className="text-secondary">{weekLabel}</span> <span className="font-semibold text-gain">{signed(week?.won ?? 0)}</span> · <span className="font-semibold text-loss">{signed(-(week?.lost ?? 0))}</span>
                  </p>
                  <p>
                    <span className="text-secondary">Next level</span> {Math.max(0, category.of - category.into)} XP to level {category.level + 1}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const LOG_SHOWN = 25;

/** Every gain and loss of the week, newest first, with the week's totals. */
function Log({ growth, failed, now, label }: { growth: AppGrowth | null; failed: boolean; now: Date; label: string }) {
  const [all, setAll] = useState(false);
  const events = growth?.events ?? [];
  const shown = all ? events : events.slice(0, LOG_SHOWN);
  return (
    <section className={`${CARD} py-1.5`} aria-label="The week's log">
      <div className="flex items-baseline justify-between px-[18px] pt-3 pb-1.5">
        <h2 className="text-[17px] font-semibold">{label}</h2>
        {growth && (
          <span className="text-[13px] text-secondary">
            <span className="font-semibold text-gain">{signed(growth.won)}</span> · <span className="font-semibold text-loss">{signed(-growth.lost)}</span> XP
          </span>
        )}
      </div>
      {!growth && <p className="border-t border-hairline px-[18px] py-3 text-[14px] text-secondary">{failed ? "Could not load this week." : "Loading…"}</p>}
      {growth && events.length === 0 && <p className="border-t border-hairline px-[18px] py-3 text-[14px] text-secondary">Nothing yet: finish a task and it shows here.</p>}
      <ul>
        {shown.map((line, index) => (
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
      {events.length > LOG_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="min-h-11 w-full border-t border-hairline text-[15px] font-medium text-primary">
          {all ? "Show less" : `Show all ${events.length}`}
        </button>
      )}
    </section>
  );
}
