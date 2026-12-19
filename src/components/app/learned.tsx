"use client";

import { useState } from "react";
import type { AppFix, AppState } from "@/lib/app-types";
import { formatDay } from "@/lib/time";
import { Section } from "./ui";
import type { Tony } from "./use-tony";

/**
 * What Tony learned (19 Dec: "sometimes I'm telling his mistakes, but he's not listening ... he's not acting like
 * you and trying to fix"): the lessons his corrections left, which Tony follows from then on, and the fix list,
 * the mistakes in Tony's code that only an update can mend, copied from here for Claude.
 */

const field = "w-full rounded-card bg-surface px-3.5 py-3 text-body outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40";
const day = (iso: string) => formatDay(new Date(iso), new Date());

/** The open lines of the fix list as text to paste to Claude: what went wrong, what he said, what Tony said. */
export function fixesForClaude(fixes: AppFix[]): string {
  const open = fixes.filter((fix) => fix.status === "open");
  return [
    `Tony's fix list: ${open.length} open`,
    ...open.map((fix, index) =>
      [`${index + 1}. ${fix.summary} (${day(fix.at)}, #${fix.id})`, fix.his ? `   He said: ${fix.his.slice(0, 300)}` : undefined, fix.tony ? `   Tony said: ${fix.tony.slice(0, 300)}` : undefined]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n");
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function Learned({ tony }: { tony: Tony }) {
  const { state, act } = tony;
  const lessons = (state as AppState).memory.filter((note) => /^lesson:/i.test(note.fact.trim()));
  const fixes = (state as AppState).fixes ?? [];
  const open = fixes.filter((fix) => fix.status === "open");
  const [teaching, setTeaching] = useState(false);
  const [rule, setRule] = useState("");
  const [copied, setCopied] = useState<"yes" | "no" | undefined>();
  const text = fixesForClaude(fixes);

  const teach = async () => {
    if (!rule.trim()) return;
    const result = await act("lesson_add", { text: rule });
    if (result.ok) {
      setRule("");
      setTeaching(false);
    }
  };

  return (
    <>
      <div className="mt-2 rounded-card p-4 text-white" style={{ background: "var(--tony-gradient)" }}>
        <p className="text-body leading-snug font-semibold">When you correct me, I put it right at once and keep the lesson.</p>
        <p className="mt-1.5 text-sub leading-snug text-white/85">If the mistake is in my code, I can&apos;t change it from the chat: it goes on the fix list, with our conversation, for the next update.</p>
      </div>

      <Section title={`Lessons · ${lessons.length}`}>
        {lessons.length === 0 && <li className="px-4 py-3 text-sub text-secondary">None yet. When you tell Tony it got something wrong, the rule it learns appears here.</li>}
        {lessons.map((note) => (
          <li key={note.id} className="flex items-start gap-3 px-4 py-3">
            <span className="mt-0.5 text-[17px]" aria-hidden>
              📘
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-body leading-snug">{note.fact.replace(/^lesson:\s*/i, "")}</span>
              <span className="mt-0.5 block text-caption text-secondary">Since {day(note.created_at)}</span>
            </span>
            <button type="button" onClick={() => act("forget", { id: note.id })} className="h-9 shrink-0 px-1 text-sub font-medium text-overdue">
              Remove
            </button>
          </li>
        ))}
      </Section>
      {teaching ? (
        <div className="mt-3 space-y-2">
          <textarea className={field} rows={2} autoFocus placeholder="Never give a task a time I didn't give" value={rule} onChange={(event) => setRule(event.target.value)} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTeaching(false)} className="h-10 rounded-full px-4 text-sub font-medium text-secondary">
              Cancel
            </button>
            <button type="button" onClick={() => void teach()} disabled={!rule.trim()} className="h-10 rounded-full bg-primary px-4 text-sub font-semibold text-white disabled:opacity-40">
              Keep the lesson
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setTeaching(true)} className="mt-2 h-10 px-1 text-sub font-medium text-primary">
          + Teach Tony a rule
        </button>
      )}

      <Section title={`Fix list · ${open.length} open`}>
        {fixes.length === 0 && <li className="px-4 py-3 text-sub text-secondary">Nothing yet. 👎 on any of Tony&apos;s messages, or telling Tony it got something wrong in its code, puts it here.</li>}
        {fixes.map((fix) => (
          <li key={fix.id} className="flex items-start gap-3 px-4 py-3">
            <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${fix.status === "fixed" ? "bg-done" : "bg-p2"}`} />
            <span className="min-w-0 flex-1">
              <span className={`block text-body leading-snug ${fix.status === "fixed" ? "text-secondary" : ""}`}>{fix.summary}</span>
              <span className="mt-0.5 block text-caption text-secondary">{fix.status === "fixed" && fix.fixedAt ? `Fixed ${day(fix.fixedAt)}` : day(fix.at)}</span>
            </span>
            <button
              type="button"
              onClick={() => act("fix_status", { id: fix.id, status: fix.status === "fixed" ? "open" : "fixed" })}
              className={`mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-caption font-medium ${fix.status === "fixed" ? "bg-done/15 text-today" : "bg-p2/15 text-tomorrow"}`}
            >
              {fix.status === "fixed" ? "Fixed" : "Open"}
            </button>
          </li>
        ))}
      </Section>
      {open.length > 0 && (
        <>
          <button type="button" onClick={() => void copy(text).then((ok) => setCopied(ok ? "yes" : "no"))} className="mt-4 flex h-12 w-full items-center justify-center rounded-card bg-surface text-body font-semibold">
            {copied === "yes" ? "Copied: paste it to Claude" : "Copy the open ones for Claude"}
          </button>
          {copied === "no" && <textarea readOnly className={`${field} mt-2 text-sub`} rows={6} value={text} onFocus={(event) => event.currentTarget.select()} />}
          <p className="mt-2 px-1 text-caption text-secondary">Paste them to Claude: each one becomes a fix and a test, so it can&apos;t come back. Tap Open to mark one fixed.</p>
        </>
      )}
    </>
  );
}
