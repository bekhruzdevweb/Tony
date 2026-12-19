"use client";

import { Fragment, useState, type ReactNode } from "react";
import type { AppBig3Option, AppChatCard } from "@/lib/app-types";
import { big3Times } from "@/lib/chat-plan-rules";
import { CARD } from "./game-ui";
import { haptic } from "./telegram";

/*
 * Tony in the app (phase 5, 17 Dec): "most of the features should be available in our chat inside the mini app ...
 * so that I only plan inside my app", on his phone too. Tony's words with their bold and lists drawn, and under them
 * the cards Telegram cannot show: today's wrap-up, tomorrow's Big 3 with a time each, the look back before a week,
 * the week's priorities, last week's unfinished, the week itself, and the plan made. A card's answer goes to Tony's
 * own code in one tap; an answered card keeps his choices and loses its buttons.
 */

const TZ = "Asia/Tashkent";
const utc = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`);
const dayName = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(utc(day));
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
/** "Mon 16:00" for a free time on another day. */
const when = (iso: string) => `${new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short" }).format(new Date(iso))} ${clock(iso)}`;
const hours = (minutes: number) => (minutes >= 60 ? `${+(minutes / 60).toFixed(1)}h` : `${minutes}m`);

/** **bold**, *italic* or _italic_, and `code`, inside one line. */
function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) parts.push(<strong key={match.index} className="font-semibold">{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) parts.push(<code key={match.index} className="rounded bg-page px-1 text-[0.92em]">{token.slice(1, -1)}</code>);
    else parts.push(<em key={match.index}>{token.slice(1, -1)}</em>);
    last = match.index! + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Tony's words drawn, not shown as marks (his chat showed "**Which one did you mean?**"): bold, italic, lists, and
 * paragraphs.
 */
export function Markdown({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        const lines = block.split("\n");
        if (lines.every((line) => /^\s*([-•*]|\d+[.)])\s+/.test(line))) {
          const numbered = /^\s*\d/.test(lines[0]);
          const List = numbered ? "ol" : "ul";
          return (
            <List key={index} className={`space-y-1 pl-5 ${numbered ? "list-decimal" : "list-disc"} marker:text-secondary`}>
              {lines.map((line, n) => (
                <li key={n}>{inline(line.replace(/^\s*([-•*]|\d+[.)])\s+/, ""))}</li>
              ))}
            </List>
          );
        }
        return (
          <p key={index}>
            {lines.map((line, n) => (
              <Fragment key={n}>
                {n > 0 && <br />}
                {inline(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/** What the composer offers in one tap (17 Dec): the plans first. */
export const QUICK_ASKS = ["Plan tomorrow", "Plan my week", "What's on today?", "Log money"];

export function QuickAsks({ onAsk, disabled }: { onAsk: (text: string) => void; disabled?: boolean }) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
      {QUICK_ASKS.map((ask, index) => (
        <button key={ask} type="button" disabled={disabled} onClick={() => (haptic("select"), onAsk(ask))} className={`h-9 shrink-0 rounded-full px-3.5 text-[14px] font-semibold disabled:opacity-40 ${index < 2 ? "bg-primary-soft text-primary-ink" : "bg-surface text-ink"}`}>
          {ask}
        </button>
      ))}
    </div>
  );
}

/** How a card answers: one tap, sent to Tony's code; true when it went through. */
export type CardAnswer = (payload: Record<string, unknown>) => Promise<boolean>;
/** `live`: the newest card, not answered yet; `busy`: its answer is on the way. */
type CardProps<K extends AppChatCard["kind"]> = { card: Extract<AppChatCard, { kind: K }>; live: boolean; busy: boolean; onAnswer: CardAnswer };

/** A card's frame: its title and what it is about, the body, and one clear button while it can be answered. */
function Frame(props: { label: string; title: string; side?: ReactNode; children: ReactNode; action?: string; onAction?: () => void; note?: ReactNode; live: boolean; busy?: boolean; sealed?: boolean }) {
  const { label, title, side, children, action, onAction, note, live, busy, sealed } = props;
  return (
    <section className={`${CARD} mt-1.5 w-full overflow-hidden shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_28px_-14px_rgb(0_0_0/0.22)]`}>
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-1">
        <div className="min-w-0">
          <p className="text-[11.5px] font-semibold tracking-[0.5px] text-primary uppercase">{label}</p>
          <h3 className="mt-0.5 text-[17px] leading-6 font-semibold">{title}</h3>
        </div>
        {side && <div className="shrink-0 pt-4 text-[13px] text-secondary">{side}</div>}
      </div>
      <div className={live ? "" : "pointer-events-none"}>{children}</div>
      {live && action ? (
        <div className="px-4 pt-1 pb-4">
          <button type="button" disabled={busy} onClick={() => (haptic("success"), onAction?.())} className="flex h-[50px] w-full items-center justify-center gap-2 rounded-[16px] bg-primary text-[16px] font-semibold text-white active:opacity-80 disabled:opacity-60">
            {busy && <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />}
            {action}
          </button>
          {note && <p className="mt-2 text-center text-[12.5px] text-secondary">{note}</p>}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 px-4 pt-1 pb-3.5 text-[13px] font-medium text-secondary">
          {sealed ? (
            <>
              <svg viewBox="0 0 24 24" className="size-4 text-gain" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              Answered
            </>
          ) : (
            "Left unanswered"
          )}
        </p>
      )}
    </section>
  );
}

/** A round tick, the system's: filled when chosen. */
function Tick({ on, number }: { on: boolean; number?: number }) {
  return (
    <span className={`grid size-[26px] shrink-0 place-items-center rounded-full text-[13px] font-bold transition-colors ${on ? "bg-primary text-white" : "border-[1.5px] border-secondary/45"}`} aria-hidden>
      {on && (number ?? <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>)}
    </span>
  );
}

/** Choice chips: one picked, filled (a drop in red). */
function Choices({ options, chosen, onChoose }: { options: { id: string; label: string; danger?: boolean }[]; chosen?: string | null; onChoose: (id: string) => void }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {options.map((option) => {
        const on = chosen === option.id;
        return (
          <button key={option.id} type="button" aria-pressed={on} onClick={() => (haptic("select"), onChoose(option.id))} className={`h-8 rounded-full px-3 text-[13.5px] font-semibold ${on ? (option.danger ? "bg-loss text-white" : "bg-primary text-white") : "bg-page text-ink"}`}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** What an answered card says about one task: "→ Tomorrow", "Dropped". */
function Outcome({ text, danger }: { text: string; danger?: boolean }) {
  return <p className={`mt-1 text-[13px] font-semibold ${danger ? "text-loss" : "text-primary"}`}>{text}</p>;
}

export function ChatCardView({ card, live, busy, onAnswer }: { card: AppChatCard; live: boolean; busy: boolean; onAnswer: CardAnswer }) {
  const open = live && !card.sealed;
  if (card.kind === "big3") return <Big3Card card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  if (card.kind === "wrapup") return <WrapupCard card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  if (card.kind === "review") return <ReviewCard card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  if (card.kind === "priorities") return <PrioritiesCard card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  if (card.kind === "unfinished") return <UnfinishedCard card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  if (card.kind === "week") return <WeekCard card={card} live={open} busy={busy} onAnswer={onAnswer} />;
  return <DoneCard card={card} />;
}

// ── Today's wrap-up ─────────────────────────────────────────────────────

/**
 * Today's wrap-up, the first step of planning tomorrow (idea, 17 Dec): each unfinished task goes to tomorrow, another
 * day or out, his choice; nothing moves on its own and nothing piles up as overdue.
 */
function WrapupCard({ card, live, busy, onAnswer }: CardProps<"wrapup">) {
  const [chosen, setChosen] = useState<Record<number, string>>(() => Object.fromEntries(card.items.filter((item) => item.chosen).map((item) => [item.id, item.chosen!])));
  const decided = card.items.filter((item) => chosen[item.id]).length;
  const isDay = (choice?: string) => Boolean(choice && /^\d{4}-\d{2}-\d{2}$/.test(choice));
  const outcome = (choice?: string | null) => (choice === "tomorrow" ? "→ Tomorrow" : choice === "drop" ? "Dropped" : choice && isDay(choice) ? `→ ${dayName(choice, { weekday: "long", day: "numeric", month: "short" })}` : "Left as it was");
  return (
    <Frame
      label="Today's wrap-up"
      title={`${dayName(card.day, { weekday: "long" })}: ${card.done} of ${card.total} done`}
      side={live ? `${decided} of ${card.items.length}` : undefined}
      action="Next: tomorrow's Big 3"
      onAction={() => void onAnswer({ choices: chosen })}
      note="Nothing moves without your say"
      live={live}
      busy={busy}
      sealed={card.sealed}
    >
      <ul className="pb-1">
        {card.items.map((item) => (
          <li key={item.id} className="border-b border-hairline px-4 py-3 last:border-b-0">
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-[15.5px] leading-5 font-medium">{item.title}</span>
              <span className="shrink-0 text-[13px] text-secondary">
                {item.from ? `${dayName(item.from, { weekday: "short" })} · ` : ""}
                {hours(item.minutes)}
              </span>
            </p>
            {live ? (
              <>
                <Choices
                  options={[
                    { id: "tomorrow", label: "Tomorrow" },
                    { id: "later", label: "Another day" },
                    { id: "drop", label: "Drop", danger: true },
                  ]}
                  chosen={isDay(chosen[item.id]) ? "later" : chosen[item.id]}
                  onChoose={(choice) => setChosen({ ...chosen, [item.id]: choice === "later" ? (isDay(chosen[item.id]) ? chosen[item.id] : card.days[0]) : choice })}
                />
                {isDay(chosen[item.id]) && (
                  <div className="mt-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
                    {card.days.map((day) => (
                      <button key={day} type="button" aria-pressed={chosen[item.id] === day} onClick={() => (haptic("select"), setChosen({ ...chosen, [item.id]: day }))} className={`h-8 shrink-0 rounded-full px-3 text-[13px] font-semibold ${chosen[item.id] === day ? "bg-primary-soft text-primary-ink" : "text-secondary"}`}>
                        {dayName(day, { weekday: "short", day: "numeric" })}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              card.sealed && <Outcome text={outcome(item.chosen)} danger={item.chosen === "drop"} />
            )}
          </li>
        ))}
      </ul>
    </Frame>
  );
}

// ── Tomorrow's Big 3 ────────────────────────────────────────────────────

/**
 * Tomorrow's Big 3 (the nightly planning, 17 Dec): tap up to three, in the order they matter. Each keeps a time: its
 * own, or the best free time Tony found where his habits put that kind of work (the reason under it); tap the time
 * for the others.
 */
function Big3Card({ card, live, busy, onAnswer }: CardProps<"big3">) {
  const [picks, setPicks] = useState<number[]>(() => card.options.filter((option) => option.pick).sort((a, b) => a.pick! - b.pick!).map((option) => option.id));
  const [set, setSet] = useState<Record<number, string | null>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const times = card.sealed ? Object.fromEntries(card.options.map((option) => [option.id, option.at ?? null])) : big3Times(card.options, picks, set);
  const toggle = (id: number) => {
    haptic("select");
    setEditing(null);
    setPicks((now) => (now.includes(id) ? now.filter((one) => one !== id) : now.length < 3 ? [...now, id] : now));
  };
  const hintFor = (option: AppBig3Option): string | null => {
    const at = times[option.id];
    if (!at) return null;
    if (option.fixed && option.at === at) return "Its own time";
    return option.slots?.find((slot) => slot.at === at)?.why ?? null;
  };
  const shown = card.sealed ? card.options.filter((option) => option.pick).sort((a, b) => a.pick! - b.pick!) : card.options;
  const action = picks.length === 3 ? `Plan tomorrow · +${card.points} XP` : picks.length ? `Set ${picks.length} of 3` : undefined;
  return (
    <Frame
      label="Tomorrow's Big 3"
      title={dayName(card.day, { weekday: "long", day: "numeric", month: "long" })}
      side={live ? `${picks.length} of 3` : undefined}
      action={action}
      onAction={() => void onAnswer({ picks: picks.map((id) => ({ id, at: times[id] ?? null })) })}
      note={picks.length < 3 ? `Three by 23:00 plans tomorrow: +${card.points} XP` : card.streak > 0 ? `${card.streak} ${card.streak === 1 ? "night" : "nights"} in a row · keep it going` : "Planned before 23:00 counts"}
      live={live}
      busy={busy}
      sealed={card.sealed}
    >
      <ul className="pb-1">
        {shown.map((option) => {
          const order = card.sealed ? option.pick! - 1 : picks.indexOf(option.id);
          const at = order >= 0 ? times[option.id] : undefined;
          const hint = order >= 0 ? hintFor(option) : null;
          const choices = [...new Set([...(option.fixed && option.at ? [option.at] : []), ...(option.slots ?? []).map((slot) => slot.at)])];
          return (
            <li key={option.id}>
              <div className="flex min-h-[58px] items-center gap-3 px-4">
                <button type="button" onClick={() => toggle(option.id)} aria-pressed={order >= 0} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
                  <Tick on={order >= 0} number={order >= 0 ? order + 1 : undefined} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="line-clamp-2 text-[15.5px] leading-5 font-medium">{option.title}</span>
                    <span className="text-[13px] text-secondary">
                      {[option.area, option.minutes ? hours(option.minutes) : null].filter(Boolean).join(" · ")}
                      {option.urgent && <span className="font-semibold text-loss"> · urgent</span>}
                    </span>
                    {hint && (
                      <span className="mt-0.5 flex items-start gap-1 text-[12.5px] leading-[17px] font-medium text-primary">
                        <svg viewBox="0 0 24 24" className="mt-px size-3.5 shrink-0" fill="currentColor" aria-hidden>
                          <path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z" />
                        </svg>
                        {hint}
                      </span>
                    )}
                  </span>
                </button>
                {order >= 0 && (
                  <button
                    type="button"
                    disabled={!live}
                    onClick={() => (haptic("select"), setEditing(editing === option.id ? null : option.id))}
                    aria-label={`Time for ${option.title}`}
                    aria-expanded={editing === option.id}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-semibold tabular-nums ${at ? "bg-primary-soft text-primary-ink" : "bg-page text-secondary"}`}
                  >
                    {at ? clock(at) : "No time"}
                  </button>
                )}
              </div>
              {live && editing === option.id && (
                <div className="fade-in flex flex-wrap gap-1.5 px-4 pb-2.5 pl-[54px]">
                  {[...choices, null].map((choice) => {
                    const on = (times[option.id] ?? null) === choice;
                    return (
                      <button key={choice ?? "none"} type="button" onClick={() => (haptic("select"), setSet({ ...set, [option.id]: choice }), setEditing(null))} className={`h-8 rounded-full px-3 text-[13px] font-semibold tabular-nums ${on ? "bg-primary text-white" : "bg-page text-ink"}`}>
                        {choice ? clock(choice) : "No time"}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="ml-[54px] border-b border-hairline" />
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

// ── The look back before a week ─────────────────────────────────────────

/**
 * The look back before planning a week (idea, 17 Dec): what he planned against what he did, each category's points
 * that week, and what kept moving (three moves or more): keep it, make it smaller, or drop it.
 */
function ReviewCard({ card, live, busy, onAnswer }: CardProps<"review">) {
  const [chosen, setChosen] = useState<Record<number, string>>(() => Object.fromEntries(card.movers.filter((item) => item.chosen).map((item) => [item.id, item.chosen!])));
  const top = Math.max(1, ...card.categories.map((category) => Math.abs(category.points)));
  const label = (choice?: string | null) => (choice === "smaller" ? "Made smaller" : choice === "drop" ? "Dropped" : "Kept");
  return (
    <Frame
      label="Last week"
      title={`${dayName(card.week, { day: "numeric" })} – ${dayName(new Date(Date.parse(`${card.week}T12:00:00Z`) + 6 * 86_400_000).toISOString(), { day: "numeric", month: "long" })}`}
      action="Plan the new week"
      onAction={() => void onAnswer({ choices: chosen })}
      live={live}
      busy={busy}
      sealed={card.sealed}
    >
      <div className="grid grid-cols-2 gap-2 px-4 pt-2">
        <div className="rounded-[14px] bg-page px-3 py-2.5">
          <p className="text-[12px] font-semibold text-secondary">Done</p>
          <p className="text-[22px] leading-7 font-bold tabular-nums">
            {card.done}
            {card.planned > 0 && <span className="text-[15px] font-semibold text-secondary"> of {card.planned}</span>}
          </p>
        </div>
        <div className="rounded-[14px] bg-page px-3 py-2.5">
          <p className="text-[12px] font-semibold text-secondary">Points</p>
          <p className="text-[22px] leading-7 font-bold tabular-nums">
            <span className="text-gain">+{card.won}</span>
            <span className="text-[15px] font-semibold text-loss"> −{card.lost}</span>
          </p>
        </div>
      </div>
      <ul className="px-4 pt-3 pb-1">
        {card.categories.map((category) => (
          <li key={category.id} className="flex items-center gap-2.5 py-1">
            <span className="w-[74px] shrink-0 text-[13.5px]">{category.name}</span>
            <span className="relative h-[8px] flex-1">
              <span className="absolute top-0 bottom-0 left-1/2 w-px bg-hairline" />
              <span className="absolute top-0 bottom-0 rounded-full" style={category.points >= 0 ? { left: "50%", width: `${(category.points / top) * 50}%`, background: "var(--gain)" } : { right: "50%", width: `${(-category.points / top) * 50}%`, background: "var(--loss)" }} />
            </span>
            <span className={`w-10 shrink-0 text-right text-[13px] font-semibold tabular-nums ${category.points < 0 ? "text-loss" : category.points > 0 ? "text-gain" : "text-secondary"}`}>{category.points > 0 ? `+${category.points}` : category.points < 0 ? `−${-category.points}` : "0"}</span>
          </li>
        ))}
      </ul>
      {card.movers.length > 0 && (
        <>
          <p className="px-4 pt-3 text-[13px] font-semibold text-secondary">Kept moving</p>
          <ul className="pb-1">
            {card.movers.map((item) => (
              <li key={item.id} className="border-b border-hairline px-4 py-3 last:border-b-0">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="text-[15.5px] leading-5 font-medium">{item.title}</span>
                  <span className="shrink-0 text-[13px] font-semibold text-[#c2570c]">moved {item.moves}×</span>
                </p>
                {live ? (
                  <Choices
                    options={[
                      { id: "keep", label: "Keep" },
                      { id: "smaller", label: "Make it smaller" },
                      { id: "drop", label: "Drop", danger: true },
                    ]}
                    chosen={chosen[item.id]}
                    onChoose={(choice) => setChosen({ ...chosen, [item.id]: choice })}
                  />
                ) : (
                  card.sealed && <Outcome text={label(item.chosen)} danger={item.chosen === "drop"} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Frame>
  );
}

// ── The week's priorities ───────────────────────────────────────────────

/** The week's priorities: what Tony suggests (and why), and his own; up to three. */
function PrioritiesCard({ card, live, busy, onAnswer }: CardProps<"priorities">) {
  const [picked, setPicked] = useState(() => card.options.filter((option) => option.picked).map((option) => option.title));
  const [own, setOwn] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const toggle = (title: string) => (haptic("select"), setPicked((now) => (now.includes(title) ? now.filter((one) => one !== title) : now.length < 3 ? [...now, title] : now)));
  const options = card.sealed ? card.options.filter((option) => option.picked) : [...card.options, ...own.map((title) => ({ title, picked: false, why: "Your own" }))];
  return (
    <Frame label="This week's priorities" title="What matters most?" side={live ? `${picked.length} of 3` : undefined} action="Next" onAction={() => void onAnswer({ picked })} live={live} busy={busy} sealed={card.sealed}>
      <ul>
        {options.map((option) => (
          <li key={option.title}>
            <button type="button" onClick={() => toggle(option.title)} aria-pressed={picked.includes(option.title)} className="flex min-h-[58px] w-full items-center gap-3 px-4 text-left active:bg-page">
              <Tick on={card.sealed ? true : picked.includes(option.title)} />
              <span className="flex min-w-0 flex-1 flex-col border-b border-hairline py-2.5">
                <span className="text-[15.5px] leading-5 font-medium">{option.title}</span>
                {option.why && <span className="text-[13px] text-secondary">{option.why}</span>}
              </span>
            </button>
          </li>
        ))}
        {card.sealed && options.length === 0 && <li className="px-4 py-2 text-[14px] text-secondary">None chosen</li>}
      </ul>
      {live && (
        <form
          className="flex items-center gap-2 px-4 pt-2 pb-1"
          onSubmit={(event) => {
            event.preventDefault();
            const title = draft.trim();
            if (!title) return;
            if (!options.some((option) => option.title.toLowerCase() === title.toLowerCase())) setOwn([...own, title]);
            if (!picked.includes(title) && picked.length < 3) setPicked([...picked, title]);
            setDraft("");
          }}
        >
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Or your own…" aria-label="Your own priority" enterKeyHint="done" style={{ fontSize: 15 }} className="h-10 min-w-0 flex-1 rounded-[12px] bg-page px-3 outline-none placeholder:text-secondary" />
          {draft.trim() && (
            <button type="submit" className="h-10 shrink-0 rounded-[12px] bg-primary-soft px-3 text-[14px] font-semibold text-primary-ink">
              Add
            </button>
          )}
        </form>
      )}
    </Frame>
  );
}

// ── Last week's unfinished ──────────────────────────────────────────────

/** Last week's unfinished: a free time each (Tony's), someday, or drop. */
function UnfinishedCard({ card, live, busy, onAnswer }: CardProps<"unfinished">) {
  const [chosen, setChosen] = useState<Record<number, string>>(() => Object.fromEntries(card.items.filter((item) => item.chosen).map((item) => [item.id, item.chosen!])));
  const decided = card.items.filter((item) => chosen[item.id]).length;
  const label = (choice?: string | null) => (choice === "someday" ? "Someday" : choice === "drop" ? "Dropped" : choice ? `→ ${when(choice)}` : "Left as it was");
  return (
    <Frame label="Left from last week" title={`${card.items.length} to place`} side={live ? `${decided} of ${card.items.length}` : undefined} action="Next" onAction={() => void onAnswer({ choices: chosen })} live={live} busy={busy} sealed={card.sealed}>
      <ul className="pb-1">
        {card.items.map((item) => (
          <li key={item.id} className="border-b border-hairline px-4 py-3 last:border-b-0">
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-[15.5px] leading-5 font-medium">{item.title}</span>
              <span className="shrink-0 text-[13px] text-secondary">
                {hours(item.minutes)}
                {item.urgent && <span className="font-semibold text-loss"> · urgent</span>}
              </span>
            </p>
            {live ? (
              <Choices
                options={[...item.times.map((at) => ({ id: at, label: when(at) })), { id: "someday", label: "Someday" }, { id: "drop", label: "Drop", danger: true }]}
                chosen={chosen[item.id]}
                onChoose={(choice) => setChosen({ ...chosen, [item.id]: choice })}
              />
            ) : (
              card.sealed && <Outcome text={label(item.chosen)} danger={item.chosen === "drop"} />
            )}
            {item.clash && <p className="mt-2 text-[13px] font-medium text-[#c2570c]">{item.clash}</p>}
          </li>
        ))}
      </ul>
    </Frame>
  );
}

// ── The week ────────────────────────────────────────────────────────────

/** The week as it stands: each day's hours (six make a full day) and what is on it; Finish sets it. */
function WeekCard({ card, live, busy, onAnswer }: CardProps<"week">) {
  const top = Math.max(360, ...card.days.map((day) => day.minutes));
  return (
    <Frame
      label="Your week"
      title={`${dayName(card.days[0].day, { day: "numeric" })} – ${dayName(card.days.at(-1)!.day, { day: "numeric", month: "long" })}`}
      action={`Finish planning · +${card.points} XP`}
      onAction={() => void onAnswer({})}
      note="Due by Monday 12:00"
      live={live}
      busy={busy}
      sealed={card.sealed || card.finished}
    >
      <ul className="px-4 pb-2">
        {card.days.map((day) => {
          const full = day.minutes >= 360;
          return (
            <li key={day.day} className="flex gap-3 border-b border-hairline py-2.5 last:border-b-0">
              <div className="w-11 shrink-0 pt-0.5">
                <p className="text-[12px] font-semibold text-secondary uppercase">{dayName(day.day, { weekday: "short" })}</p>
                <p className="text-[19px] leading-6 font-bold tabular-nums">{dayName(day.day, { day: "numeric" })}</p>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="h-[6px] flex-1 overflow-hidden rounded-full bg-track">
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (day.minutes / top) * 100)}%`, background: full ? "var(--c-work)" : "var(--primary)" }} />
                  </span>
                  <span className={`w-9 text-right text-[12px] tabular-nums ${full ? "font-semibold text-[#c2570c]" : "text-secondary"}`}>{hours(day.minutes)}</span>
                </div>
                {day.items.length === 0 ? (
                  <p className="mt-1 text-[13.5px] text-secondary">Free</p>
                ) : (
                  day.items.slice(0, 3).map((item) => (
                    <p key={item.title + item.at} className="mt-1 truncate text-[14px]">
                      <span className="mr-1.5 font-semibold text-secondary tabular-nums">{clock(item.at)}</span>
                      {item.title}
                      {item.urgent && <span className="text-loss"> ●</span>}
                    </p>
                  ))
                )}
                {day.items.length > 3 && <p className="text-[12.5px] text-secondary">+{day.items.length - 3} more</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

/** A voice note he sent (idea, 17 Dec: plan by voice): its wave and length above what Tony heard. */
export function VoiceWave({ seconds }: { seconds: number }) {
  const bars = [6, 11, 16, 9, 18, 13, 7, 15, 20, 12, 8, 17, 10, 14, 6, 12, 18, 9, 13, 7, 11, 16, 8, 5];
  return (
    <span className="mb-1 flex items-center gap-2" aria-label={`Voice note, ${seconds} seconds`}>
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white/25">
        <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden>
          <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zm-7 9h2a5 5 0 0 0 10 0h2a7 7 0 0 1-6 6.92V21h-2v-2.08A7 7 0 0 1 5 12z" />
        </svg>
      </span>
      <span className="flex h-5 items-center gap-[2px]">
        {bars.map((height, index) => (
          <span key={index} className="w-[2.5px] rounded-full bg-white/85" style={{ height }} />
        ))}
      </span>
      <span className="text-[12px] text-white/80 tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    </span>
  );
}

/** A plan made: a tick, what it was, what it earned, and the streak it keeps. */
function DoneCard({ card }: { card: Extract<AppChatCard, { kind: "done" }> }) {
  const earned = /^\+/.test(card.points);
  return (
    <section className={`${CARD} mt-1.5 flex w-full items-center gap-3.5 px-4 py-3.5`}>
      <span className={`grid size-11 shrink-0 place-items-center rounded-full text-white ${earned || card.points === "Set" ? "bg-gain" : "bg-primary"}`}>
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-semibold">{card.title}</p>
        <p className="text-[13.5px] text-secondary">{card.detail}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className={`text-[16px] font-bold ${earned ? "text-gain" : "text-secondary"}`}>{card.points}</p>
        {card.streak && <p className="text-[12px] font-semibold text-secondary">{card.streak}</p>}
      </div>
    </section>
  );
}
