/**
 * 19 Dec 05:25: "horrible link design … I cannot tap the link, and go to YouTube". Links as cards, a video played in
 * the app, and titles without raw codes: the library showed "&#xab;CLAUDE&#xbb;" and "Login &#x2022; Instagram".
 */
import { describe, expect, it } from "vitest";
import { titleFrom } from "../src/lib/brain/checks";
import { decodeEntities } from "../src/lib/html";
import { emptyTitle, itemLabel, type LibraryItem } from "../src/lib/library-rules";
import { clock, linksOf, notesWithoutLinks, rowNote, siteName, startSecond, youtubeId } from "../src/lib/link-view";

describe("titles without raw codes", () => {
  it("turns every HTML code back into its character", () => {
    expect(decodeEntities("&#xab;CLAUDE&#xbb;")).toBe("«CLAUDE»");
    expect(decodeEntities("Login &#x2022; Instagram")).toBe("Login • Instagram");
    expect(decodeEntities("&laquo;Tony&raquo; &amp; me &#8212; &quot;ok&quot;")).toBe("«Tony» & me — \"ok\"");
    expect(decodeEntities("Ben &amp Jerry &unknown;")).toBe("Ben &amp Jerry &unknown;");
  });

  it("a sign-in page or a bare site name is never a title", () => {
    expect(emptyTitle("Login • Instagram")).toBe(true);
    expect(emptyTitle("Login &#x2022; Instagram")).toBe(true);
    expect(emptyTitle("Instagram")).toBe(true);
    expect(emptyTitle("Five ways to teach grammar")).toBe(false);
    expect(titleFrom("<title>Login &#x2022; Instagram</title>", "https://www.instagram.com/reel/DfoBspQhNjO/")).toBe("Instagram reel");
    expect(titleFrom('<meta property="og:title" content="&#xab;CLAUDE&#xbb;">', "https://example.com/a")).toBe("«CLAUDE»");
  });

  it("titles saved before the fix are shown clean on the library's buttons", () => {
    const now = new Date("2026-12-19T00:30:00Z");
    const item = (title: string, url: string) => ({ source: "library", id: 1, kind: "link", title, url, created_at: "2026-12-16T10:00:00Z" }) as unknown as LibraryItem;
    expect(itemLabel(item("&#xab;CLAUDE&#xbb;", "https://t.me/channel/12"), now)).toBe("🔗 «CLAUDE» · Wed 16 Dec");
    expect(itemLabel(item("Login &#x2022; Instagram", "https://www.instagram.com/reel/DfoBspQhNjO/"), now)).toBe("▶️ Instagram reel · Wed 16 Dec");
  });
});

describe("links as cards", () => {
  it("knows a YouTube video in every shape of its link, and where it starts", () => {
    expect(youtubeId("https://youtu.be/SaiTtbRJwic")).toBe("SaiTtbRJwic");
    expect(youtubeId("https://www.youtube.com/watch?v=Ch4Sl0POBhU&t=90")).toBe("Ch4Sl0POBhU");
    expect(youtubeId("https://m.youtube.com/shorts/Ch4Sl0POBhU")).toBe("Ch4Sl0POBhU");
    expect(youtubeId("https://www.youtube.com/live/Ch4Sl0POBhU?si=x")).toBe("Ch4Sl0POBhU");
    expect(youtubeId("https://www.instagram.com/reel/DfoBspQhNjO/")).toBeUndefined();
    expect(youtubeId("https://www.youtube.com/@brock")).toBeUndefined();
    expect(startSecond("https://www.youtube.com/watch?v=Ch4Sl0POBhU&t=90")).toBe(90);
    expect(startSecond("https://youtu.be/SaiTtbRJwic?t=1h2m3s")).toBe(3723);
    expect(startSecond("https://youtu.be/SaiTtbRJwic")).toBe(0);
    expect(siteName("https://youtu.be/SaiTtbRJwic")).toBe("YouTube");
    expect(siteName("https://www.notion.so/page")).toBe("notion.so");
    expect(clock(15128)).toBe("4:12:08");
    expect(clock(760)).toBe("12:40");
  });

  it("a task's notes: the links as cards, the words as written, the row a short label", () => {
    const notes = "https://www.youtube.com/watch?v=Ch4Sl0POBhU\nFrom your message: watch it before Monday's reel (see https://example.com/plan).";
    expect(linksOf(notes)).toEqual(["https://www.youtube.com/watch?v=Ch4Sl0POBhU", "https://example.com/plan"]);
    expect(notesWithoutLinks(notes)).toBe("watch it before Monday's reel (see https://example.com/plan).");
    expect(rowNote("https://youtu.be/SaiTtbRJwic")).toBe("▶ YouTube video");
    expect(rowNote("https://www.instagram.com/reel/DfoBspQhNjO/")).toBe("▶ Instagram reel");
    expect(rowNote("https://www.notion.so/page")).toBe("🔗 notion.so");
    expect(rowNote("Bring the black notebook")).toBe("Bring the black notebook");
    expect(rowNote(undefined)).toBeUndefined();
  });
});
