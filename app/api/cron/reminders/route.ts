import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/auth";
import { config } from "@/lib/config";
import { sendWaitingReminders } from "@/lib/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Run every 5–15 minutes. Emails an agent once per chat that has waited too long.
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return new NextResponse("Unauthorized", { status: 401 });
  if (!config.remindersEnabled) return NextResponse.json({ skipped: "REMINDERS_ENABLED=false" });
  return NextResponse.json(await sendWaitingReminders());
}
