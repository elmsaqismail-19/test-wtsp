// Pure scoring logic: turns a list of WhatsApp messages into customer
// "requests" and scores how fast each agent answered them.

import { businessSeconds, type Schedule } from "./time";

export type ChatMessage = {
  customer: string; // customer WhatsApp number (digits only)
  direction: "in" | "out";
  timestamp: Date;
  customerName?: string | null;
};

/** A customer request: the first unanswered message from a customer, until the agent replies. */
export type RawRequest = {
  customer: string;
  customerName: string | null;
  receivedAt: Date;
  repliedAt: Date | null;
  messageCount: number; // customer messages sent before the reply
};

export type RequestStatus = "on_time" | "late" | "unanswered" | "pending";

export type ScoredRequest = RawRequest & {
  status: RequestStatus;
  waitSeconds: number; // counted in working time only
  points: number | null; // 0–100, null while pending
};

export type ScoringConfig = {
  targetMinutes: number; // reply within this → 100 points
  slaMinutes: number; // reply within this → counts as "on time" (availability)
  zeroPointMinutes: number; // reply after this → 0 points
};

export const DEFAULT_SCORING: ScoringConfig = {
  targetMinutes: 5,
  slaMinutes: 15,
  zeroPointMinutes: 60,
};

export type DayMetrics = {
  requests: number; // all requests received that day
  scored: number; // excludes "pending"
  onTime: number;
  late: number;
  unanswered: number;
  pending: number;
  medianReplySeconds: number | null;
  avgReplySeconds: number | null;
  responseScore: number | null; // 0–100, speed-weighted
  availabilityScore: number | null; // % of requests answered within the SLA
};

/**
 * Groups messages into requests. Messages must belong to one agent.
 * A burst of customer messages counts as one request; it closes at the agent's next reply.
 */
export function buildRequests(messages: ChatMessage[]): RawRequest[] {
  const sorted = [...messages].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const open = new Map<string, RawRequest>();
  const names = new Map<string, string>();
  const out: RawRequest[] = [];

  for (const m of sorted) {
    if (m.customerName) names.set(m.customer, m.customerName);
    const current = open.get(m.customer);
    if (m.direction === "in") {
      if (current) {
        current.messageCount += 1;
      } else {
        const req: RawRequest = {
          customer: m.customer,
          customerName: names.get(m.customer) ?? null,
          receivedAt: m.timestamp,
          repliedAt: null,
          messageCount: 1,
        };
        open.set(m.customer, req);
        out.push(req);
      }
    } else if (current) {
      current.repliedAt = m.timestamp;
      open.delete(m.customer);
    }
  }
  for (const r of out) r.customerName = r.customerName ?? names.get(r.customer) ?? null;
  return out;
}

export function pointsFor(waitSeconds: number, cfg: ScoringConfig): number {
  const min = waitSeconds / 60;
  if (min <= cfg.targetMinutes) return 100;
  if (min >= cfg.zeroPointMinutes) return 0;
  const span = cfg.zeroPointMinutes - cfg.targetMinutes;
  return Math.round(100 * (1 - (min - cfg.targetMinutes) / span));
}

export function scoreRequests(
  requests: RawRequest[],
  schedule: Schedule,
  now: Date,
  cfg: ScoringConfig = DEFAULT_SCORING,
): ScoredRequest[] {
  return requests.map((r) => {
    const end = r.repliedAt ?? now;
    const waitSeconds = businessSeconds(r.receivedAt, end, schedule);
    const slaSeconds = cfg.slaMinutes * 60;
    if (r.repliedAt) {
      return {
        ...r,
        waitSeconds,
        status: waitSeconds <= slaSeconds ? "on_time" : "late",
        points: pointsFor(waitSeconds, cfg),
      };
    }
    // No reply yet: only counts against the agent once the SLA has run out in working time.
    if (waitSeconds < slaSeconds) return { ...r, waitSeconds, status: "pending", points: null };
    return { ...r, waitSeconds, status: "unanswered", points: 0 };
  });
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function summarize(requests: ScoredRequest[]): DayMetrics {
  const scored = requests.filter((r) => r.status !== "pending");
  const replied = requests.filter((r) => r.repliedAt);
  const waits = replied.map((r) => r.waitSeconds);
  const count = (s: RequestStatus) => requests.filter((r) => r.status === s).length;
  const onTime = count("on_time");

  return {
    requests: requests.length,
    scored: scored.length,
    onTime,
    late: count("late"),
    unanswered: count("unanswered"),
    pending: count("pending"),
    medianReplySeconds: median(waits),
    avgReplySeconds: waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : null,
    responseScore: scored.length
      ? Math.round(scored.reduce((a, r) => a + (r.points ?? 0), 0) / scored.length)
      : null,
    availabilityScore: scored.length ? Math.round((100 * onTime) / scored.length) : null,
  };
}

/** Combines several agents' day metrics into a team total. */
export function combine(all: DayMetrics[]): DayMetrics {
  const sum = (k: keyof DayMetrics) => all.reduce((a, m) => a + ((m[k] as number | null) ?? 0), 0);
  const scored = sum("scored");
  const weighted = all.reduce((a, m) => a + (m.responseScore ?? 0) * m.scored, 0);
  const replied = all.reduce((a, m) => a + m.onTime + m.late, 0);
  const weightedAvg = all.reduce((a, m) => a + (m.avgReplySeconds ?? 0) * (m.onTime + m.late), 0);
  const medians = all.filter((m) => m.medianReplySeconds != null).map((m) => m.medianReplySeconds!);
  return {
    requests: sum("requests"),
    scored,
    onTime: sum("onTime"),
    late: sum("late"),
    unanswered: sum("unanswered"),
    pending: sum("pending"),
    medianReplySeconds: median(medians), // median of agent medians
    avgReplySeconds: replied ? weightedAvg / replied : null,
    responseScore: scored ? Math.round(weighted / scored) : null,
    availabilityScore: scored ? Math.round((100 * sum("onTime")) / scored) : null,
  };
}

export function scoreLabel(score: number | null): "Good" | "Needs work" | "Poor" | "No data" {
  if (score == null) return "No data";
  if (score >= 80) return "Good";
  if (score >= 60) return "Needs work";
  return "Poor";
}
