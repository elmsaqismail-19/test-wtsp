import type { Agent, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { config, scheduleOf } from "./config";
import { buildRequests, combine, scoreRequests, summarize, type ChatMessage, type DayMetrics } from "./scoring";
import { addDays, localDateString, startOfLocalDay } from "./time";
import { agentDailyEmail, managerDailyEmail, waitingReminderEmail } from "./email-templates";
import { toDetail } from "./report-helpers";

export { toDetail };
import { sendEmail } from "./email";

const LOOKBACK_MS = 7 * 86_400_000; // to see requests still open from earlier days

async function loadMessages(agentId: string, from: Date, to: Date): Promise<ChatMessage[]> {
  const rows = await prisma.message.findMany({
    where: { agentId, timestamp: { gte: from, lte: to } },
    orderBy: { timestamp: "asc" },
    select: { customer: true, customerName: true, direction: true, timestamp: true },
  });
  return rows.map((r) => ({ ...r, direction: r.direction === "in" ? "in" : "out" }));
}

/** Scores every request an agent received on `date` (agent's local day). */
export async function computeAgentDay(agent: Agent, date: string, now = new Date()) {
  const schedule = scheduleOf(agent);
  const dayStart = startOfLocalDay(date, agent.timezone);
  const dayEnd = startOfLocalDay(addDays(date, 1), agent.timezone);
  const messages = await loadMessages(agent.id, new Date(dayStart.getTime() - LOOKBACK_MS), now);
  const requests = buildRequests(messages).filter((r) => r.receivedAt >= dayStart && r.receivedAt < dayEnd);
  const scored = scoreRequests(requests, schedule, now, config.scoring);
  return { metrics: summarize(scored), requests: scored };
}

/** Requests that have not been answered yet, across the last 7 days. */
export async function waitingNow(agent: Agent, now = new Date()) {
  const messages = await loadMessages(agent.id, new Date(now.getTime() - LOOKBACK_MS), now);
  const open = buildRequests(messages).filter((r) => !r.repliedAt);
  return scoreRequests(open, scheduleOf(agent), now, config.scoring);
}

export function yesterday(tz = config.reportTimezone, now = new Date()): string {
  return addDays(localDateString(now, tz), -1);
}

export async function runDailyReport(opts: { date?: string; sendEmails?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const date = opts.date ?? yesterday(config.reportTimezone, now);
  const sendEmails = opts.sendEmails ?? true;
  const dashboardUrl = `${config.appUrl}/dashboard?date=${date}`;
  const agents = await prisma.agent.findMany({ where: { active: true }, orderBy: { name: "asc" } });

  const results: { agent: Agent; metrics: DayMetrics; emailed: boolean }[] = [];
  for (const agent of agents) {
    const { metrics, requests } = await computeAgentDay(agent, date, now);
    const details = requests.filter((r) => r.status !== "on_time").map(toDetail);

    const data = { ...metrics, details: details as unknown as Prisma.InputJsonValue };
    await prisma.dailyReport.upsert({
      where: { agentId_date: { agentId: agent.id, date } },
      create: { agentId: agent.id, date, ...data },
      update: data,
    });

    let emailed = false;
    if (sendEmails && agent.email && (metrics.requests > 0 || config.emailAgentsWithNoChats)) {
      try {
        emailed = await sendEmail(agent.email, agentDailyEmail({
          agentName: agent.name,
          date,
          timezone: agent.timezone,
          metrics,
          chats: details,
          slaMinutes: config.scoring.slaMinutes,
          dashboardUrl,
        }));
        if (emailed) {
          await prisma.dailyReport.update({ where: { agentId_date: { agentId: agent.id, date } }, data: { emailedAt: new Date() } });
        }
      } catch (err) {
        console.error(`[report] email to ${agent.email} failed`, err);
      }
    }
    results.push({ agent, metrics, emailed });
  }

  const team = combine(results.map((r) => r.metrics));
  if (sendEmails && config.managerEmails.length) {
    try {
      await sendEmail(config.managerEmails, managerDailyEmail({
        date,
        team,
        agents: results.map((r) => ({ name: r.agent.name, metrics: r.metrics })),
        dashboardUrl,
      }));
    } catch (err) {
      console.error("[report] manager email failed", err);
    }
  }

  return {
    date,
    team,
    agents: results.map((r) => ({ name: r.agent.name, emailed: r.emailed, ...r.metrics })),
  };
}

/** Emails agents about customers who have waited longer than REMINDER_AFTER_MINUTES of working time. */
export async function sendWaitingReminders(now = new Date()) {
  const agents = await prisma.agent.findMany({ where: { active: true } });
  let sent = 0;
  for (const agent of agents) {
    const overdue = (await waitingNow(agent, now)).filter((r) => r.waitSeconds >= config.reminderAfterMinutes * 60);
    if (!overdue.length || !agent.email) continue;

    const already = await prisma.reminder.findMany({
      where: { agentId: agent.id, receivedAt: { in: overdue.map((r) => r.receivedAt) } },
    });
    const key = (c: string, d: Date) => `${c}|${d.getTime()}`;
    const done = new Set(already.map((r) => key(r.customer, r.receivedAt)));
    const fresh = overdue.filter((r) => !done.has(key(r.customer, r.receivedAt)));
    if (!fresh.length) continue;

    try {
      const ok = await sendEmail(agent.email, waitingReminderEmail({ agentName: agent.name, chats: fresh.map(toDetail), timezone: agent.timezone }));
      if (ok) {
        await prisma.reminder.createMany({
          data: fresh.map((r) => ({ agentId: agent.id, customer: r.customer, receivedAt: r.receivedAt })),
          skipDuplicates: true,
        });
        sent += 1;
      }
    } catch (err) {
      console.error(`[reminders] email to ${agent.email} failed`, err);
    }
  }
  return { remindersSent: sent };
}
