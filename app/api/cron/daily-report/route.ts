import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/auth";
import { runDailyReport, yesterday } from "@/lib/report";
import { addDays } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Run once a day (see vercel.json). Optional: ?date=YYYY-MM-DD to rebuild a day, &email=false to skip emails.
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return new NextResponse("Unauthorized", { status: 401 });

  const p = req.nextUrl.searchParams;
  const date = p.get("date") ?? yesterday();
  const sendEmails = p.get("email") !== "false";

  const report = await runDailyReport({ date, sendEmails });

  // Re-score the day before without emailing: chats that were still "pending"
  // at the last run (e.g. received just before closing) now get their final status.
  if (!p.get("date")) await runDailyReport({ date: addDays(date, -1), sendEmails: false });

  return NextResponse.json(report);
}
