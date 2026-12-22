import DashboardView, { type AgentRow, type DashboardData, type WaitingRow } from "@/components/DashboardView";
import { prisma } from "@/lib/db";
import { config } from "@/lib/config";
import { combine, type DayMetrics } from "@/lib/scoring";
import { computeAgentDay, toDetail, waitingNow, yesterday } from "@/lib/report";
import type { ChatDetail } from "@/lib/email-templates";
import { addDays, localDateString } from "@/lib/time";

export const dynamic = "force-dynamic";

const TREND_DAYS = 7;

function metricsFromReport(r: {
  requests: number; scored: number; onTime: number; late: number; unanswered: number; pending: number;
  medianReplySeconds: number | null; avgReplySeconds: number | null; responseScore: number | null; availabilityScore: number | null;
}): DayMetrics {
  const { requests, scored, onTime, late, unanswered, pending, medianReplySeconds, avgReplySeconds, responseScore, availabilityScore } = r;
  return { requests, scored, onTime, late, unanswered, pending, medianReplySeconds, avgReplySeconds, responseScore, availabilityScore };
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const params = await searchParams;
  const tz = config.reportTimezone;
  const today = localDateString(new Date(), tz);
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) && params.date <= today ? params.date : yesterday(tz);
  const trendDates = Array.from({ length: TREND_DAYS }, (_, i) => addDays(date, i - (TREND_DAYS - 1)));

  const agents = await prisma.agent.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  const reports = await prisma.dailyReport.findMany({ where: { date: { in: trendDates } } });

  const rows: AgentRow[] = [];
  const attention: WaitingRow[] = [];
  const waiting: WaitingRow[] = [];

  for (const agent of agents) {
    const mine = reports.filter((r) => r.agentId === agent.id);
    const stored = mine.find((r) => r.date === date);

    // Today (or a day the cron has not reached yet) is computed live.
    let metrics: DayMetrics | null = null;
    let details: ChatDetail[] = [];
    if (stored && date !== today) {
      metrics = metricsFromReport(stored);
      details = stored.details as unknown as ChatDetail[];
    } else {
      const live = await computeAgentDay(agent, date);
      metrics = live.metrics;
      details = live.requests.filter((r) => r.status !== "on_time").map(toDetail);
    }

    rows.push({
      id: agent.id,
      name: agent.name,
      displayPhone: agent.displayPhone,
      metrics,
      emailedAt: stored?.emailedAt?.toISOString() ?? null,
      trend: trendDates.map((d) => (d === date ? metrics?.responseScore ?? null : mine.find((r) => r.date === d)?.responseScore ?? null)),
    });

    for (const c of details) if (c.status === "late" || c.status === "unanswered") attention.push({ ...c, agentName: agent.name });
    for (const r of await waitingNow(agent)) waiting.push({ ...toDetail(r), agentName: agent.name });
  }

  attention.sort((a, b) => b.waitSeconds - a.waitSeconds);
  waiting.sort((a, b) => b.waitSeconds - a.waitSeconds);

  const data: DashboardData = {
    date,
    prevDate: addDays(date, -1),
    nextDate: date < today ? addDays(date, 1) : null,
    timezone: tz,
    slaMinutes: config.scoring.slaMinutes,
    trendDates,
    team: combine(rows.map((r) => r.metrics).filter((m): m is DayMetrics => !!m)),
    agents: rows,
    attention,
    waiting,
  };

  return <DashboardView data={data} />;
}
