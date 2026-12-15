import "server-only";
import type { Bot } from "grammy";

export const COMMANDS = [
  { command: "today", description: "Re-send and pin the Today checklist" },
  { command: "tomorrow", description: "Tomorrow's plan" },
  { command: "week", description: "Plan your week with me, one task at a time" },
  { command: "review", description: "Talk the past week over with me" },
  { command: "plan", description: "Let Tony plan the day (or: /plan week)" },
  { command: "inbox", description: "Tasks without a date" },
  { command: "app", description: "Open the app, or get a key for it" },
  { command: "prayer", description: "Prayer times: /prayer on, off, hanafi or standard" },
  { command: "location", description: "Where prayer times are for (e.g. /location Xonqa tumani)" },
  { command: "voice", description: "When I speak: /voice on, off or auto" },
  { command: "routine", description: "Your routine: the hours I use to choose times" },
  { command: "undo", description: "The last 10 changes to your tasks, to undo with a tap" },
  { command: "memory", description: "What I remember about you, to forget with a tap" },
  { command: "rules", description: "Your rules (\"when X, do Y\"), to remove with a tap" },
  { command: "library", description: "Everything you saved: links, videos, photos" },
  { command: "freetime", description: "Your 🌙 Free Time list" },
  { command: "level", description: "Your level, your categories and today's points" },
  { command: "habits", description: "Your habits this week, and your plans' progress" },
  { command: "backup", description: "Today's backup of your tasks, memory and library" },
  { command: "clean", description: "Clear the chat (keeps the pinned list)" },
  { command: "help", description: "What Tony can do" },
  { command: "ping", description: "Check that Tony is awake" },
];

export const HELP = [
  "At your service, sir. Tell me in your own words, typed or spoken:",
  "• \"Remind me to work out at 6 pm\" becomes a task with a reminder.",
  "• \"Buy a notebook\" goes to the inbox until you give it a date.",
  "• \"Move the slides to tomorrow at 9\", \"I've done the reading\", \"drop the notebook\".",
  "• \"What's left today?\"",
  "• \"I work out in the evenings\" and I shall remember it.",
  "• \"I teach Mon–Fri 14:00–18:00\", \"content 10–12\": your routine (/routine), which I use for every time I choose.",
  "• \"Remind me if I don't check it for 2 days\": a check-in if a task sits untouched.",
  "• \"In my free time, watch this\": your 🌙 Free Time list (/freetime); \"I'm free\" and I suggest one.",
  "• \"Make reading a daily habit at 21:00\": a habit, with its streak (/habits). \"#content\" tags a task; \"show my content tasks\".",
  "• \"When I'm not motivated to work out, send me this video\": a rule (/rules).",
  "• Send several things together (a photo, a link, a voice note): I take them as one request.",
  "• 👎 on any of my messages: I note it as a mistake and learn from it.",
  "Reply to one of my reminders and I know which task you mean.",
  "Forward me a post or send a photo and I shall read it and offer to make it a task.",
  "",
  "• \"Plan my day\", \"plan the week\", \"schedule them yourself\": I propose times and you tap Apply.",
  "",
  "• \"Spent 45k on taxi\": your spending, logged. /level: your level, categories and today's points.",
  "",
  "/today (or /list)  /tomorrow  /plan  /inbox  /freetime  /habits  /level  /rules  /routine  /undo  /memory  /backup  /prayer  /voice  /clean  /app  /help  /ping",
].join("\n");

/** What Telegram should send Tony: messages, button taps, votes in his polls, and his 👎 reactions (phase e). */
export const ALLOWED_UPDATES = ["message", "callback_query", "poll_answer", "message_reaction"] as const;

/**
 * The bot's command list, its Menu button and its webhook. With an https
 * address the Menu button opens the app inside Telegram (the Mini App), and
 * with the webhook secret the webhook is pointed at that address too, which
 * is how a new kind of update (poll votes) gets switched on.
 */
export async function connectTelegram(bot: Bot, appUrl: string | null | undefined, secret?: string): Promise<{ menuButton: boolean }> {
  await bot.api.setMyCommands(COMMANDS);
  if (!appUrl?.startsWith("https://")) return { menuButton: false };
  const base = appUrl.replace(/\/+$/, "");
  if (secret) {
    await bot.api.setWebhook(`${base}/api/telegram/webhook`, { secret_token: secret, allowed_updates: [...ALLOWED_UPDATES] });
  }
  await bot.api.setChatMenuButton({ menu_button: { type: "web_app", text: "Tony", web_app: { url: base } } });
  return { menuButton: true };
}

/** Other names for /today. */
export const TODAY_ALIASES = ["checklist", "list"];

/** Every command Tony answers, including the ones kept out of the menu. */
// /bed and /up (the game's sleep taps, typed) are answered but kept out of the menu: the buttons do the job.
const KNOWN_COMMANDS = [...COMMANDS.map((entry) => entry.command), ...TODAY_ALIASES, "start", "test", "bed", "up"];

/** The command a message starts with ("today" for "/today@TonyBot now"), if Tony knows it. */
export function knownCommand(text: string | undefined): string | undefined {
  const match = /^\/([a-z_]+)(?:@\w+)?(?:\s|$)/i.exec(text ?? "");
  const command = match?.[1].toLowerCase();
  return command && KNOWN_COMMANDS.includes(command) ? command : undefined;
}

/** Edit distance: how many single-letter changes turn one word into the other. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let x = 1; x <= a.length; x++) {
    let previous = row[0];
    row[0] = x;
    for (let y = 1; y <= b.length; y++) {
      const kept = row[y];
      row[y] = Math.min(row[y] + 1, row[y - 1] + 1, previous + (a[x - 1] === b[y - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length];
}

/**
 * The command he most likely meant by a mistyped one ("/tody" gives
 * "today"), or undefined when nothing is close enough to be worth guessing.
 */
export function closestCommand(typed: string): string | undefined {
  const word = typed.trim().replace(/^\//, "").split(/[\s@]/)[0].toLowerCase();
  if (!word) return undefined;
  let best: { command: string; score: number } | undefined;
  for (const command of KNOWN_COMMANDS) {
    // A typed beginning ("/tom") counts as close; otherwise allow about one slip per three letters.
    // Two neighbouring letters swapped ("/hlep") is one slip, not two.
    const swapped = word.length === command.length && [...word].some((_, n) => n + 1 < word.length && word.slice(0, n) + word[n + 1] + word[n] + word.slice(n + 2) === command);
    const score = command.startsWith(word) && word.length >= 2 ? 0.5 : swapped ? 1 : distance(word, command);
    if (score <= Math.max(1, Math.floor(command.length / 3)) && (!best || score < best.score)) best = { command, score };
  }
  return best?.command;
}
