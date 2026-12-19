"use client";

import { useEffect, useRef, useState } from "react";
import { clock, siteName, startSecond, youtubeId } from "@/lib/link-view";
import { openOutside } from "./telegram";

/**
 * Links in the app as cards (19 Dec: "I cannot tap the link, and go to YouTube. That would be better if it's like,
 * there's a link and even a ready-made video version of it, I can watch in the Tony Mini app"): a YouTube video
 * plays right here and carries on where he stopped; any other link opens with one tap.
 */

type Info = { title?: string; author?: string };
const infos = new Map<string, Promise<Info>>();

/** The video's title and channel, from YouTube's oEmbed (no key; it answers the app's own address). */
function videoInfo(url: string): Promise<Info> {
  let found = infos.get(url);
  if (!found) {
    found = fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`)
      .then((response) => (response.ok ? response.json() : {}))
      .then((body: { title?: string; author_name?: string }) => ({ title: body.title, author: body.author_name }))
      .catch(() => ({}));
    infos.set(url, found);
  }
  return found;
}

/** Where he stopped in a video, and its length once known: kept on this phone only. */
type Spot = { at: number; length?: number };
const spotKey = (id: string) => `tony:video:${id}`;
function savedSpot(id: string): Spot | undefined {
  try {
    const raw = window.localStorage.getItem(spotKey(id));
    return raw ? (JSON.parse(raw) as Spot) : undefined;
  } catch {
    return undefined;
  }
}
function saveSpot(id: string, spot: Spot) {
  try {
    window.localStorage.setItem(spotKey(id), JSON.stringify(spot));
  } catch {
    // Private mode or full storage: the video simply starts from the beginning next time.
  }
}

type Player = { getCurrentTime(): number; getDuration(): number; destroy(): void };
type YouTubeApi = { Player: new (element: HTMLElement, options: Record<string, unknown>) => Player };
declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/** YouTube's player script, loaded once, the first time a video is played. */
let api: Promise<YouTubeApi> | undefined;
function youtubeApi(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise((resolve) => {
    const before = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      before?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    document.head.appendChild(script);
  });
  return api;
}

/** The player, inside the app. Every few seconds, and when it closes, it notes where he is. */
function YouTubePlayer({ id, start, onSpot }: { id: string; start: number; onSpot: (spot: Spot) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let player: Player | undefined;
    let closed = false;
    const note = () => {
      try {
        const at = player?.getCurrentTime();
        const length = player?.getDuration();
        if (typeof at === "number" && at > 0) {
          const spot = { at, ...(length ? { length } : {}) };
          saveSpot(id, spot);
          onSpot(spot);
        }
      } catch {
        // The player is not ready yet.
      }
    };
    const timer = setInterval(note, 5000);
    void youtubeApi().then((yt) => {
      if (closed || !holder.current) return;
      player = new yt.Player(holder.current, {
        videoId: id,
        host: "https://www.youtube-nocookie.com",
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, start: Math.floor(start) },
      });
    });
    return () => {
      closed = true;
      clearInterval(timer);
      note();
      try {
        player?.destroy();
      } catch {
        // Already gone.
      }
    };
  }, [id, start, onSpot]);
  return (
    <div className="aspect-video w-full bg-black">
      <div ref={holder} className="size-full" />
    </div>
  );
}

const arrow = (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 17 17 7M9 7h8v8" />
  </svg>
);
const triangle = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
    <path d="M7 4.5v15l13-7.5z" />
  </svg>
);

/** Where he stopped, worth carrying on from: past the first ten seconds and not at the very end. */
const resumeFrom = (spot: Spot | undefined) => (spot && spot.at > 10 && (!spot.length || spot.at < spot.length - 15) ? spot.at : 0);
/** Where playing starts: a little before where he stopped, else where the link says. */
const startFrom = (spot: Spot | undefined, url: string) => (resumeFrom(spot) ? Math.max(0, resumeFrom(spot) - 3) : startSecond(url));

/** A YouTube link as a card: its picture, title and channel; Watch here plays it in the app. */
export function VideoCard({ url, autoPlay = false }: { url: string; autoPlay?: boolean }) {
  const id = youtubeId(url)!;
  const [info, setInfo] = useState<Info>({});
  // Where the player started, fixed while it plays (undefined: not playing).
  const [playAt, setPlayAt] = useState<number | undefined>();
  const [spot, setSpot] = useState<Spot | undefined>();
  useEffect(() => {
    let live = true;
    void videoInfo(url).then((found) => live && setInfo(found));
    const timer = setTimeout(() => {
      if (!live) return;
      const saved = savedSpot(id);
      setSpot(saved);
      if (autoPlay) setPlayAt(startFrom(saved, url));
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url, id, autoPlay]);
  const playing = playAt !== undefined;
  const resumeAt = resumeFrom(spot);
  const play = () => setPlayAt(startFrom(spot, url));
  return (
    <div className="overflow-hidden rounded-card bg-background ring-1 ring-hairline" style={{ boxShadow: "var(--shadow-card)" }}>
      {playing ? (
        <YouTubePlayer id={id} start={playAt} onSpot={setSpot} />
      ) : (
        <button type="button" onClick={play} aria-label={`Play ${info.title ?? "the video"}`} className="relative block aspect-video w-full overflow-hidden bg-black">
          {/* YouTube's own picture of the video. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" className="size-full object-cover" loading="lazy" />
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-15 place-items-center rounded-full bg-white/95 text-black shadow-lg">{triangle("ml-1 size-7")}</span>
          </span>
          {spot?.length ? <span className="absolute right-2.5 bottom-2.5 rounded-md bg-black/75 px-1.5 py-0.5 text-caption font-medium text-white">{clock(spot.length)}</span> : null}
          {resumeAt > 0 && spot?.length ? (
            <span className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
              <span className="block h-1 bg-[#ff0033]" style={{ width: `${Math.min(100, (resumeAt / spot.length) * 100)}%` }} />
            </span>
          ) : null}
        </button>
      )}
      <div className="px-3.5 pt-3 pb-3.5">
        <p className="line-clamp-2 text-body leading-snug font-semibold">{info.title ?? "YouTube video"}</p>
        <p className="mt-0.5 text-sub text-secondary">{info.author ? `${info.author} · YouTube` : "YouTube"}</p>
        {playing ? (
          <p className="mt-2.5 rounded-[10px] bg-primary-soft px-3 py-2 text-sub text-primary-ink">
            {spot && spot.at > 10 ? `Close it any time: next time it carries on from ${clock(spot.at)}.` : "Close it any time: next time it carries on where you stopped."}
          </p>
        ) : (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={play} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary text-sub font-semibold text-white">
              {triangle("size-4")}
              {resumeAt > 0 ? `Carry on · ${clock(resumeAt)}` : "Watch here"}
            </button>
            <button type="button" onClick={() => openOutside(url)} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-surface text-sub font-semibold text-ink">
              Open YouTube
              {arrow}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Any other link: its site and address, one tap to open. */
export function LinkRow({ url }: { url: string }) {
  let shown = url;
  try {
    const parsed = new URL(url);
    shown = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    // Shown as written.
  }
  return (
    <button type="button" onClick={() => openOutside(url)} className="flex w-full items-center gap-3 rounded-card bg-surface px-3.5 py-3 text-left">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-background text-primary ring-1 ring-hairline" aria-hidden>
        🔗
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium">{siteName(url)}</span>
        <span className="block truncate text-caption text-secondary">{shown}</span>
      </span>
      <span className="text-secondary">{arrow}</span>
    </button>
  );
}

/** Every link in a task's notes, as cards: videos first as they came, then the others. */
export function LinkCards({ links }: { links: string[] }) {
  if (links.length === 0) return null;
  return (
    <div className="space-y-2.5">
      {links.map((url) => (youtubeId(url) ? <VideoCard key={url} url={url} /> : <LinkRow key={url} url={url} />))}
    </div>
  );
}

/** A video opened from Telegram's "▶️ Watch in Tony": the card in a sheet over the app, playing at once. */
export function VideoSheet({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 md:items-center md:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Video" onClick={(event) => event.stopPropagation()} className="sheet-up safe-bottom w-full max-w-md rounded-t-sheet bg-background px-4 pt-3 pb-5 shadow-2xl md:max-w-xl md:rounded-xl">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full text-secondary">
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
          <span className="text-sub font-semibold">Video</span>
          <span className="size-11" />
        </div>
        <VideoCard url={url} autoPlay />
      </div>
    </div>
  );
}
