import "server-only";
import { requireDb } from "./db";

/**
 * 👎 (phase e, 21 Nov): a reaction on one of Tony's messages saves it, what
 * he had said before it and the conversation around it, in `mistakes`.
 * Since 19 Dec it is the fix list: open until a fix is shipped, shown in the app ("What Tony learned"), copied
 * from there for Claude, who turns each into a fix and a test.
 */

/** Which Telegram message a reply became, so a 👎 on it finds its words. Never fails the reply. */
export async function markSent(text: string, telegramMessageId: number | undefined): Promise<void> {
  if (telegramMessageId === undefined) return;
  try {
    const db = requireDb();
    const { data } = await db.from("messages").select("id").eq("role", "tony").eq("text", text).order("id", { ascending: false }).limit(1);
    const row = ((data ?? []) as { id: number }[])[0];
    if (row) await db.from("messages").update({ telegram_message_id: telegramMessageId }).eq("id", row.id);
  } catch {
    // Without migration 0024 there is no column: a 👎 then keeps the latest replies as context.
  }
}

type Logged = { id: number; role: "user" | "tony"; text: string; created_at: string; telegram_message_id?: number | null };

/**
 * What one of Tony's Telegram messages said, if Tony knows: a reply he sent
 * (see markSent), or a voice note (its words are noted when it is sent).
 * Used when he replies to that message, so his words are read as about it.
 */
export async function loggedText(telegramMessageId: number): Promise<string | undefined> {
  try {
    const db = requireDb();
    const found = await db.from("messages").select("text").eq("telegram_message_id", telegramMessageId).limit(1);
    const text = ((found.data ?? []) as { text: string }[])[0]?.text;
    if (text) return text;
    const voices = await db.from("events").select("detail").eq("kind", "voice_note").order("id", { ascending: false }).limit(60);
    const voice = ((voices.data ?? []) as { detail: { message_id?: number; text?: string } | null }[]).find((row) => Number(row.detail?.message_id) === telegramMessageId);
    return voice?.detail?.text || undefined;
  } catch {
    return undefined;
  }
}

/** Saves a mistake: the message he marked (if Tony knows it), his words before it, and the eight messages around it. */
export async function saveMistake(telegramMessageId: number | undefined, note?: string, extra: { summary?: string; source?: "thumbs" | "words" | "app" } = {}): Promise<boolean> {
  const db = requireDb();
  let marked: Logged | undefined;
  if (telegramMessageId !== undefined) {
    const found = await db.from("messages").select().eq("telegram_message_id", telegramMessageId).limit(1);
    if (!found.error) marked = ((found.data ?? []) as Logged[])[0];
  }
  const recent = await db.from("messages").select().lte("id", marked?.id ?? Number.MAX_SAFE_INTEGER).order("id", { ascending: false }).limit(8);
  const context = ((recent.data ?? []) as Logged[]).reverse().map((row) => ({ role: row.role, text: row.text, at: row.created_at }));
  const newestFirst = [...context].reverse();
  let tony: Logged | (typeof context)[number] | undefined;
  let his: (typeof context)[number] | undefined;
  if (telegramMessageId !== undefined) {
    // A 👎 on one of Tony's messages: that message, and what he had said before it.
    tony = marked ?? newestFirst.find((row) => row.role === "tony");
    his = newestFirst.find((row) => row.role === "user" && (!tony || ("at" in tony ? row.at <= tony.at : true)));
  } else {
    // Told in words (19 Dec): his complaint is his latest message, about Tony's message before it.
    his = newestFirst.find((row) => row.role === "user");
    tony = newestFirst.find((row) => row.role === "tony" && (!his || row.at <= his.at));
  }
  const row = {
    telegram_message_id: telegramMessageId ?? null,
    tony_text: tony ? ("text" in tony ? tony.text : null) : null,
    his_text: his?.text ?? null,
    // An object, not a bare list: every JSON layer stores it the same way.
    context: { messages: context },
    note: note ?? null,
  };
  // The fix list's line (migration 0042); before that migration, the mistake is kept without it.
  let { error } = await db.from("mistakes").insert({ ...row, summary: extra.summary ?? note ?? null, source: extra.source ?? "thumbs" });
  if (error && /summary|source|column/i.test(error.message)) ({ error } = await db.from("mistakes").insert(row));
  if (error) console.error(`saveMistake: ${error.message}`);
  return !error;
}

/** One line of the fix list, as the app shows it. */
export type FixItem = { id: number; summary: string; his: string | null; tony: string | null; at: string; status: "open" | "fixed"; fixedAt: string | null };

/** The fix list: open ones first, then the last few fixed. Empty if the table is not there yet. */
export async function fixList(): Promise<FixItem[]> {
  try {
    const { data, error } = await requireDb().from("mistakes").select().order("id", { ascending: false }).limit(40);
    if (error) return [];
    const rows = (data ?? []) as { id: number; summary?: string | null; note?: string | null; his_text?: string | null; tony_text?: string | null; created_at: string; status?: string | null; fixed_at?: string | null }[];
    const items = rows.map((row) => ({
      id: Number(row.id),
      summary: (row.summary ?? row.note ?? row.his_text ?? row.tony_text ?? "A mistake").trim().slice(0, 200),
      his: row.his_text ?? null,
      tony: row.tony_text ?? null,
      at: row.created_at,
      status: row.status === "fixed" ? ("fixed" as const) : ("open" as const),
      fixedAt: row.fixed_at ?? null,
    }));
    return [...items.filter((item) => item.status === "open"), ...items.filter((item) => item.status === "fixed").slice(0, 8)];
  } catch {
    return [];
  }
}

/** Marks a line of the fix list fixed, or open again. */
export async function setFixStatus(id: number, status: "open" | "fixed", now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await requireDb().from("mistakes").update({ status, fixed_at: status === "fixed" ? now.toISOString() : null }).eq("id", id);
  return error ? { ok: false, error: /status|column/i.test(error.message) ? "Run the fix-list update (migration 0042) first." : error.message } : { ok: true };
}
