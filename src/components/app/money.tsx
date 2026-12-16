"use client";

import type { AppState } from "@/lib/app-types";
import { localDate } from "@/lib/time";
import { Bar, CARD } from "./game-ui";

const TZ = "Asia/Tashkent";
const amount = (value: number) => Math.round(value).toLocaleString("en-US");

/** An expense's day as he says it: "today", "yesterday", "Monday" or "14 Dec". */
function dayName(day: string, today: string): string {
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  const at = new Date(`${day}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...(days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" }) }).format(at);
}

/**
 * Money, its first simple version (phase 2): what he logged this month, where it went and the latest expenses, all
 * in so'm. The budget, each category's limit and adding an expense here come with phase 6; until then he tells Tony.
 */
export function MoneyScreen({ state, now }: { state: AppState; now: Date }) {
  const money = state.money ?? null;
  const today = localDate(now);
  const month = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "long" }).format(now);
  const year = Number(today.slice(0, 4));
  const monthNumber = Number(today.slice(5, 7));
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const daysLeft = daysInMonth - Number(today.slice(8, 10));
  const finance = state.game?.categories.find((category) => category.id === "finance");
  const top = Math.max(1, ...(money?.byCategory ?? []).map((category) => category.amount));

  return (
    <div className="flex-1 overflow-y-auto bg-page pb-10">
      <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 md:px-8">
        <header className="px-1 pt-3 md:pt-8">
          <h1 className="text-[34px] leading-10 font-bold tracking-[-0.6px]">Money</h1>
          <p className="text-[15px] text-secondary">
            {month} · {daysLeft === 0 ? "last day" : `${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`}
          </p>
        </header>

        {!money ? (
          <section className={`${CARD} p-5`}>
            <h2 className="text-[17px] font-semibold">Nothing to show yet</h2>
            <p className="mt-1 text-[14px] text-secondary">Spending appears here once the game&apos;s tables are in the database.</p>
          </section>
        ) : (
          <>
            <section className={`${CARD} flex flex-col gap-1.5 p-5`} aria-label="Spent this month">
              <p className="text-[15px] text-secondary">Spent this month</p>
              <p className="flex items-baseline gap-1.5">
                <span className="text-[36px] leading-[42px] font-bold tracking-[-0.8px] tabular-nums">{amount(money.month)}</span>
                <span className="text-[17px] font-semibold text-secondary">so&apos;m</span>
              </p>
              <p className="text-[15px] text-secondary">
                This week <span className="font-semibold text-ink tabular-nums">{amount(money.week)}</span> · today <span className="font-semibold text-ink tabular-nums">{amount(money.today)}</span>
              </p>
            </section>

            <section className={`${CARD} py-1.5`} aria-label="Where it goes">
              <div className="flex items-baseline justify-between px-[18px] pt-3 pb-1.5">
                <h2 className="text-[17px] font-semibold">Where it goes</h2>
                <span className="text-[13px] text-secondary">this month</span>
              </div>
              <ul>
                {money.byCategory.map((category) => (
                  <li key={category.id} className="ml-[18px] flex flex-col gap-[7px] border-t border-hairline py-[11px] pr-[18px]">
                    <div className="flex items-baseline justify-between gap-2.5">
                      <span className="text-[15px] font-medium">{category.name}</span>
                      <span className="text-[14px] font-semibold tabular-nums">{amount(category.amount)}</span>
                    </div>
                    <Bar share={category.amount / top} height={5} />
                  </li>
                ))}
              </ul>
            </section>

            <section className={`${CARD} py-1.5`} aria-label="Recent">
              <div className="px-[18px] pt-3 pb-1.5">
                <h2 className="text-[17px] font-semibold">Recent</h2>
              </div>
              {money.recent.length === 0 && <p className="border-t border-hairline px-[18px] py-3 text-[14px] text-secondary">No expenses logged this month yet.</p>}
              <ul>
                {money.recent.map((row) => {
                  const name = money.byCategory.find((category) => category.id === row.category)?.name ?? row.category;
                  const what = row.note?.trim() || name;
                  return (
                    <li key={row.id} className="ml-[18px] flex min-h-14 items-center gap-3 border-t border-hairline pr-[18px]">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-[14px] font-bold text-primary-ink">{what[0]?.toUpperCase()}</span>
                      <span className="flex min-w-0 flex-1 flex-col py-2">
                        <span className="truncate text-[15px] font-medium">{what}</span>
                        <span className="text-[13px] text-secondary">
                          {name} · {dayName(row.day, today)}
                        </span>
                      </span>
                      <span className="shrink-0 text-[15px] font-semibold tabular-nums">−{amount(row.amount)}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}

        <p className="px-3 text-center text-[13px] leading-[18px] text-secondary">
          Tell Tony, here or in Telegram: “spent 45k on taxi”.
          {finance && (
            <>
              <br />
              Logging every expense feeds <span className="font-semibold text-ink">Finance · Lv {finance.level}</span>.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
