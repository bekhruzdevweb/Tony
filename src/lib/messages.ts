import "server-only";
import type { AppChatCard } from "./app-types";
import { requireDb } from "./db";

export type Channel = "telegram" | "app";
export type StoredMessage = { id: number; role: "user" | "tony"; text: string; channel: Channel; created_at: string; card?: AppChatCard | null; voice_seconds?: number | null };

/** Before migration 0041 the messages table has no card column: PostgREST and Postgres say so in these words. */
const noCardColumn = (message: string | undefined) => /\bcard\b/i.test(message ?? "") && /column|schema cache/i.test(message ?? "");

/**
 * The one conversation shared by Telegram and the app. Never throws: a lost log line must not lose a reply. A card
 * (the app's planning, phase 5) rides on the message; the message's id comes back.
 */
export async function logMessage(role: "user" | "tony", text: string, channel: Channel = "telegram", card?: AppChatCard): Promise<number | undefined> {
  try {
    const db = requireDb();
    const first = await db.from("messages").insert({ role, text, channel, ...(card ? { card } : {}) }).select("id").single();
    if (!first.error) return (first.data as { id: number }).id;
    // Before the database update the words are still kept, without the card.
    if (card && noCardColumn(first.error.message)) {
      const plain = await db.from("messages").insert({ role, text, channel }).select("id").single();
      if (!plain.error) return (plain.data as { id: number }).id;
    }
    console.error("logMessage:", first.error.message);
  } catch (error) {
    console.error("logMessage:", error);
  }
  return undefined;
}

/** Whether messages can carry cards yet (migration 0041). */
export async function cardsReady(): Promise<boolean> {
  const { error } = await requireDb().from("messages").select("card").limit(1);
  return !error;
}

/** One message with its card, or undefined. */
export async function messageWithCard(id: number): Promise<StoredMessage | undefined> {
  const { data, error } = await requireDb().from("messages").select().eq("id", id).maybeSingle();
  if (error || !data) return undefined;
  return data as StoredMessage;
}

/** A card's new state (his choices kept, or sealed once answered). */
export async function saveCard(id: number, card: AppChatCard): Promise<boolean> {
  const { error } = await requireDb().from("messages").update({ card }).eq("id", id);
  if (error) console.error("saveCard:", error.message);
  return !error;
}

/** The latest of Tony's messages, for a card to ride on after the model answered. */
export async function lastTonyMessage(since?: number): Promise<StoredMessage | undefined> {
  let query = requireDb().from("messages").select().eq("role", "tony");
  if (since !== undefined) query = query.gt("id", since);
  const { data, error } = await query.order("id", { ascending: false }).limit(1);
  if (error) return undefined;
  return ((data ?? []) as StoredMessage[])[0];
}

/** The newest message's id: what a request added comes after it. */
export async function lastMessageId(): Promise<number> {
  const { data } = await requireDb().from("messages").select("id").order("id", { ascending: false }).limit(1);
  return ((data ?? []) as { id: number }[])[0]?.id ?? 0;
}

/** His message just after `afterId` was a voice note this long (migration 0041); nothing happens before the update. */
export async function markVoice(afterId: number, seconds: number): Promise<void> {
  const { data } = await requireDb().from("messages").select("id").eq("role", "user").gt("id", afterId).order("id").limit(1);
  const id = ((data ?? []) as { id: number }[])[0]?.id;
  if (id !== undefined) await requireDb().from("messages").update({ voice_seconds: seconds }).eq("id", id);
}

/** The most recent messages, oldest first. */
export async function recentMessages(limit: number): Promise<StoredMessage[]> {
  const { data, error } = await requireDb()
    .from("messages")
    .select()
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`recentMessages: ${error.message}`);
  return (data as StoredMessage[]).reverse();
}
