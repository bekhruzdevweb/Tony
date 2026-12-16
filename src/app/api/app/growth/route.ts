import { growthFor } from "@/lib/game";
import { mondayOf } from "@/lib/game-rules";
import { hasSession } from "@/lib/session";
import { localDate } from "@/lib/time";

/**
 * Growth (Tony 2.0, phase 3): one week of the game, read when the tab opens or he moves between weeks, so the
 * app's state (polled every few seconds) stays small. `?week=` is any day of the week wanted; today's by default.
 */
export async function GET(request: Request) {
  if (!(await hasSession())) return Response.json({ ok: false, error: "Signed out" }, { status: 401 });
  const asked = new URL(request.url).searchParams.get("week") ?? "";
  const monday = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : localDate(new Date()));
  try {
    return Response.json({ ok: true, growth: await growthFor(monday) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Growth failed:", error);
    return Response.json({ ok: false, error: "Could not load the week" }, { status: 500 });
  }
}
