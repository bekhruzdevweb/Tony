/**
 * The five prayers by the names he uses (17 Dec: Tony marks one when told, and voice notes hear their names). Pure
 * rules: no database here.
 */

export const PRAYER_NAMES = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;
export type PrayerName = (typeof PRAYER_NAMES)[number];

/** Each prayer's other names: Uzbek (Latin and Cyrillic), Russian, and common spellings. */
const NAMES: [PrayerName, RegExp][] = [
  ["Fajr", /^(fajr|fajir|fadjr|subh|bomdod|bamdod|бомдод|фаджр|фajr|утренн\p{L}*)$/iu],
  ["Dhuhr", /^(dhuhr|zuhr|zohr|duhr|thuhr|peshin|пешин|зухр|зухур|обеденн\p{L}*)$/iu],
  ["Asr", /^(asr|asir|аср|аср\p{L}*)$/iu],
  ["Maghrib", /^(maghrib|magrib|shom|шом|магриб|вечерн\p{L}*)$/iu],
  ["Isha", /^(isha|ishaa|esha|xufton|hufton|xuftan|хуфтон|иша|ночн\p{L}*)$/iu],
];

/** "peshin", "Zuhr", "хуфтон" → the prayer's name as his list has it; undefined for anything else. */
export function prayerNamed(text: string): PrayerName | undefined {
  const word = text.trim().replace(/[.!,]+$/, "");
  return NAMES.find(([, pattern]) => pattern.test(word))?.[0];
}

/** The prayers his words name, once each, in order ("I prayed asr broo" → Asr; "peshin va asrni o'qidim" → Dhuhr, Asr). */
export function prayersIn(text: string | undefined): PrayerName[] {
  const words = (text ?? "").toLowerCase().match(/[\p{L}]+/gu) ?? [];
  // Uzbek endings ("asrni", "peshinni", "shomni") and Russian cases ("зухра") are read by their stem too.
  const named = words.map((word) => prayerNamed(word) ?? prayerNamed(word.replace(/(ni|ini|da|dan|ga|ning|а|у|ом)$/u, "")));
  return [...new Set(named.filter((name): name is PrayerName => name !== undefined))];
}

/**
 * Words the transcriber should know (17 Dec: his "Dhuhr" was heard as "Mai"): the prayers in Arabic and Uzbek, and
 * Tony's own words. Sent as the transcription prompt, which only steers spelling.
 */
export const VOICE_VOCABULARY = "Tony, Big 3, IELTS, Fajr, Dhuhr, Asr, Maghrib, Isha, Bomdod, Peshin, Shom, Xufton.";

/** The prompt read back instead of speech (a transcriber can do that on silence): nothing was said. */
export function vocabularyEcho(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const known = new Set(VOICE_VOCABULARY.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);
  return words.length > 0 && words.every((word) => known.has(word));
}
