import { connection } from "next/server";
import { Gate } from "@/components/app/gate";
import { TonyApp } from "@/components/app/tony-app";
import { loadAppState } from "@/lib/app-state";
import { getBot } from "@/lib/bot";
import { hasSession } from "@/lib/session";

export default async function Home({ searchParams }: { searchParams: Promise<{ login?: string; tab?: string; plan?: string; watch?: string; open?: string }> }) {
  await connection();

  if (await hasSession()) {
    const params = await searchParams;
    return <TonyApp initial={await loadAppState()} initialTab={params.tab} initialPlan={params.plan} initialWatch={params.watch} initialOpen={params.open} />;
  }

  // Signed out: say only what a stranger may know, which is how to ask Tony for a key.
  let botUsername: string | null = null;
  const bot = getBot();
  if (bot) {
    try {
      await bot.init();
      botUsername = bot.botInfo.username;
    } catch {
      botUsername = null;
    }
  }
  return <Gate botUsername={botUsername} expired={(await searchParams).login === "expired"} />;
}
