import type { ScoringConfig } from "./scoring";
import type { Schedule } from "./time";

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN ?? "",
  appSecret: process.env.WHATSAPP_APP_SECRET ?? "",
  webhookToken: process.env.WEBHOOK_TOKEN ?? "",
  cronSecret: process.env.CRON_SECRET ?? "",
  reportTimezone: process.env.REPORT_TIMEZONE ?? "Africa/Casablanca",
  appUrl: process.env.APP_URL ?? "http://localhost:3000",
  managerEmails: (process.env.MANAGER_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  emailAgentsWithNoChats: process.env.EMAIL_AGENTS_WITH_NO_CHATS === "true",
  remindersEnabled: process.env.REMINDERS_ENABLED !== "false",
  reminderAfterMinutes: num(process.env.REMINDER_AFTER_MINUTES, 15),
  scoring: {
    targetMinutes: num(process.env.TARGET_REPLY_MINUTES, 5),
    slaMinutes: num(process.env.SLA_MINUTES, 15),
    zeroPointMinutes: num(process.env.ZERO_POINT_MINUTES, 60),
  } satisfies ScoringConfig,
};

export function scheduleOf(agent: { timezone: string; workDays: string; workStart: string; workEnd: string }): Schedule {
  return {
    timezone: agent.timezone,
    workDays: agent.workDays.split(",").map((d) => Number(d.trim())).filter((d) => d >= 0 && d <= 6),
    workStart: agent.workStart,
    workEnd: agent.workEnd,
  };
}
