import type { NextRequest } from "next/server";
import { config } from "./config";

/** Cron endpoints accept "Authorization: Bearer <CRON_SECRET>" (what Vercel Cron sends). */
export function isCronAuthorized(req: NextRequest): boolean {
  if (!config.cronSecret) return false;
  return req.headers.get("authorization") === `Bearer ${config.cronSecret}`;
}
