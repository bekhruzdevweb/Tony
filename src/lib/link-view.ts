/**
 * Links as he sees them (19 Dec: "horrible link design … I cannot tap the link, and go to YouTube"): which video a
 * link is, where it starts, what site it is, and a task's notes without the bare links that now show as cards.
 * Pure: used by the app and by the bot.
 */

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const trimEnd = (url: string) => url.replace(/[).,!?;:»”’]+$/, "");

/** Every link in a text, once each, in order. */
export function linksOf(text: string | null | undefined): string[] {
  return [...new Set([...(text ?? "").matchAll(URL_PATTERN)].map((match) => trimEnd(match[0])))];
}

const videoId = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : undefined);

/** A YouTube video's id ("watch?v=", youtu.be, Shorts, live, embed), or undefined for any other link. */
export function youtubeId(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^(www\.|m\.|music\.)/, "");
    if (host === "youtu.be") return videoId(parsed.pathname.slice(1).split("/")[0]);
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (parsed.pathname === "/watch") return videoId(parsed.searchParams.get("v"));
      const path = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(parsed.pathname);
      if (path) return videoId(path[2]);
    }
  } catch {
    // Not a link at all.
  }
  return undefined;
}

/** Where a video link asks to start ("t=90", "t=1h2m3s", "start=30"), in seconds. */
export function startSecond(url: string): number {
  try {
    const parsed = new URL(url);
    const raw = parsed.searchParams.get("t") ?? parsed.searchParams.get("start") ?? "";
    if (/^\d+s?$/.test(raw)) return Number(raw.replace("s", ""));
    const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
    return parts ? Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** The site's name as he knows it: "YouTube", "Instagram", "Telegram", or the address without "www.". */
export function siteName(url: string): string {
  if (youtubeId(url) || /youtu\.?be/i.test(url)) return "YouTube";
  if (/instagram\.com/i.test(url)) return "Instagram";
  if (/t\.me\//i.test(url)) return "Telegram";
  if (/tiktok\.com/i.test(url)) return "TikTok";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A task's notes without the lines that are only a link (those show as cards), and without Tony's quote label. */
export function notesWithoutLinks(notes: string | null | undefined): string {
  return (notes ?? "")
    .split("\n")
    .filter((line) => line.replace(URL_PATTERN, "").trim() !== "")
    .map((line) => line.replace(/^From your message: /, ""))
    .join("\n")
    .trim();
}

/** What a list row shows under its title for its notes' first line: a bare link becomes "▶ YouTube video". */
export function rowNote(line: string | undefined): string | undefined {
  if (!line?.trim()) return undefined;
  const links = linksOf(line);
  if (links.length === 1 && line.replace(URL_PATTERN, "").trim() === "") {
    const url = links[0];
    if (youtubeId(url)) return "▶ YouTube video";
    if (/instagram\.com\/reel/i.test(url)) return "▶ Instagram reel";
    return `🔗 ${siteName(url)}`;
  }
  return line.replace(/^From your message: /, "");
}

/** "4:12:30" or "12:40" for a number of seconds. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}
