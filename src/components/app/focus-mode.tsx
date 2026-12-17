"use client";

import { useEffect, useState } from "react";
import { CoreOrb } from "./core-orb";
import { haptic, pushBack } from "./telegram";

/**
 * Focus mode (idea, 17 Dec): Start fills the screen with calm. The core, large, breathes slow and deep (in for four
 * seconds, out for four) inside a ring that runs down the session; the time left in big numbers, the task, and two
 * buttons: Pause and Done.
 */
export function FocusMode({ title, detail, minutes = 25, startedAt, stage, rings, onClose, onDone }: { title: string; detail?: string; minutes?: number; startedAt: number; stage: number; rings: number; onClose: () => void; onDone: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [away, setAway] = useState(0);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => pushBack(onClose), [onClose]);
  const total = minutes * 60_000;
  const elapsed = Math.max(0, Math.min(total, (pausedAt ?? now) - startedAt - away));
  const left = total - elapsed;
  const clock = `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`;
  const inhale = Math.floor(now / 4000) % 2 === 0;
  const R = 150;
  const C = 2 * Math.PI * R;
  return (
    <div role="dialog" aria-label={`Focus: ${title}`} className="fade-in fixed inset-0 z-50 flex flex-col overflow-hidden bg-background">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <span className="absolute -top-[15%] -left-[30%] aspect-square w-[90%] rounded-full bg-[#c4d8ff] opacity-60 blur-[80px]" />
        <span className="absolute top-[35%] -right-[35%] aspect-square w-[85%] rounded-full bg-[#d9ccff] opacity-50 blur-[80px]" />
        <span className="absolute -bottom-[20%] left-[10%] aspect-square w-[70%] rounded-full bg-[#b4ecd1] opacity-45 blur-[80px]" />
      </div>
      <div className="safe-top relative flex items-center justify-between px-4 pt-3">
        <button type="button" onClick={onClose} aria-label="Leave focus" className="grid size-11 place-items-center rounded-full bg-background/70 backdrop-blur">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <p className="text-[15px] font-semibold text-secondary">Focus</p>
        <span className="size-11" />
      </div>

      <div className="relative flex flex-1 flex-col items-center justify-center px-6">
        <div className="relative grid size-[320px] place-items-center">
          <svg viewBox="0 0 320 320" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx={160} cy={160} r={R} fill="none" stroke="color-mix(in srgb, var(--primary) 12%, transparent)" strokeWidth={4} />
            <circle cx={160} cy={160} r={R} fill="none" stroke="var(--primary)" strokeWidth={4} strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - elapsed / total)} className="transition-[stroke-dashoffset] duration-500" />
          </svg>
          <CoreOrb stage={stage} rings={rings} size={290} breath={8} />
        </div>
        <p className="mt-6 text-[15px] font-semibold text-primary transition-opacity duration-700" aria-live="polite">
          {pausedAt ? "Paused" : inhale ? "Breathe in" : "Breathe out"}
        </p>
        <p className="mt-1 text-[64px] leading-[68px] font-bold tracking-[-2px] tabular-nums">{clock}</p>
        <p className="mt-3 max-w-[300px] text-center text-[19px] leading-6 font-semibold">{title}</p>
        {detail && <p className="mt-1 text-center text-[14.5px] text-secondary">{detail}</p>}
      </div>

      <div className="safe-bottom relative grid grid-cols-2 gap-3 px-5 pb-6">
        <button
          type="button"
          onClick={() => {
            haptic("select");
            if (pausedAt) {
              setAway(away + Date.now() - pausedAt);
              setPausedAt(null);
            } else setPausedAt(Date.now());
          }}
          className="h-[56px] rounded-[18px] bg-background/80 text-[17px] font-semibold shadow-[0_1px_2px_rgb(0_0_0/0.06)] backdrop-blur"
        >
          {pausedAt ? "Resume" : "Pause"}
        </button>
        <button type="button" onClick={() => (haptic("success"), onDone())} className="h-[56px] rounded-[18px] bg-gain text-[17px] font-semibold text-white">
          Done
        </button>
      </div>
    </div>
  );
}
