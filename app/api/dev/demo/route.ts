import { NextRequest, NextResponse } from "next/server";
import { config } from "@/lib/config";
import { clearDemo, seedDemo } from "@/lib/demo";
import { runDailyReport, sendWaitingReminders, yesterday } from "@/lib/report";
import { addDays } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Testing helper, only active when DEMO_MODE=true. Open in the browser:
//   /api/dev/demo?key=<CRON_SECRET>&action=seed        create 4 demo agents with 7 days of chats
//   /api/dev/demo?key=<CRON_SECRET>&action=report      build every day's report (add &email=true to email yesterday's)
//   /api/dev/demo?key=<CRON_SECRET>&action=reminders   send "customer waiting" emails now
//   /api/dev/demo?key=<CRON_SECRET>&action=clear       delete all demo data
export async function GET(req: NextRequest) {
  if (process.env.DEMO_MODE !== "true") return new NextResponse("Not found", { status: 404 });
  const p = req.nextUrl.searchParams;
  if (!config.cronSecret || p.get("key") !== config.cronSecret) return new NextResponse("Unauthorized", { status: 401 });

  const action = p.get("action");
  try {
    if (action === "seed") {
      const email = process.env.DEMO_EMAIL || config.managerEmails[0];
      if (!email) return NextResponse.json({ error: "Set DEMO_EMAIL (or MANAGER_EMAILS) first" }, { status: 400 });
      const result = await seedDemo({ email, timezone: config.reportTimezone });
      // Store reports for the past days so the 7-day trend has data.
      const last = yesterday();
      for (let i = 6; i >= 0; i--) await runDailyReport({ date: addDays(last, -i), sendEmails: false });
      return NextResponse.json({ ok: true, ...result, next: `${config.appUrl}/dashboard` });
    }
    if (action === "report") {
      const email = p.get("email") === "true";
      return NextResponse.json(await runDailyReport({ date: p.get("date") ?? yesterday(), sendEmails: email }));
    }
    if (action === "reminders") return NextResponse.json(await sendWaitingReminders());
    if (action === "clear") return NextResponse.json({ ok: true, deleted: await clearDemo() });
    return NextResponse.json({ error: "action must be seed, report, reminders or clear" }, { status: 400 });
  } catch (err) {
    console.error("[demo]", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
