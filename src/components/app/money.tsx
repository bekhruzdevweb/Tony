"use client";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import type { AppMoney, AppResult, AppState } from "@/lib/app-types";
import { EXPENSE_CATEGORIES, EXPENSE_NAMES, GOAL_KEEPS, GOAL_POINTS, INCOME_NAMES, INCOME_SOURCES, POINTS, addDays, mondayOf, parseAmount, signed, type ExpenseCategory, type IncomeSource } from "@/lib/game-rules";
import { formatTime, localDate } from "@/lib/time";
import { CARD } from "./game-ui";
import { haptic, pushBack } from "./telegram";

/*
 * Money (Tony 2.0, phase 6), drawn again on 17 Dec ("be more creative ... like someone who works at Apple as a UX
 * designer ... in my favorite style"): white and calm, one card that says how the month is going (what came in, what
 * went out, what he kept, its colours where the money went), one tap for what he buys again and again, a keypad for
 * the rest, the month's pace as a line, and the rest in Apple Health's manner: section titles, tiles, a list.
 */

const TZ = "Asia/Tashkent";
const amount = (value: number) => Math.round(value).toLocaleString("en-US");
const utc = (day: string) => new Date(`${day}T12:00:00Z`);
const dayFmt = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(utc(day));

/** "45k", "1.82M": an amount said short. */
function short(value: number): string {
  const size = Math.abs(value);
  const text = size >= 1_000_000 ? `${+(size / 1_000_000).toFixed(size >= 10_000_000 ? 1 : 2)}M` : size >= 1000 ? `${+(size / 1000).toFixed(size >= 100_000 ? 0 : 1)}k` : String(Math.round(size));
  return value < 0 ? `−${text}` : text;
}

/** Each spending category's colour, for the card, the icons and the bars. */
export const SPEND_COLOR: Record<ExpenseCategory, string> = {
  food: "var(--c-work)",
  transport: "var(--c-mind)",
  content: "var(--c-discipline)",
  family: "var(--c-faith)",
  other: "#8e8e93",
};
/** Each income source's colour: greens and teals, so money in reads as one family beside the spending colours. */
export const EARN_COLOR: Record<IncomeSource, string> = {
  salary: "#1e9e5a",
  groups: "#0e9590",
  lessons: "#23a26f",
  content: "#3b82c4",
  other: "#8e8e93",
};
const colorOf = (category: string) => SPEND_COLOR[category as ExpenseCategory] ?? "#8e8e93";
const nameOf = (category: string) => EXPENSE_NAMES[category as ExpenseCategory] ?? category;
/** A category's name where room is short (the legend, the keypad's icons): "Content", not "Content and ads". */
const shortName = (category: string) => (category === "content" ? "Content" : nameOf(category));
const sourceColor = (source: string) => EARN_COLOR[source as IncomeSource] ?? "var(--gain)";
const sourceName = (source: string) => INCOME_NAMES[source as IncomeSource] ?? source;

// ── Icons, drawn in the manner of SF Symbols ────────────────────────────

const GLYPHS: Record<string, ReactNode> = {
  food: <path d="M7 3v7M5 3v4a2 2 0 0 0 4 0V3M7 10v11M17 21V3c-2 1.2-3 3.6-3 7.5h3" />,
  transport: <path d="M5 17v-5.5L7 6.5h10l2 5V17M5 17h14M5 17v2M19 17v2M8.2 14h.01M15.8 14h.01M5 11.5h14" />,
  content: <path d="M4 10v4h3l7 4V6l-7 4H4zM17.5 9a4 4 0 0 1 0 6" />,
  family: <path d="M4 11.5 12 5l8 6.5M6.5 10v9.5h11V10M10 19.5V15h4v4.5" />,
  other: (
    <>
      <circle cx="6" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18" cy="12" r="1.2" />
    </>
  ),
  salary: <path d="M4 8.5h16V19H4zM9 8.5v-2A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5v2M4 13h16" />,
  groups: <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19.5a5.5 5.5 0 0 1 11 0M16 11a2.5 2.5 0 1 0 0-5M17.5 14.5a5 5 0 0 1 3 5" />,
  lessons: <path d="M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5.5 20a6.5 6.5 0 0 1 13 0" />,
  play: <path d="M9 7v10l8-5z" />,
  groceries: <path d="M3 4h2.2l2.3 11.2h10.8L20.5 7H6.2M9.5 20h.01M17 20h.01" />,
  coffee: <path d="M5 9h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5V6M12 3.5V6" />,
  fuel: <path d="M5 20.5V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15.5M3.5 20.5h13M7.5 8h5M15 9.5h1.5a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V9l-3-3" />,
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="M20 6H9l-6 6 6 6h11zM12.5 9.5l5 5M17.5 9.5l-5 5" />,
  keep: <path d="M12 3.5v10M8 9.5l4 4 4-4M4.5 15v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15" />,
  compare: <path d="M4 7h13M14 4l3 3-3 3M20 17H7M10 14l-3 3 3 3" />,
  peak: <path d="M4 20V14M9.3 20V6M14.6 20v-9M20 20v-4" />,
  gap: <circle cx="12" cy="12" r="7.5" strokeDasharray="3 3" />,
  wifi: <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a5 5 0 0 1 6.4 0M12 19.5h.01" />,
  phone: <path d="M7.5 2.5h9a1 1 0 0 1 1 1v17a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1zM11 18.5h2" />,
  repeat: <path d="M17 2.5l3 3-3 3M4 11.5v-1a5 5 0 0 1 5-5h11M7 21.5l-3-3 3-3M20 12.5v1a5 5 0 0 1-5 5H4" />,
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="0.8" />
    </>
  ),
};

function Glyph({ name, size = 20, width = 1.9 }: { name: string; size?: number; width?: number }) {
  const solid = name === "play";
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={solid ? "currentColor" : "none"} stroke="currentColor" strokeWidth={solid ? 1.2 : width} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[name] ?? GLYPHS.other}
    </svg>
  );
}

/** The icon a line wears: what its words say (a taxi is a car, coffee a cup), else its category or source. */
function glyphFor(note: string | null, group: string, earned: boolean): string {
  const words = (note ?? "").toLowerCase();
  if (!earned) {
    if (/taxi|taksi|yandex|uber|bus|metro|такси/.test(words)) return "transport";
    if (/fuel|benzin|petrol|metan|propan|бензин/.test(words)) return "fuel";
    if (/grocer|market|bozor|korzinka|makro|продукт/.test(words)) return "groceries";
    if (/coffee|kofe|кофе/.test(words)) return "coffee";
    if (/internet|wifi|интернет/.test(words)) return "wifi";
    if (/phone|telefon|mobile|телефон/.test(words)) return "phone";
    if (/rent|ijara|аренд/.test(words)) return "family";
    if (/lunch|dinner|breakfast|cafe|kafe|osh|plov|обед|ужин/.test(words)) return "food";
    return group in SPEND_COLOR ? group : "other";
  }
  return group === "content" ? "play" : group in EARN_COLOR ? group : "other";
}

// ── Lines of money ──────────────────────────────────────────────────────

/** One line of money, spent or earned, as the list and the sheet see it. */
type Entry = { id: number; amount: number; group: string; note: string | null; day: string; at?: string; earned: boolean };
const entriesOf = (money: AppMoney): Entry[] =>
  [
    ...money.recent.map((row) => ({ id: row.id, amount: row.amount, group: row.category, note: row.note, day: row.day, at: row.at, earned: false })),
    ...(money.income?.recent ?? []).map((row) => ({ id: row.id, amount: row.amount, group: row.source, note: row.note, day: row.day, at: row.at, earned: true })),
  ].sort((a, b) => b.day.localeCompare(a.day) || (b.at ?? "").localeCompare(a.at ?? ""));

/** Something he logs again and again, with its usual amount: one tap logs it. */
type Repeat = { note: string; amount: number; group: string; earned: boolean };
const repeatsOf = (money: AppMoney, earned: boolean): Repeat[] =>
  earned
    ? (money.income?.frequent ?? []).map((entry) => ({ note: entry.note, amount: entry.amount, group: entry.source, earned: true }))
    : (money.frequent ?? []).map((entry) => ({ note: entry.note, amount: entry.amount, group: entry.category, earned: false }));

/** The actions the Money page takes; the server writes them, the game counts them. */
export type MoneyAction = "expense_add" | "expense_update" | "expense_delete" | "income_add" | "income_update" | "income_delete" | "budget_set" | "repeat_skip" | "repeat_stop" | "goal_set";

/** A day as he says it: "Today", "Yesterday", "Monday 14 Dec". */
function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayFmt(day, { weekday: "long", day: "numeric", month: "short" });
}

/** The week's share of a monthly amount (its budget or a limit), in whole so'm. */
const weekly = (monthly: number, daysInMonth: number) => Math.round((monthly * 7) / daysInMonth);

/** A section's title, Apple Health style: bold, outside its card, with an action at the end. */
function SectionTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-end justify-between gap-3 px-1">
      <h2 className="text-[22px] leading-7 font-bold tracking-[-0.4px]">{title}</h2>
      {children}
    </div>
  );
}

/** A small two-way switch (Month | Week, Out | In), the system's segmented control. */
function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; name: string }[]; onChange: (id: T) => void; label: string }) {
  return (
    <div className="grid shrink-0 grid-flow-col rounded-[10px] bg-[color-mix(in_srgb,var(--secondary)_13%,transparent)] p-0.5" role="tablist" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" role="tab" aria-selected={value === option.id} onClick={() => (haptic("select"), onChange(option.id))} className={`h-8 rounded-[8px] px-3.5 text-[13px] font-semibold transition-colors ${value === option.id ? "bg-background shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-secondary"}`}>
          {option.name}
        </button>
      ))}
    </div>
  );
}

// ── The page ────────────────────────────────────────────────────────────

export function MoneyScreen({ state, now, onMoney }: { state: AppState; now: Date; onMoney: (action: MoneyAction, payload: Record<string, unknown>) => Promise<AppResult> }) {
  const money = state.money ?? null;
  const [period, setPeriod] = useState<"month" | "week">("month");
  const [sheet, setSheet] = useState<{ entry?: Entry; earned?: boolean } | null>(null);
  const [budgeting, setBudgeting] = useState(false);
  const [goalEditing, setGoalEditing] = useState(false);
  const [toast, setToast] = useState<{ text: string; earned: boolean; undo?: () => void } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const hide = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(hide);
  }, [toast]);
  const today = localDate(now);
  const month = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "long" }).format(now);
  const daysInMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const daysLeft = daysInMonth - Number(today.slice(8, 10)) + 1;
  const finance = state.game?.categories.find((category) => category.id === "finance");

  /** Logs a line and says so at the bottom, with Undo for a slip of the thumb. */
  const log = async (earned: boolean, payload: { amount: number; group: string; note: string | null; day: string; repeat?: boolean }) => {
    haptic("success");
    const result = await onMoney(earned ? "income_add" : "expense_add", { amount: payload.amount, note: payload.note, day: payload.day, [earned ? "source" : "category"]: payload.group, ...(payload.repeat ? { repeat: true } : {}) });
    if (!result.ok) return;
    const added = result.state?.money ? entriesOf(result.state.money).find((row) => row.earned === earned && row.amount === payload.amount && (row.note ?? "") === (payload.note ?? "")) : undefined;
    const what = payload.note || (earned ? sourceName(payload.group) : nameOf(payload.group));
    setToast({ text: `${what} · ${earned ? "+" : "−"}${amount(payload.amount)}`, earned, undo: added ? () => void onMoney(earned ? "income_delete" : "expense_delete", { id: added.id }) : undefined });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="relative flex-1 overflow-y-auto bg-page pb-32">
        {money && <Aura money={money} period={period} />}
        <div className="relative mx-auto w-full max-w-[720px] space-y-7 px-4 md:px-8">
          <header className="flex items-end justify-between gap-3 px-1 pt-3 md:pt-8">
            <div className="min-w-0">
              <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Money</h1>
              <p className="text-[15px] text-secondary">
                {month} · {daysLeft === 1 ? "last day" : `${daysLeft} days left`}
              </p>
            </div>
            <div className="mb-1">
              <Segmented
                label="Period"
                value={period}
                onChange={setPeriod}
                options={[
                  { id: "month", name: "Month" },
                  { id: "week", name: "Week" },
                ]}
              />
            </div>
          </header>

          {!money ? (
            <section className={`${CARD} p-5`}>
              <h2 className="text-[17px] font-semibold">Nothing to show yet</h2>
              <p className="mt-1 text-[14px] text-secondary">Spending appears here once the game&apos;s tables are in the database.</p>
            </section>
          ) : (
            <>
              <div className="-mt-2">
                <WalletCard money={money} period={period} month={month} stage={state.game?.stage ?? 1} />
              </div>
              <ComingUp money={money} today={today} onConfirm={(due) => void log(due.earned, { amount: due.amount, group: due.group, note: due.note, day: due.day < today ? due.day : today })} onChange={(action, payload) => void onMoney(action, payload)} />
              <QuickLog money={money} onLog={(repeat) => void log(repeat.earned, { amount: repeat.amount, group: repeat.group, note: repeat.note, day: today })} onMore={() => setSheet({ earned: false })} />
              <Pace money={money} period={period} today={today} daysInMonth={daysInMonth} daysLeft={daysLeft} month={month} onBudget={() => setBudgeting(true)} />
              <Goal money={money} today={today} daysInMonth={daysInMonth} onEdit={() => setGoalEditing(true)} />
              <Breakdown money={money} period={period} daysInMonth={daysInMonth} />
              <Highlights money={money} today={today} daysInMonth={daysInMonth} month={month} />
              <Activity money={money} today={today} onOpen={(entry) => setSheet({ entry })} />
            </>
          )}

          <p className="px-6 text-center text-[13px] leading-[18px] text-secondary">
            Or tell Tony in Telegram: “45k&nbsp;taxi”, “+4.5m&nbsp;salary”.
            {finance && (
              <>
                <br />
                Logging every day feeds <span className="font-semibold text-ink">Finance · Lv {finance.level}</span>.
              </>
            )}
          </p>
        </div>
      </div>

      {money && !toast && (
        <button type="button" onClick={() => (haptic("select"), setSheet({ earned: false }))} aria-label="Log money" className="absolute right-5 bottom-5 grid size-[58px] place-items-center rounded-full text-white shadow-[0_12px_28px_-6px_rgb(47_107_240/0.55),inset_0_1px_0_rgb(255_255_255/0.45)] transition-transform active:scale-95" style={{ background: "radial-gradient(120% 120% at 30% 18%, #7aa5ff 0%, var(--primary) 52%, #2257d4 100%)" }}>
          <Glyph name="plus" size={26} width={2.4} />
        </button>
      )}
      {toast && (
        <div role="status" className="fade-in absolute inset-x-4 bottom-5 mx-auto flex max-w-md items-center gap-3 rounded-[20px] border border-white/60 bg-background/80 py-2.5 pr-2 pl-3.5 shadow-[0_14px_36px_-10px_rgb(0_0_0/0.28)] backdrop-blur-xl">
          <span className="grid size-8 shrink-0 place-items-center rounded-full text-white" style={{ background: toast.earned ? "var(--gain)" : "var(--primary)" }}>
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{toast.text}</span>
          {toast.undo && (
            <button type="button" onClick={() => (toast.undo?.(), setToast(null))} className="h-9 shrink-0 rounded-full bg-page px-4 text-[14px] font-semibold text-primary">
              Undo
            </button>
          )}
        </div>
      )}
      {sheet && money && (
        <LogSheet
          money={money}
          now={now}
          entry={sheet.entry}
          earnedAtFirst={sheet.earned ?? false}
          onClose={() => setSheet(null)}
          onSave={(earned, payload) => {
            if (sheet.entry) void onMoney(earned ? "income_update" : "expense_update", { id: sheet.entry.id, amount: payload.amount, note: payload.note, day: payload.day, [earned ? "source" : "category"]: payload.group });
            else void log(earned, payload);
          }}
          onDelete={sheet.entry ? () => void onMoney(sheet.entry!.earned ? "income_delete" : "expense_delete", { id: sheet.entry!.id }) : undefined}
        />
      )}
      {budgeting && money && <BudgetSheet money={money} onClose={() => setBudgeting(false)} onSave={(payload) => void onMoney("budget_set", payload)} />}
      {goalEditing && money && <GoalSheet money={money} today={today} daysInMonth={daysInMonth} onClose={() => setGoalEditing(false)} onSave={(keep) => void onMoney("goal_set", { keep })} />}
    </div>
  );
}

/**
 * The light behind the card: mint and sky when he keeps what comes in, a warm glow when more goes out than comes in.
 * The page's mood at a glance, the way Weather's sky tells the day.
 */
function Aura({ money, period }: { money: AppMoney; period: "month" | "week" }) {
  const came = (period === "month" ? money.income?.month : money.income?.week) ?? 0;
  const went = period === "month" ? money.month : money.week;
  const warm = came > 0 ? went > came : false;
  const blobs = warm
    ? [
        { color: "#ffc9a8", left: "-18%", top: "-10%", size: "78%" },
        { color: "#ffd9e6", left: "48%", top: "-16%", size: "70%" },
        { color: "#ffe9b8", left: "18%", top: "26%", size: "60%" },
      ]
    : [
        { color: "#b4ecd1", left: "-20%", top: "-12%", size: "80%" },
        { color: "#c4d8ff", left: "46%", top: "-18%", size: "74%" },
        { color: "#d9ccff", left: "22%", top: "24%", size: "58%" },
      ];
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 h-[460px] overflow-hidden [mask-image:linear-gradient(to_bottom,transparent_0,black_72px,black_100%)]" aria-hidden>
      {blobs.map((blob) => (
        <span key={blob.color} className="absolute aspect-square rounded-full opacity-70 blur-[64px]" style={{ background: blob.color, left: blob.left, top: blob.top, width: blob.size }} />
      ))}
      <span className="absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent 45%, var(--page) 100%)" }} />
    </div>
  );
}

/**
 * The month as a card in his wallet: what he kept, in big numbers, what came in and what went out under it. Its
 * colours are where the money went, each category's light as large as its share, the way Apple Card wears his
 * spending; the core, his game's orb, sits where a card's chip would.
 */
function WalletCard({ money, period, month, stage }: { money: AppMoney; period: "month" | "week"; month: string; stage: number }) {
  const came = (period === "month" ? money.income?.month : money.income?.week) ?? 0;
  const went = period === "month" ? money.month : money.week;
  const kept = came - went;
  const spending = (period === "month" ? money.byCategory : (money.weekByCategory ?? []).map((entry) => ({ ...entry, name: nameOf(entry.id) }))).filter((entry) => entry.amount > 0).sort((a, b) => b.amount - a.amount);
  const total = spending.reduce((sum, entry) => sum + entry.amount, 0);
  const spots = [
    { left: "-14%", top: "-30%" },
    { left: "52%", top: "-38%" },
    { left: "58%", top: "38%" },
    { left: "4%", top: "46%" },
  ];
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <section aria-label={period === "month" ? `${month}'s card` : "This week's card"} className="relative aspect-[1.586] overflow-hidden rounded-[28px] bg-white shadow-[0_22px_44px_-16px_rgb(17_24_39/0.28),0_2px_8px_rgb(17_24_39/0.06)]">
        <div className="absolute inset-0" aria-hidden>
          {(spending.length
            ? spending.slice(0, 4).map((entry) => ({ key: entry.id, color: colorOf(entry.id), share: entry.amount / Math.max(1, total) }))
            : // Nothing spent yet: his colours, not a blank card (17 Dec).
              [
                { key: "blue", color: "var(--primary)", share: 0.45 },
                { key: "mint", color: "#5fd3a0", share: 0.3 },
                { key: "violet", color: "#a78bfa", share: 0.25 },
              ]
          ).map((blob, index) => (
            <span key={blob.key} className="absolute aspect-square rounded-full blur-[38px]" style={{ ...spots[index], width: `${56 + 46 * blob.share}%`, background: blob.color, opacity: spending.length ? 0.5 : 0.38 }} />
          ))}
          <span className="absolute inset-0" style={{ background: "linear-gradient(140deg, rgb(255 255 255 / 0.8) 0%, rgb(255 255 255 / 0.42) 52%, rgb(255 255 255 / 0.66) 100%)" }} />
          <span className="absolute inset-0 rounded-[28px] ring-1 ring-white/80 ring-inset" />
        </div>
        <div className="relative flex h-full flex-col justify-between p-5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[14px] font-semibold text-ink/75">
              <span className="grid size-[34px] place-items-center rounded-full bg-white shadow-[0_2px_8px_rgb(17_24_39/0.12),inset_0_0_0_1px_rgb(17_24_39/0.04)]">
                <Image src={`/core/stage-${stage}.png`} alt="" width={30} height={30} className="size-[30px]" />
              </span>
              {period === "month" ? month : "This week"}
            </span>
            {came > 0 && kept >= 0 && <span className="rounded-full bg-white/75 px-2.5 py-1 text-[12.5px] font-semibold text-gain shadow-[0_1px_2px_rgb(0_0_0/0.06)]">{Math.round((kept / came) * 100)}% kept</span>}
          </div>
          <div>
            <p className="text-[13px] font-semibold text-ink/55">{came === 0 ? "Spent" : kept >= 0 ? "Kept" : "More out than in"}</p>
            <p className="flex items-baseline gap-1.5">
              <span className={`text-[42px] leading-[46px] font-bold tracking-[-1.4px] tabular-nums ${came > 0 && kept < 0 ? "text-loss" : ""}`}>
                {came > 0 && kept < 0 ? "−" : ""}
                {amount(came === 0 ? went : Math.abs(kept))}
              </span>
              <span className="text-[17px] font-semibold text-ink/50">so&apos;m</span>
            </p>
          </div>
          <div className="flex items-center gap-5 text-[13.5px]">
            {came > 0 ? (
              <>
                <span>
                  <span className="text-ink/55">In </span>
                  <span className="font-semibold text-gain tabular-nums">+{amount(came)}</span>
                </span>
                <span>
                  <span className="text-ink/55">Out </span>
                  <span className="font-semibold tabular-nums">−{amount(went)}</span>
                </span>
              </>
            ) : (
              <span className="text-ink/60">Log what comes in to see what you keep.</span>
            )}
          </div>
        </div>
      </section>
      {spending.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-2 text-[12.5px] text-secondary">
          {spending.slice(0, 3).map((entry) => (
            <span key={entry.id} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: colorOf(entry.id) }} />
              {shortName(entry.id)} {Math.round((entry.amount / total) * 100)}%
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * Money that comes round (idea 7, 17 Dec): salary day and the fixed bills, each on its day with Confirm, which logs it
 * as it is; the ones still to come this month wait their turn. A tap on one: skip it this month, or stop it.
 */
function ComingUp({ money, today, onConfirm, onChange }: { money: AppMoney; today: string; onConfirm: (due: NonNullable<AppMoney["expected"]>[number]) => void; onChange: (action: "repeat_skip" | "repeat_stop", payload: Record<string, unknown>) => void }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const soon = (money.expected ?? []).filter((due) => !hidden.includes(`${due.id}|${due.day}`)).sort((a, b) => a.day.localeCompare(b.day));
  if (soon.length === 0) return null;
  const days = (day: string) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  const when = (day: string) => (day < today ? `${dayFmt(day, { weekday: "short", day: "numeric" })} · due` : day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : `${dayFmt(day, { weekday: "short", day: "numeric" })} · in ${days(day)} days`);
  const hide = (due: { id: string; day: string }) => setHidden([...hidden, `${due.id}|${due.day}`]);
  return (
    <section aria-label="Coming up">
      <SectionTitle title="Coming up">
        <span className="pb-0.5 text-[13px] text-secondary">comes round each month</span>
      </SectionTitle>
      <div className={`${CARD} mt-3 py-1`}>
        {soon.map((due) => {
          const ready = due.day <= today;
          const key = `${due.id}|${due.day}`;
          return (
            <div key={key} className="[&+&]:border-t [&+&]:border-hairline">
              <div className="flex min-h-[62px] items-center gap-3.5 px-[18px]">
                <button type="button" onClick={() => (haptic("select"), setOpen(open === key ? null : key))} aria-expanded={open === key} className="flex min-w-0 flex-1 items-center gap-3.5 text-left">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full text-white" style={{ background: due.earned ? sourceColor(due.group) : colorOf(due.group) }}>
                    <Glyph name={glyphFor(due.note, due.group, due.earned)} size={20} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col py-2">
                    <span className="truncate text-[15.5px] font-semibold">{due.note}</span>
                    <span className={`text-[13px] ${ready ? "font-semibold text-primary" : "text-secondary"}`}>{when(due.day)}</span>
                  </span>
                  <span className={`shrink-0 text-[15px] font-semibold tabular-nums ${due.earned ? "text-gain" : ""}`}>
                    {due.earned ? "+" : "−"}
                    {short(due.amount)}
                  </span>
                </button>
                {ready && (
                  <button type="button" onClick={() => (onConfirm(due), hide(due))} className="h-9 shrink-0 rounded-full bg-primary px-3.5 text-[14px] font-semibold text-white">
                    Confirm
                  </button>
                )}
              </div>
              {open === key && (
                <div className="fade-in flex gap-2 px-[18px] pb-3 pl-[72px]">
                  <button type="button" onClick={() => (haptic("select"), onChange("repeat_skip", { id: due.id, month: due.day.slice(0, 7) }), hide(due), setOpen(null))} className="h-9 rounded-full bg-page px-3.5 text-[14px] font-semibold">
                    Skip this month
                  </button>
                  <button type="button" onClick={() => (haptic("select"), onChange("repeat_stop", { id: due.id }), setHidden([...hidden, ...soon.filter((one) => one.id === due.id).map((one) => `${one.id}|${one.day}`)]), setOpen(null))} className="h-9 rounded-full bg-page px-3.5 text-[14px] font-semibold text-loss">
                    Stop repeating
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The savings goal (idea, 17 Dec): the share of what comes in he means to keep, against what he keeps at this pace by
 * the month's end; keeping it pays Finance at the end of the month, so Finance rewards results, not only logging.
 */
function Goal({ money, today, daysInMonth, onEdit }: { money: AppMoney; today: string; daysInMonth: number; onEdit: () => void }) {
  const came = money.income?.month ?? 0;
  if (!money.income) return null;
  if (!money.goal || came <= 0)
    return (
      <section aria-label="Savings goal">
        <button type="button" onClick={() => (haptic("select"), onEdit())} className={`${CARD} flex w-full items-center gap-3.5 px-[18px] py-3.5 text-left`}>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gain/12 text-gain">
            <Glyph name="target" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15.5px] font-semibold">{money.goal ? `Keep ${Math.round(money.goal.keep * 100)}% of income` : "Set a savings goal"}</span>
            <span className="block text-[13px] text-secondary">{money.goal ? "It counts once something comes in this month" : `Keep a share of what comes in: +${GOAL_POINTS} Finance at the month's end`}</span>
          </span>
          <span className="shrink-0 text-[15px] font-medium text-primary">{money.goal ? "Edit" : "Set"}</span>
        </button>
      </section>
    );
  const dayOfMonth = Number(today.slice(8, 10));
  const projected = Math.round(((money.month / Math.max(1, dayOfMonth)) * daysInMonth) / 10_000) * 10_000;
  const keep = Math.max(0, (came - projected) / came);
  const goal = money.goal.keep;
  const onTrack = keep >= goal;
  const more = Math.max(0, Math.round((goal * came - (came - projected)) / 10_000) * 10_000);
  return (
    <section aria-label="Savings goal">
      <SectionTitle title="Savings goal">
        <button type="button" onClick={() => (haptic("select"), onEdit())} className="min-h-9 text-[15px] font-medium text-primary">
          Edit
        </button>
      </SectionTitle>
      <div className={`${CARD} mt-3 px-[18px] pt-4 pb-4`}>
        <div className="flex items-center gap-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gain/12 text-gain">
            <Glyph name="target" size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[20px] leading-6 font-bold tracking-[-0.3px]">Keep {Math.round(goal * 100)}% of income</p>
            <p className="text-[13.5px] text-secondary">At this pace: {Math.round(keep * 100)}% by {daysInMonth} {dayFmt(today, { month: "short" })}</p>
          </div>
        </div>
        <div className="relative mt-4 h-[10px] rounded-full bg-track">
          <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, keep * 100)}%`, background: onTrack ? "var(--gain)" : "var(--c-work)" }} />
          <span className="absolute -top-1 -bottom-1 w-[3px] rounded-full bg-ink" style={{ left: `calc(${goal * 100}% - 1.5px)` }} />
        </div>
        <div className="relative mt-1.5 h-4 text-[12px] text-secondary tabular-nums">
          <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${goal * 100}%` }}>
            goal {Math.round(goal * 100)}%
          </span>
        </div>
        <p className={`mt-3 rounded-[12px] px-3 py-2.5 text-[14px] font-medium ${onTrack ? "bg-gain/10 text-gain" : "bg-[color-mix(in_srgb,var(--c-work)_12%,transparent)] text-[#c2570c]"}`}>
          {onTrack ? `On track: +${money.goal.points} Finance on ${daysInMonth} ${dayFmt(today, { month: "short" })}` : `Keep ${amount(more)} more by ${daysInMonth} ${dayFmt(today, { month: "short" })} for +${money.goal.points} Finance`}
        </p>
      </div>
    </section>
  );
}

/** One tap for what he buys again and again (17 Dec, "It should be really easy to add expenses"); "Other" opens the keypad. */
function QuickLog({ money, onLog, onMore }: { money: AppMoney; onLog: (repeat: Repeat) => void; onMore: () => void }) {
  const repeats = repeatsOf(money, false).slice(0, 4);
  return (
    <section aria-label="Quick log">
      <SectionTitle title="Quick log">
        <span className="pb-0.5 text-[13px] text-secondary">one tap, logged</span>
      </SectionTitle>
      <div className="mt-3 grid grid-cols-5 gap-1">
        {repeats.map((repeat) => (
          <button key={`${repeat.note}-${repeat.amount}`} type="button" onClick={() => onLog(repeat)} aria-label={`Log ${repeat.note}, ${amount(repeat.amount)} so'm`} className="group flex flex-col items-center gap-1.5">
            <span className="grid size-[60px] place-items-center rounded-full bg-background shadow-[0_1px_2px_rgb(0_0_0/0.05),0_6px_16px_-8px_rgb(0_0_0/0.18)] transition-transform group-active:scale-90" style={{ color: colorOf(repeat.group) }}>
              <Glyph name={glyphFor(repeat.note, repeat.group, false)} size={25} />
            </span>
            <span className="max-w-full truncate text-[12.5px] leading-4 font-semibold">{repeat.note}</span>
            <span className="-mt-1 text-[12px] leading-4 text-secondary tabular-nums">{short(repeat.amount)}</span>
          </button>
        ))}
        <button type="button" onClick={onMore} className="group flex flex-col items-center gap-1.5">
          <span className="grid size-[60px] place-items-center rounded-full bg-primary-soft text-primary transition-transform group-active:scale-90">
            <Glyph name="plus" size={25} width={2.3} />
          </span>
          <span className="text-[12.5px] leading-4 font-semibold">Other</span>
          <span className="-mt-1 text-[12px] leading-4 text-secondary">or earned</span>
        </button>
      </div>
    </section>
  );
}

/**
 * The month's pace as a line (Health's trends): what he has spent, added up day by day, against the budget's straight
 * path to the month's end, last month's line in grey behind; what is left and what a day may cost above it.
 */
function Pace({ money, period, today, daysInMonth, daysLeft, month, onBudget }: { money: AppMoney; period: "month" | "week"; today: string; daysInMonth: number; daysLeft: number; month: string; onBudget: () => void }) {
  const monthly = money.budget?.month ?? 0;
  const budget = period === "month" ? monthly : weekly(monthly, daysInMonth);
  const spent = period === "month" ? money.month : money.week;
  const span = period === "month" ? daysInMonth : 7;
  const start = period === "month" ? `${today.slice(0, 8)}01` : mondayOf(today);
  const days = Array.from({ length: span }, (_, index) => addDays(start, index));
  const byDay = new Map((money.days ?? []).map((entry) => [entry.day, entry.amount]));
  let run = 0;
  const line = days.map((day) => (day <= today ? (run += byDay.get(day) ?? 0) : null));
  const past = line.filter((value): value is number => value !== null);
  const last = period === "month" ? (money.lastMonthCumulative ?? []).slice(0, span) : [];
  const top = Math.max(budget, run, ...last, 1) * 1.1;
  const W = 330;
  const H = 132;
  const x = (index: number) => (index / Math.max(1, span - 1)) * W;
  const y = (value: number) => H - (value / top) * H;
  const path = (values: number[]) => values.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
  const now = past.length - 1;
  const left = budget - spent;
  const remaining = period === "month" ? daysLeft : Math.max(1, 7 - now);
  const expected = budget * ((now + 1) / span);
  const ratio = expected ? spent / expected : 0;
  const status = !budget ? null : left < 0 ? { text: "Over budget", color: "var(--loss)" } : ratio > 1.15 ? { text: "Too fast", color: "var(--loss)" } : ratio > 1 ? { text: "A bit fast", color: "#c2570c" } : { text: "On track", color: "var(--gain)" };
  const perDay = Math.max(0, Math.floor(left / remaining / 1000) * 1000);
  return (
    <section aria-label="Spending pace">
      <SectionTitle title="Spending pace">
        <button type="button" onClick={onBudget} className="min-h-9 text-[15px] font-medium text-primary">
          {budget ? "Budget" : "Set a budget"}
        </button>
      </SectionTitle>
      <div className={`${CARD} mt-3 px-[18px] pt-4 pb-3.5`}>
        {budget ? (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-baseline gap-1.5">
                <span className={`text-[30px] leading-9 font-bold tracking-[-0.8px] tabular-nums ${left < 0 ? "text-loss" : ""}`}>{amount(Math.abs(left))}</span>
                <span className="text-[15px] font-semibold text-secondary">{left < 0 ? "over" : "left"}</span>
              </p>
              <p className="text-[13.5px] text-secondary">{left > 0 ? `${amount(perDay)} a day for ${remaining} ${remaining === 1 ? "day" : "days"}` : `of ${amount(budget)} this ${period}`}</p>
            </div>
            {status && (
              <span className="mt-1 shrink-0 rounded-full px-2.5 py-1 text-[12.5px] font-semibold" style={{ color: status.color, background: `color-mix(in srgb, ${status.color} 12%, transparent)` }}>
                {status.text}
              </span>
            )}
          </div>
        ) : (
          <p className="text-[15px] text-secondary">
            <span className="font-semibold text-ink">{amount(spent)}</span> spent. A budget draws the line to keep under.
          </p>
        )}
        <svg viewBox={`-6 -8 ${W + 12} ${H + 16}`} className="mt-3 block w-full" role="img" aria-label={`Spent ${amount(spent)} of ${amount(budget)} so far`}>
          <defs>
            <linearGradient id="pace-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((share) => (
            <line key={share} x1={0} x2={W} y1={H * share} y2={H * share} stroke="var(--track)" strokeWidth={1} />
          ))}
          {last.length > 1 && <path d={path(last)} fill="none" stroke="var(--secondary)" strokeOpacity={0.35} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
          {budget > 0 && <line x1={0} y1={H} x2={W} y2={y(budget)} stroke="var(--secondary)" strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 5" strokeLinecap="round" />}
          {past.length > 0 && (
            <>
              <path d={`${path(past)} L${x(now).toFixed(1)},${H} L0,${H} Z`} fill="url(#pace-fill)" />
              <path d={path(past)} fill="none" stroke="var(--primary)" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
              <circle cx={x(now)} cy={y(run)} r={9} fill="var(--primary)" opacity={0.16} />
              <circle cx={x(now)} cy={y(run)} r={4.5} fill="var(--background)" stroke="var(--primary)" strokeWidth={2.6} />
            </>
          )}
        </svg>
        <div className="mt-1.5 flex justify-between text-[11.5px] text-secondary tabular-nums">
          {(period === "month" ? [0, 7, 14, 21, span - 1] : [0, 1, 2, 3, 4, 5, 6]).map((index) => (
            <span key={index}>{period === "month" ? Number(days[index].slice(8)) : dayFmt(days[index], { weekday: "narrow" })}</span>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-hairline pt-3 text-[12.5px] text-secondary">
          <span className="flex items-center gap-1.5">
            <span className="h-[3px] w-4 rounded-full bg-primary" />
            {period === "month" ? month : "This week"}
          </span>
          {budget > 0 && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-[1.5px] border-dashed border-secondary/70" />
              Budget pace
            </span>
          )}
          {last.length > 1 && (
            <span className="flex items-center gap-1.5">
              <span className="h-[3px] w-4 rounded-full bg-secondary/35" />
              Last month
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Where it goes and where it comes from, Screen Time's way: an icon, the name and the amount, and a bar; spending's
 * bars fill against each limit (red past it), income's show each source's share.
 */
function Breakdown({ money, period, daysInMonth }: { money: AppMoney; period: "month" | "week"; daysInMonth: number }) {
  const [side, setSide] = useState<"out" | "in">("out");
  const limits = money.budget?.limits ?? {};
  const outRows = (period === "month" ? money.byCategory : (money.weekByCategory ?? []).map((entry) => ({ ...entry, name: nameOf(entry.id) })))
    .filter((entry) => entry.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .map((entry) => {
      const monthly = limits[entry.id] ?? 0;
      return { id: entry.id, name: nameOf(entry.id), amount: entry.amount, color: colorOf(entry.id), glyph: glyphFor(null, entry.id, false), limit: period === "month" ? monthly : weekly(monthly, daysInMonth) };
    });
  const inRows = ((period === "month" ? money.income?.bySource : money.income?.weekBySource) ?? [])
    .filter((entry) => entry.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .map((entry) => ({ id: entry.id, name: sourceName(entry.id), amount: entry.amount, color: sourceColor(entry.id), glyph: glyphFor(null, entry.id, true), limit: 0 }));
  const rows = side === "out" ? outRows : inRows;
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  return (
    <section aria-label={side === "out" ? "Where it goes" : "Where it comes from"}>
      <SectionTitle title={side === "out" ? "Where it goes" : "Where it comes from"}>
        <Segmented
          label="Money out or in"
          value={side}
          onChange={setSide}
          options={[
            { id: "out", name: "Out" },
            { id: "in", name: "In" },
          ]}
        />
      </SectionTitle>
      <div className={`${CARD} mt-3 py-1`}>
        {rows.length === 0 && <p className="px-[18px] py-4 text-[14.5px] text-secondary">{side === "out" ? "Nothing spent yet." : "Nothing came in yet. Log it with the + button: Earned."}</p>}
        {rows.map((row) => {
          const over = row.limit > 0 && row.amount > row.limit;
          const share = row.limit > 0 ? Math.min(1, row.amount / row.limit) : row.amount / Math.max(1, total);
          return (
            <div key={row.id} className="flex items-center gap-3.5 px-[18px] py-3 [&+&]:border-t [&+&]:border-hairline">
              <span className="grid size-10 shrink-0 place-items-center rounded-[11px] text-white" style={{ background: row.color }}>
                <Glyph name={row.glyph} size={21} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[15.5px] font-semibold">{row.name}</span>
                  <span className={`text-[15.5px] font-semibold tabular-nums ${over ? "text-loss" : side === "in" ? "text-gain" : ""}`}>
                    {side === "in" ? "+" : ""}
                    {amount(row.amount)}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-2.5">
                  <span className="relative h-[6px] flex-1 overflow-hidden rounded-full bg-track">
                    <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(2, share * 100)}%`, background: over ? "var(--loss)" : row.color }} />
                  </span>
                  <span className={`w-[66px] text-right text-[12px] tabular-nums ${over ? "font-semibold text-loss" : "text-secondary"}`}>{row.limit > 0 ? `of ${short(row.limit)}` : `${Math.round((row.amount / Math.max(1, total)) * 100)}%`}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * What is worth knowing, as Health's highlight tiles: what he keeps by the month's end at this pace, against last
 * month, the biggest day, and days with nothing logged (two in a row cost Finance).
 */
function Highlights({ money, today, daysInMonth, month }: { money: AppMoney; today: string; daysInMonth: number; month: string }) {
  const days = (money.days ?? []).filter((entry) => entry.day <= today);
  const dayOfMonth = Number(today.slice(8, 10));
  // A forecast, so in round tens of thousands.
  const projected = Math.round(((money.month / Math.max(1, dayOfMonth)) * daysInMonth) / 10_000) * 10_000;
  const before = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }).format(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)));
  const tiles: { glyph: string; color: string; label: string; value: string; note: string; tone?: "gain" | "loss" }[] = [];
  const came = money.income?.month ?? 0;
  if (came > 0 && dayOfMonth >= 3) {
    const keep = came - projected;
    const last = money.income?.lastMonth;
    tiles.push({ glyph: "keep", color: "var(--gain)", label: `Kept by ${daysInMonth} ${month.slice(0, 3)}`, value: `~${short(keep)}`, note: `${Math.round((keep / came) * 100)}% at this pace${last && last.earned > 0 ? ` · ${before.slice(0, 3)} ${Math.round(((last.earned - last.spent) / last.earned) * 100)}%` : ""}`, tone: keep < 0 ? "loss" : "gain" });
  }
  if (money.lastMonthToDate) {
    const change = (money.month - money.lastMonthToDate) / money.lastMonthToDate;
    tiles.push({ glyph: "compare", color: "var(--primary)", label: `vs ${before}`, value: `${change > 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}%`, note: "spent by this day", tone: change > 0 ? "loss" : "gain" });
  }
  const biggest = [...days].sort((a, b) => b.amount - a.amount)[0];
  if (biggest && biggest.amount > 0) {
    const bigOne = money.recent.filter((row) => row.day === biggest.day).sort((a, b) => b.amount - a.amount)[0];
    tiles.push({ glyph: "peak", color: "var(--c-work)", label: "Biggest day", value: short(biggest.amount), note: `${dayFmt(biggest.day, { weekday: "short", day: "numeric" })}${bigOne?.note ? ` · ${bigOne.note}` : ""}` });
  }
  const empty = Array.from({ length: Math.max(0, dayOfMonth - 1) }, (_, n) => `${today.slice(0, 8)}${String(n + 1).padStart(2, "0")}`).filter((day) => !days.some((entry) => entry.day === day && entry.amount > 0)).length;
  if (empty > 0) tiles.push({ glyph: "gap", color: "var(--secondary)", label: "Not logged", value: `${empty} ${empty === 1 ? "day" : "days"}`, note: `two in a row: ${signed(POINTS.noSpend)} Finance`, tone: "loss" });
  if (tiles.length === 0) return null;
  return (
    <section aria-label="Highlights">
      <SectionTitle title="Highlights" />
      <div className="mt-3 grid grid-cols-2 gap-3">
        {tiles.slice(0, 4).map((tile) => (
          <div key={tile.label} className={`${CARD} flex min-h-[124px] flex-col justify-between px-4 pt-3.5 pb-3.5`}>
            <p className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: tile.color }}>
              <Glyph name={tile.glyph} size={15} width={2.2} />
              <span className="truncate">{tile.label}</span>
            </p>
            <p className={`mt-2 text-[28px] leading-8 font-bold tracking-[-0.7px] tabular-nums ${tile.tone === "loss" && tile.glyph !== "gap" ? "text-loss" : tile.tone === "gain" ? "text-gain" : ""}`}>{tile.value}</p>
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-4 text-secondary">{tile.note}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const SHOWN = 6;

/** Every line of the month, in and out, newest first, by day, like Wallet's transactions; a tap opens it to fix or delete. */
function Activity({ money, today, onOpen }: { money: AppMoney; today: string; onOpen: (entry: Entry) => void }) {
  const [all, setAll] = useState(false);
  const entries = entriesOf(money);
  const rows = all ? entries : entries.slice(0, SHOWN);
  const days = [...new Set(rows.map((row) => row.day))];
  return (
    <section aria-label="Activity">
      <SectionTitle title="Activity">
        {entries.length > SHOWN && (
          <button type="button" onClick={() => setAll(!all)} className="min-h-9 text-[15px] font-medium text-primary">
            {all ? "Show less" : `See all ${entries.length}`}
          </button>
        )}
      </SectionTitle>
      <div className={`${CARD} mt-3 py-1 [&>div:last-child>button:last-child>span:last-child]:border-b-0`}>
        {entries.length === 0 && <p className="px-[18px] py-4 text-[14.5px] text-secondary">Nothing logged this month yet.</p>}
        {days.map((day) => (
          <div key={day}>
            <p className="px-[18px] pt-3 pb-1 text-[12.5px] font-semibold tracking-[0.2px] text-secondary uppercase">{dayTitle(day, today)}</p>
            {rows
              .filter((row) => row.day === day)
              .map((row) => {
                const what = row.note?.trim() || (row.earned ? sourceName(row.group) : nameOf(row.group));
                return (
                  <button key={`${row.earned ? "in" : "out"}-${row.id}`} type="button" onClick={() => onOpen(row)} className="flex min-h-[60px] w-full items-center gap-3.5 px-[18px] text-left active:bg-page">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full text-white" style={{ background: row.earned ? sourceColor(row.group) : colorOf(row.group) }}>
                      <Glyph name={glyphFor(row.note, row.group, row.earned)} size={20} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col border-b border-hairline py-2.5">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15.5px] font-semibold">{what}</span>
                        <span className={`shrink-0 text-[15.5px] font-semibold tabular-nums ${row.earned ? "text-gain" : ""}`}>
                          {row.earned ? "+" : "−"}
                          {amount(row.amount)}
                        </span>
                      </span>
                      <span className="text-[13px] text-secondary">
                        {row.earned ? sourceName(row.group) : nameOf(row.group)}
                        {row.at ? ` · ${formatTime(new Date(row.at))}` : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Logging, the way Apple Cash takes an amount: Spent or Earned, the amount big in the middle, what he logs often as
 * chips, the category (or source) as icons, a word and the day if he likes, and a keypad with a "000" key, so 45,000
 * is three taps. Opened on a line, it fixes or deletes it.
 */
function LogSheet({
  money,
  now,
  entry,
  earnedAtFirst,
  onClose,
  onSave,
  onDelete,
}: {
  money: AppMoney;
  now: Date;
  entry?: Entry;
  earnedAtFirst: boolean;
  onClose: () => void;
  onSave: (earned: boolean, payload: { amount: number; group: string; note: string | null; day: string; repeat?: boolean }) => void;
  onDelete?: () => void;
}) {
  const today = localDate(now);
  const [repeat, setRepeat] = useState(false);
  const [earned, setEarned] = useState(entry?.earned ?? earnedAtFirst);
  const [digits, setDigits] = useState(entry ? String(entry.amount) : "");
  const [group, setGroup] = useState(entry?.group ?? "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [day, setDay] = useState(entry?.day ?? today);
  useEffect(() => pushBack(onClose), [onClose]);
  const value = Number(digits || "0");
  const groups: readonly string[] = earned ? INCOME_SOURCES : EXPENSE_CATEGORIES;
  const tint = earned ? sourceColor : colorOf;
  const label = earned ? sourceName : shortName;
  const accent = earned ? "var(--gain)" : "var(--primary)";
  // The amount stays on one line however long it grows: 45,000 at full size, 45,000,000 smaller.
  const shown = value ? amount(value) : "0";
  const size = shown.length <= 7 ? 54 : shown.length <= 9 ? 46 : shown.length <= 11 ? 40 : 32;
  const ready = value > 0 && group !== "";
  const press = (key: string) => {
    haptic("select");
    setDigits((now) => (key === "back" ? now.slice(0, -1) : `${now}${key}`.replace(/^0+/, "").slice(0, 11)));
  };
  const save = () => {
    if (!ready) return;
    haptic("success");
    // A line that repeats keeps its words (the category's or source's name when he gave none), so next month's is known.
    const words = note.trim() || (repeat ? label(group) : "");
    onSave(earned, { amount: value, group, note: words || null, day, ...(repeat ? { repeat: true } : {}) });
    onClose();
  };
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/30 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label={entry ? (entry.earned ? "Income" : "Expense") : "Log money"} onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom w-full max-w-md rounded-t-[32px] bg-background px-4 pt-2 pb-4 shadow-[0_-12px_40px_rgb(0_0_0/0.14)] md:rounded-[32px]">
        <div className="mx-auto mb-1.5 h-[5px] w-9 rounded-full bg-black/15" aria-hidden />
        <div className="flex items-center justify-between">
          <button type="button" onClick={onClose} className="min-h-11 w-[72px] px-1 text-left text-[16px] text-primary">
            Cancel
          </button>
          {entry ? (
            <h2 className="text-[17px] font-semibold">{entry.earned ? "Income" : "Expense"}</h2>
          ) : (
            <Segmented
              label="Spent or earned"
              value={earned ? "earned" : "spent"}
              onChange={(id) => (setEarned(id === "earned"), setGroup(""))}
              options={[
                { id: "spent", name: "Spent" },
                { id: "earned", name: "Earned" },
              ]}
            />
          )}
          {onDelete ? (
            <button type="button" onClick={() => (onDelete(), onClose())} className="min-h-11 w-[72px] px-1 text-right text-[16px] text-loss">
              Delete
            </button>
          ) : (
            <span className="w-[72px]" />
          )}
        </div>

        <p className="mt-3 flex items-baseline justify-center gap-1.5" aria-live="polite">
          <span className="leading-[62px] font-bold tracking-[-1.6px] tabular-nums transition-colors" style={{ fontSize: size, color: value ? (earned ? "var(--gain)" : "var(--ink)") : "color-mix(in srgb, var(--secondary) 45%, transparent)" }}>
            {value && earned ? "+" : ""}
            {shown}
          </span>
          <span className="text-[18px] font-semibold text-secondary">so&apos;m</span>
        </p>

        <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
          {repeatsOf(money, earned).map((repeat) => (
            <button key={`${repeat.note}-${repeat.amount}`} type="button" onClick={() => (haptic("select"), setDigits(String(repeat.amount)), setGroup(repeat.group), setNote(repeat.note))} className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-page px-3 text-[14px] font-medium">
              <span style={{ color: tint(repeat.group) }}>
                <Glyph name={glyphFor(repeat.note, repeat.group, earned)} size={16} width={2.1} />
              </span>
              {repeat.note}
              <span className="text-secondary tabular-nums">{short(repeat.amount)}</span>
            </button>
          ))}
        </div>

        <div className="mt-3.5 grid grid-cols-5 gap-1">
          {groups.map((id) => {
            const on = group === id;
            return (
              <button key={id} type="button" aria-pressed={on} onClick={() => (haptic("select"), setGroup(id))} className="flex flex-col items-center gap-1">
                <span className="grid size-[46px] place-items-center rounded-full transition-all" style={on ? { background: tint(id), color: "#fff", boxShadow: `0 6px 14px -6px ${tint(id)}` } : { background: "var(--page)", color: tint(id) }}>
                  <Glyph name={glyphFor(null, id, earned)} size={21} />
                </span>
                <span className={`max-w-full truncate text-[11.5px] ${on ? "font-semibold text-ink" : "text-secondary"}`}>{label(id)}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex gap-2">
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder={earned ? "From? (Aziz, Group A…)" : "What was it? (optional)"} aria-label="What was it?" style={{ fontSize: 15 }} className="h-10 min-w-0 flex-1 rounded-[12px] bg-page px-3 outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40" />
          <button type="button" onClick={() => (haptic("select"), setDay(day === today ? addDays(today, -1) : today))} className="h-10 shrink-0 rounded-[12px] bg-page px-3.5 text-[14px] font-semibold">
            {day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : dayFmt(day, { day: "numeric", month: "short" })}
          </button>
        </div>

        {!entry && (
          <button type="button" role="switch" aria-checked={repeat} onClick={() => (haptic("select"), setRepeat(!repeat))} className="mt-2 flex h-10 w-full items-center gap-2.5 rounded-[12px] px-1 text-left">
            <span className={repeat ? "text-primary" : "text-secondary"}>
              <Glyph name="repeat" size={18} width={2} />
            </span>
            <span className="flex-1 text-[14.5px]">
              Repeats monthly{repeat && <span className="text-secondary"> · on the {ordinal(Number(day.slice(8, 10)))}</span>}
            </span>
            <span className={`relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors ${repeat ? "bg-gain" : "bg-[color-mix(in_srgb,var(--secondary)_28%,transparent)]"}`} aria-hidden>
              <span className={`absolute top-[2px] size-[22px] rounded-full bg-white shadow transition-[left] ${repeat ? "left-[20px]" : "left-[2px]"}`} />
            </span>
          </button>
        )}

        <div className="mt-2 grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "000", "0", "back"].map((key) => (
            <button key={key} type="button" onClick={() => press(key)} aria-label={key === "back" ? "Delete a digit" : key} className="grid h-[50px] place-items-center rounded-[16px] bg-page text-[24px] font-medium tabular-nums transition-transform active:scale-[0.95] active:bg-[color-mix(in_srgb,var(--secondary)_20%,var(--page))]">
              {key === "back" ? <Glyph name="back" size={24} width={1.8} /> : key}
            </button>
          ))}
        </div>

        <button type="button" onClick={save} disabled={!ready} className="mt-3 h-[54px] w-full rounded-[18px] text-[17px] font-semibold text-white transition-opacity disabled:opacity-40" style={{ background: accent }}>
          {ready ? `${entry ? "Save" : "Log"} ${earned ? "+" : "−"}${amount(value)}` : !value ? "Type the amount" : earned ? "Where did it come from?" : "Pick a category"}
        </button>
      </div>
    </div>
  );
}

/** The month's budget and each category's limit; a split to start from, his numbers after. */
function BudgetSheet({ money, onClose, onSave }: { money: AppMoney; onClose: () => void; onSave: (payload: Record<string, unknown>) => void }) {
  const [total, setTotal] = useState(money.budget?.month ? amount(money.budget.month) : "");
  const [limits, setLimits] = useState<Record<string, string>>(() => Object.fromEntries(EXPENSE_CATEGORIES.map((id) => [id, money.budget?.limits?.[id] ? amount(money.budget.limits[id]) : ""])));
  useEffect(() => pushBack(onClose), [onClose]);
  const month = parseAmount(total) ?? 0;
  const sum = EXPENSE_CATEGORIES.reduce((acc, id) => acc + (parseAmount(limits[id] ?? "") ?? 0), 0);
  // The limits split the month the way he has spent it so far (evenly before any spending).
  const split = () => {
    const spent = money.byCategory.reduce((acc, entry) => acc + entry.amount, 0);
    const share = (id: string) => (spent ? (money.byCategory.find((entry) => entry.id === id)?.amount ?? 0) / spent : 1 / EXPENSE_CATEGORIES.length);
    setLimits(Object.fromEntries(EXPENSE_CATEGORIES.map((id) => [id, amount(Math.round((share(id) * month) / 10_000) * 10_000)])));
  };
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <form
        role="dialog"
        aria-label="Budget"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!month) return;
          onSave({ month, limits: Object.fromEntries(EXPENSE_CATEGORIES.map((id) => [id, parseAmount(limits[id] ?? "") ?? 0])) });
          onClose();
        }}
        className="sheet-up safe-bottom max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-sheet bg-page px-4 pt-4 pb-6 md:rounded-[24px]"
      >
        <div className="flex items-center justify-between">
          <button type="button" onClick={onClose} className="min-h-11 px-1 text-[16px] text-primary">
            Cancel
          </button>
          <h2 className="text-[17px] font-semibold">Budget</h2>
          <button type="submit" disabled={!month} className="min-h-11 px-1 text-[16px] font-semibold text-primary disabled:opacity-35">
            Save
          </button>
        </div>
        <div className={`${CARD} mt-3 px-4 py-4`}>
          <p className="text-[13px] font-semibold text-secondary">Each month</p>
          <div className="mt-1 flex items-baseline gap-2">
            <input inputMode="decimal" value={total} onChange={(event) => setTotal(event.target.value)} placeholder="3,000,000" aria-label="Monthly budget in so'm" style={{ fontSize: 30 }} className="min-w-0 flex-1 bg-transparent font-bold tracking-[-0.5px] outline-none placeholder:text-secondary/40" />
            <span className="text-[17px] font-semibold text-secondary">so&apos;m</span>
          </div>
        </div>
        <div className={`${CARD} mt-3 py-1.5`}>
          <div className="flex items-baseline justify-between px-4 pt-3 pb-1.5">
            <p className="text-[13px] font-semibold text-secondary">Limits</p>
            <button type="button" disabled={!month} onClick={split} className="min-h-9 text-[14px] font-semibold text-primary disabled:opacity-35">
              Split it for me
            </button>
          </div>
          {EXPENSE_CATEGORIES.map((id) => (
            <label key={id} className="ml-4 flex min-h-12 items-center gap-3 border-t border-hairline pr-4">
              <span className="grid size-7 shrink-0 place-items-center rounded-[8px] text-white" style={{ background: colorOf(id) }}>
                <Glyph name={glyphFor(null, id, false)} size={16} />
              </span>
              <span className="flex-1 text-[15px]">{nameOf(id)}</span>
              <input inputMode="decimal" value={limits[id] ?? ""} onChange={(event) => setLimits({ ...limits, [id]: event.target.value })} placeholder="—" aria-label={`${nameOf(id)} limit`} className="w-[120px] bg-transparent text-right text-[15px] font-semibold tabular-nums outline-none placeholder:text-secondary" />
            </label>
          ))}
          <p className={`px-4 pt-2 pb-2 text-[13px] ${month && sum > month ? "text-loss" : "text-secondary"}`}>{month ? (sum > month ? `The limits add up to ${amount(sum)}, more than the budget.` : `${amount(month - sum)} not given to a category.`) : "Set the month's budget first."}</p>
        </div>
      </form>
    </div>
  );
}

/** "1st", "2nd", "17th": a day of the month. */
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** The savings goal (idea 8): the share of what comes in to keep by the month's end, with where this month is heading. */
function GoalSheet({ money, today, daysInMonth, onClose, onSave }: { money: AppMoney; today: string; daysInMonth: number; onClose: () => void; onSave: (keep: number | null) => void }) {
  const [keep, setKeep] = useState<number | null>(money.goal?.keep ?? 0.3);
  useEffect(() => pushBack(onClose), [onClose]);
  const came = money.income?.month ?? 0;
  const projected = (money.month / Math.max(1, Number(today.slice(8, 10)))) * daysInMonth;
  const pace = came > 0 ? Math.max(0, Math.round(((came - projected) / came) * 100)) : null;
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/30 md:items-center" onClick={onClose}>
      <div role="dialog" aria-label="Savings goal" onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom w-full max-w-md rounded-t-[32px] bg-background px-4 pt-2 pb-5 shadow-[0_-12px_40px_rgb(0_0_0/0.14)] md:rounded-[32px]">
        <div className="mx-auto mb-1.5 h-[5px] w-9 rounded-full bg-black/15" aria-hidden />
        <div className="flex items-center justify-between">
          <button type="button" onClick={onClose} className="min-h-11 w-[72px] px-1 text-left text-[16px] text-primary">
            Cancel
          </button>
          <h2 className="text-[17px] font-semibold">Savings goal</h2>
          <button type="button" onClick={() => (haptic("success"), onSave(keep), onClose())} className="min-h-11 w-[72px] px-1 text-right text-[16px] font-semibold text-primary">
            Save
          </button>
        </div>
        <div className="mt-4 flex flex-col items-center text-center">
          <span className="grid size-14 place-items-center rounded-full bg-gain/12 text-gain">
            <Glyph name="target" size={28} />
          </span>
          <p className="mt-3 text-[28px] leading-8 font-bold tracking-[-0.5px]">{keep ? `Keep ${Math.round(keep * 100)}%` : "No goal"}</p>
          <p className="mt-1 max-w-[300px] text-[14px] text-secondary">
            {keep ? `of what comes in each month. Kept by the month's end: +${GOAL_POINTS} Finance.` : "Finance counts your logging only."}
            {keep && pace !== null && ` This month's pace: ${pace}%.`}
          </p>
        </div>
        <div className="mt-5 grid grid-cols-5 gap-2">
          {GOAL_KEEPS.map((share) => (
            <button key={share} type="button" aria-pressed={keep === share} onClick={() => (haptic("select"), setKeep(share))} className={`h-12 rounded-[14px] text-[16px] font-semibold tabular-nums ${keep === share ? "bg-gain text-white" : "bg-page"}`}>
              {Math.round(share * 100)}%
            </button>
          ))}
        </div>
        {money.goal && (
          <button type="button" onClick={() => (haptic("select"), setKeep(null))} className={`mt-3 h-11 w-full rounded-[14px] text-[15px] font-semibold ${keep === null ? "bg-ink text-background" : "text-loss"}`}>
            No goal
          </button>
        )}
      </div>
    </div>
  );
}
