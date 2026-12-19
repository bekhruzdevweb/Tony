"use client";

import { Fragment, useState, type ReactNode } from "react";
import type { AppMedia, AppProject } from "@/lib/app-types";
import { linksOf, notesWithoutLinks } from "@/lib/link-view";
import type { Task } from "@/lib/tasks";
import { formatDay, formatTime, localDate, relativeDay } from "@/lib/time";
import { openOutside } from "./telegram";
import { Icon, isOpen } from "./ui";
import { LinkCards } from "./video";
import { normalTags, tagText } from "@/lib/tags";

/** His three priorities (23 Nov): urgent is chased that day, hourly, until he answers or it is done. */
const PRIORITY_LABEL: Record<number, string> = { 1: "Urgent", 2: "Important", 4: "Normal" };

export type SheetTarget = { task?: Task; day?: string; projectId?: number; focus?: "notes" };

const field = "w-full rounded-card bg-surface px-3.5 py-3 text-body outline-none placeholder:text-secondary focus:ring-2 focus:ring-primary/40";
const label = "mb-1.5 block px-1 text-caption font-medium text-secondary";

type SheetProps = {
  target: SheetTarget;
  projects: AppProject[];
  /** Photos and files attached to this task. */
  media?: AppMedia[];
  onClose: () => void;
  onSave: (action: "add_task" | "update_task", payload: Record<string, unknown>) => Promise<boolean>;
  onDelete: (task: Task) => void;
  /** Done, or back on the list (the round check). */
  onToggle?: (task: Task) => void;
  /** Start on it now. */
  onStart?: (task: Task) => void;
  /** To another day, keeping its time (or keeping it any time). */
  onMove?: (task: Task, choice: "today" | "tomorrow" | "next-week") => void;
};

/**
 * One task: a task he has opens to read first (19 Dec: the raw link in a text box could not be tapped, a task with
 * no time read 20:00): its links as cards, a video playable in the app, Start, Move and Done. Edit opens the form.
 * A new task, or "add a comment", opens the form at once.
 */
export function TaskSheet(props: SheetProps) {
  const [editing, setEditing] = useState(!props.target.task || props.target.focus === "notes");
  if (!editing && props.target.task) return <TaskView {...props} task={props.target.task} onEdit={() => setEditing(true)} />;
  return <TaskForm {...props} />;
}

/** The sheet's frame: dimmed page behind, the sheet from the bottom (centred on a wide screen). */
function Frame({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center md:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        className="sheet-up safe-bottom flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-sheet bg-background shadow-2xl md:max-w-xl md:rounded-xl"
      >
        {children}
      </div>
    </div>
  );
}

const minutesText = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`);
const REPEAT_TEXT: Record<string, string> = { daily: "Daily", weekdays: "Weekdays", weekly: "Weekly" };

function Chip({ icon, dot, tone, children }: { icon?: ReactNode; dot?: string; tone?: string; children: ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface px-3 text-sub [&_svg]:size-4 [&_svg]:text-secondary" style={tone ? { color: tone } : undefined}>
      {dot && <span className="size-2.5 rounded-full" style={{ background: dot }} />}
      {icon}
      {children}
    </span>
  );
}

/** Notes as he wrote them, any link inside a line tappable. */
function NoteText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g);
  return (
    <p className="text-body whitespace-pre-wrap">
      {parts.map((part, index) =>
        /^https?:\/\//.test(part) ? (
          <button key={index} type="button" onClick={() => openOutside(part)} className="break-all text-primary">
            {part}
          </button>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </p>
  );
}

/** Photos, videos, voice notes and files kept with the task. */
function Attached({ media }: { media: AppMedia[] }) {
  if (media.length === 0) return null;
  return (
    <div>
      <span className={label}>Attached</span>
      <ul className="space-y-2">
        {media.map((item) => (
          <li key={item.id} className="overflow-hidden rounded-card bg-surface">
            {item.url && (item.kind === "photo" || item.kind === "animation") && (
              // A temporary signed link to a private file: not something the image optimiser can fetch.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.url} alt={item.note ?? item.caption ?? "Attached photo"} className="max-h-72 w-full object-contain" loading="lazy" />
            )}
            {item.url && (item.kind === "video" || item.kind === "video_note") && <video src={item.url} controls preload="metadata" className="max-h-72 w-full" />}
            {item.url && (item.kind === "voice" || item.kind === "audio") && <audio src={item.url} controls className="w-full" />}
            <p className="px-3.5 py-2.5 text-sub">
              <span className="font-medium capitalize">{item.kind}</span>
              {(item.note || item.caption) && <span className="text-secondary"> · {item.note ?? item.caption}</span>}
              {!item.url && <span className="block text-caption text-secondary">Kept in Telegram; Tony sends it with the reminder.</span>}
              {item.url && item.kind === "document" && (
                <a href={item.url} target="_blank" rel="noreferrer" className="block text-primary">
                  Open file
                </a>
              )}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The task to read: title, chips, its links as cards, notes, attachments; Start, Move and Done at the bottom. */
function TaskView(props: SheetProps & { task: Task; onEdit: () => void }) {
  const { task, projects, media = [], onClose, onEdit, onToggle, onStart, onMove } = props;
  const [moving, setMoving] = useState(false);
  const now = new Date();
  const due = task.due_at ? new Date(task.due_at) : undefined;
  const project = projects.find((p) => p.id === task.project_id);
  const open = isOpen(task);
  const links = linksOf(task.notes);
  const notes = notesWithoutLinks(task.notes);
  const day = due ? (relativeDay(due, now) === "today" ? "Today" : relativeDay(due, now) === "tomorrow" ? "Tomorrow" : formatDay(due, now)) : undefined;
  const ring = task.priority === 1 ? "var(--p1)" : task.priority === 2 || task.priority === 3 ? "var(--p2)" : "var(--p4)";
  const act = (run: () => void) => () => {
    run();
    onClose();
  };
  const button = "inline-flex h-12 items-center justify-center gap-1.5 rounded-card text-sub font-semibold [&_svg]:size-5";
  return (
    <Frame label="Task" onClose={onClose}>
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full text-secondary">
          {Icon.close}
        </button>
        <span className="text-sub font-semibold">Task</span>
        <button type="button" onClick={onEdit} className="h-11 rounded-full px-4 text-body font-semibold text-primary">
          Edit
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-5">
        <div>
          <div className="flex items-start gap-3 pt-2">
            <button
              type="button"
              aria-label={open ? "Mark done" : "Not done yet"}
              onClick={onToggle ? act(() => onToggle(task)) : undefined}
              className={`mt-1 grid size-7 shrink-0 place-items-center rounded-full border-2 ${open ? "" : "border-done bg-done text-white"}`}
              style={open ? { borderColor: ring } : undefined}
            >
              {!open && <span className="[&_svg]:size-4">{Icon.check}</span>}
            </button>
            <h2 className={`text-section leading-tight font-semibold ${open ? "" : "text-secondary line-through"}`}>{task.title}</h2>
          </div>
          <div className="mt-3.5 flex flex-wrap gap-2 pl-10">
            {project && <Chip dot={project.color}>{project.name}</Chip>}
            {day ? <Chip icon={Icon.calendar}>{day}</Chip> : <Chip icon={Icon.inbox}>Inbox</Chip>}
            {due && <Chip icon={Icon.clock}>{task.anytime ? "Any time" : formatTime(due)}</Chip>}
            {task.duration_minutes ? <Chip>⏱ {minutesText(task.duration_minutes)}</Chip> : null}
            {task.priority === 1 && <Chip tone="var(--p1)">Urgent</Chip>}
            {(task.priority === 2 || task.priority === 3) && <Chip tone="var(--p2)">Important</Chip>}
            {task.repeat_rule && REPEAT_TEXT[task.repeat_rule] && <Chip icon={Icon.repeat}>{REPEAT_TEXT[task.repeat_rule]}</Chip>}
            {(task.tags ?? []).map((tag) => (
              <Chip key={tag}>#{tag}</Chip>
            ))}
          </div>
        </div>

        <LinkCards links={links} />

        <div>
          <span className={label}>Notes</span>
          {notes ? (
            <div className="rounded-card bg-surface px-3.5 py-3">
              <NoteText text={notes} />
            </div>
          ) : (
            <button type="button" onClick={onEdit} className="w-full rounded-card bg-surface px-3.5 py-3 text-left text-body text-secondary">
              Add a note
            </button>
          )}
        </div>

        <Attached media={media} />
      </div>

      {(onToggle || onStart || onMove) && (
        <div className="border-t border-hairline px-4 pt-3 pb-4">
          {moving && onMove && (
            <div className="mb-2 grid grid-cols-4 gap-1.5">
              {(["today", "tomorrow", "next-week"] as const).map((choice) => (
                <button key={choice} type="button" onClick={act(() => onMove(task, choice))} className="h-10 rounded-[10px] bg-surface text-sub font-medium">
                  {choice === "today" ? "Today" : choice === "tomorrow" ? "Tomorrow" : "Next week"}
                </button>
              ))}
              <button type="button" onClick={onEdit} className="h-10 rounded-[10px] bg-surface text-sub font-medium text-primary">
                A day…
              </button>
            </div>
          )}
          {open ? (
            <div className="grid grid-cols-3 gap-2">
              {onStart && task.status !== "in_progress" ? (
                <button type="button" onClick={act(() => onStart(task))} className={`${button} bg-surface`}>
                  {Icon.play} Start
                </button>
              ) : (
                <span className={`${button} bg-surface text-secondary`}>{task.status === "in_progress" ? "Started" : ""}</span>
              )}
              <button type="button" onClick={() => setMoving((shown) => !shown)} aria-expanded={moving} className={`${button} ${moving ? "bg-primary-soft text-primary-ink" : "bg-surface"}`}>
                {Icon.calendar} Move
              </button>
              <button type="button" onClick={onToggle ? act(() => onToggle(task)) : undefined} className={`${button} bg-done text-white`}>
                {Icon.check} Done
              </button>
            </div>
          ) : (
            onToggle && (
              <button type="button" onClick={act(() => onToggle(task))} className={`${button} w-full bg-surface`}>
                ↩ Not done yet
              </button>
            )
          )}
        </div>
      )}
    </Frame>
  );
}

/** The form for a new task or for changing one. */
function TaskForm(props: SheetProps) {
  const { target, projects, media = [], onClose, onSave, onDelete } = props;
  const task = target.task;
  const due = task?.due_at ? new Date(task.due_at) : undefined;

  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [date, setDate] = useState(due ? localDate(due) : (target.day ?? ""));
  // A task with no time on its day shows no time (it read 20:00, its quiet check, 19 Dec).
  const [time, setTime] = useState(due && !task?.anytime ? formatTime(due) : "");
  const [priority, setPriority] = useState(task?.priority === 3 ? 2 : (task?.priority ?? 4));
  const [project, setProject] = useState(projects.find((p) => p.id === (task?.project_id ?? target.projectId))?.name ?? "none");
  const [duration, setDuration] = useState(task?.duration_minutes ? String(task.duration_minutes) : "");
  const [repeat, setRepeat] = useState<string>(task?.repeat_rule ?? "none");
  const [persistent, setPersistent] = useState(task?.persistent ?? false);
  const [habit, setHabit] = useState(task?.habit ?? false);
  const [tags, setTags] = useState(tagText(task?.tags));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    const payload: Record<string, unknown> = { title: title.trim(), notes, priority, project, repeat, persistent, duration: duration ? Number(duration) : task?.duration_minutes ? 0 : undefined };
    // Tags as typed ("#content ielts"), and a habit only when it repeats.
    const typedTags = normalTags(tags.split(/[\s,]+/));
    if (task ? typedTags.join(" ") !== (task.tags ?? []).join(" ") : typedTags.length > 0) payload.tags = typedTags;
    const wantsHabit = habit && repeat !== "none";
    if (task ? wantsHabit !== Boolean(task.habit) : wantsHabit) payload.habit = wantsHabit;
    // Times are Tashkent time. A date with no time is any time that day (one quiet check in the evening), never 09:00.
    if (date && time) {
      const dueText = `${date}T${time}`;
      if (task?.anytime || !due || dueText !== `${localDate(due)}T${formatTime(due)}`) payload.due_at = dueText;
    } else if (date && !(task?.anytime && due && localDate(due) === date)) {
      payload.anytime = true;
      payload.day = date;
    }
    if (!date && task?.due_at) payload.clear_due = true;
    if (task) payload.id = task.id;
    const ok = await onSave(task ? "update_task" : "add_task", payload);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center md:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={task ? "Edit task" : "New task"}
        onClick={(event) => event.stopPropagation()}
        className="sheet-up safe-bottom max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-sheet bg-background shadow-2xl md:max-w-xl md:rounded-xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between bg-background/95 px-4 pt-3 pb-2 backdrop-blur">
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full text-secondary">
            {Icon.close}
          </button>
          <span className="text-sub font-semibold">{task ? "Task" : "New task"}</span>
          <button
            type="button"
            onClick={save}
            disabled={!title.trim() || saving}
            className="h-11 rounded-full px-4 text-body font-semibold text-primary disabled:opacity-40"
          >
            {saving ? "Saving" : "Save"}
          </button>
        </div>

        <div className="space-y-5 px-4 pt-1 pb-6">
          <div className="space-y-2">
            <input
              className={`${field} text-section font-semibold`}
              placeholder="What needs doing?"
              value={title}
              autoFocus={!task}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && save()}
            />
            <textarea className={field} rows={2} placeholder="Description" autoFocus={target.focus === "notes"} value={notes ?? ""} onChange={(event) => setNotes(event.target.value)} />
          </div>

          <Attached media={media} />

          <div>
            <span className={label}>Date and time (Tashkent)</span>
            <div className="flex gap-2">
              <input type="date" aria-label="Date" className={`${field} min-w-0 basis-3/5 appearance-none`} value={date} onChange={(event) => setDate(event.target.value)} />
              <input type="time" aria-label="Time" className={`${field} min-w-0 basis-2/5 appearance-none`} value={time} onChange={(event) => setTime(event.target.value)} />
            </div>
            {date && (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3">
                <span className="px-1 text-sub text-secondary">{time ? "Reminder at that time" : "No time: any time that day"}</span>
                <span className="flex">
                  {time && (
                    <button type="button" className="h-9 px-1 text-sub text-primary" onClick={() => setTime("")}>
                      Any time
                    </button>
                  )}
                  <button type="button" className="h-9 px-2 text-sub text-secondary" onClick={() => (setDate(""), setTime(""))}>
                    Remove date
                  </button>
                </span>
              </div>
            )}
          </div>

          <div>
            <span className={label}>Priority</span>
            <div className="grid grid-cols-3 gap-1 rounded-card bg-surface p-1">
              {[1, 2, 4].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  aria-pressed={priority === p}
                  className={`h-10 rounded-[9px] text-sub font-medium transition-colors ${priority === p ? "bg-background shadow-sm" : "text-secondary"}`}
                >
                  {PRIORITY_LABEL[p]}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className={label}>Duration (minutes)</span>
            <input type="number" inputMode="numeric" min={1} max={1440} placeholder="How long it takes" className={field} value={duration} onChange={(event) => setDuration(event.target.value.replace(/\D/g, ""))} />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className={label}>Project</span>
              <select className={field} value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="none">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={label}>Repeat</span>
              <select className={field} value={repeat} onChange={(event) => setRepeat(event.target.value)}>
                <option value="none">Never</option>
                <option value="daily">Daily</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className={label}>Tags</span>
            <input className={field} placeholder="#content #ielts" value={tags} autoCapitalize="none" onChange={(event) => setTags(event.target.value)} />
          </label>

          {repeat !== "none" && (
            <label className="flex min-h-11 items-center justify-between gap-4 rounded-card bg-surface px-3.5 py-3">
              <span>
                <span className="block text-body">Habit</span>
                <span className="block text-caption text-secondary">Tony keeps its streak and checks in when it slips</span>
              </span>
              <input type="checkbox" className="peer sr-only" checked={habit} onChange={(event) => setHabit(event.target.checked)} />
              <span className="relative h-8 w-13 shrink-0 rounded-full bg-secondary/30 transition-colors peer-checked:bg-done peer-focus-visible:ring-2 peer-focus-visible:ring-primary after:absolute after:top-0.5 after:left-0.5 after:size-7 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
            </label>
          )}

          <label className="flex min-h-11 items-center justify-between gap-4 rounded-card bg-surface px-3.5 py-3">
            <span>
              <span className="block text-body">Persistent</span>
              <span className="block text-caption text-secondary">Tony keeps nudging until you tap Start or Skip</span>
            </span>
            <input type="checkbox" className="peer sr-only" checked={persistent} onChange={(event) => setPersistent(event.target.checked)} />
            <span className="relative h-8 w-13 shrink-0 rounded-full bg-secondary/30 transition-colors peer-checked:bg-done peer-focus-visible:ring-2 peer-focus-visible:ring-primary after:absolute after:top-0.5 after:left-0.5 after:size-7 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
          </label>

          {task && isOpen(task) && (
            <button type="button" onClick={() => onDelete(task)} className="h-11 w-full rounded-card text-body font-medium text-overdue">
              Delete task
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
