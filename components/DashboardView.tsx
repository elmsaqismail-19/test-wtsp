// Presentational dashboard: receives plain data, no database access.
import type { ReactNode } from "react";
import type { DayMetrics } from "@/lib/scoring";
import { scoreLabel } from "@/lib/scoring";
import type { ChatDetail } from "@/lib/email-templates";
import { formatDuration, localDateString, localTimeString } from "@/lib/time";

export type AgentRow = {
  id: string;
  name: string;
  displayPhone: string | null;
  metrics: DayMetrics | null;
  emailedAt: string | null;
  trend: (number | null)[]; // response score per day, oldest first
};

export type WaitingRow = ChatDetail & { agentName: string };

export type DashboardData = {
  date: string;
  prevDate: string;
  nextDate: string | null;
  timezone: string;
  slaMinutes: number;
  trendDates: string[];
  team: DayMetrics;
  agents: AgentRow[];
  attention: WaitingRow[]; // late or unanswered chats on the selected day
  waiting: WaitingRow[]; // live: not answered yet
};

const pct = (n: number | null | undefined) => (n == null ? "—" : `${n}%`);

function Status({ score }: { score: number | null }) {
  const label = scoreLabel(score);
  const cls = label === "Good" ? "good" : label === "Needs work" ? "warning" : label === "Poor" ? "critical" : "none";
  const icon = label === "Good" ? "✓" : label === "Needs work" ? "!" : label === "Poor" ? "✕" : "–";
  return (
    <span className={`status ${cls}`}>
      <span aria-hidden="true" className="status-icon">{icon}</span>
      {label}
    </span>
  );
}

function Meter({ value }: { value: number | null }) {
  return (
    <div className="meter-cell">
      <span className="meter-value">{value == null ? "—" : value}</span>
      <span className="meter" aria-hidden="true">
        <span className="meter-fill" style={{ width: `${value ?? 0}%` }} />
      </span>
    </div>
  );
}

function Sparkline({ values, dates }: { values: (number | null)[]; dates: string[] }) {
  const w = 96, h = 28, pad = 4;
  const step = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0;
  const pts = values.map((v, i) => (v == null ? null : { x: pad + i * step, y: pad + (1 - v / 100) * (h - pad * 2), v, d: dates[i] }));
  const segments: string[] = [];
  let current = "";
  for (const p of pts) {
    if (!p) { if (current) segments.push(current); current = ""; continue; }
    current += `${current ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }
  if (current) segments.push(current);
  const last = [...pts].reverse().find(Boolean);
  if (!last) return <span className="muted">No data</span>;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Response score, last ${values.length} days`}>
      {segments.map((d, i) => <path key={i} d={d} fill="none" className="spark-line" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
      {pts.map((p, i) => p && (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r={8} fill="transparent"><title>{`${p.d}: ${p.v}/100`}</title></circle>
          {p === last && <circle cx={p.x} cy={p.y} r={3} className="spark-dot" />}
        </g>
      ))}
    </svg>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-note">{note}</div>}
    </div>
  );
}

function chatWho(c: ChatDetail) {
  return c.customerName ? <>{c.customerName} <span className="muted">+{c.customer}</span></> : <>+{c.customer}</>;
}

export default function DashboardView({ data }: { data: DashboardData }) {
  const { team, agents, date, timezone } = data;
  const sorted = [...agents].sort((a, b) => (a.metrics?.responseScore ?? 101) - (b.metrics?.responseScore ?? 101));

  return (
    <main className="page">
      <header className="top">
        <div>
          <h1>WhatsApp response tracking</h1>
          <p className="muted">How fast each agent answers customers. Times count working hours only. <a href="/dashboard/agents">Manage agents</a></p>
        </div>
        <nav className="date-nav" aria-label="Choose day">
          <a href={`?date=${data.prevDate}`} aria-label="Previous day">←</a>
          <form method="get"><input type="date" name="date" defaultValue={date} aria-label="Day" /><button type="submit">Go</button></form>
          {data.nextDate ? <a href={`?date=${data.nextDate}`} aria-label="Next day">→</a> : <span className="disabled">→</span>}
        </nav>
      </header>

      <section className="tiles" aria-label="Team summary">
        <Tile label="Team response score" value={team.responseScore == null ? "—" : `${team.responseScore}/100`} note={<Status score={team.responseScore} />} />
        <Tile label="Answered on time" value={pct(team.availabilityScore)} note={`${team.onTime} of ${team.scored} chats within ${data.slaMinutes} min`} />
        <Tile label="Typical reply time" value={formatDuration(team.medianReplySeconds)} note="median across agents" />
        <Tile label="Chats received" value={String(team.requests)} note={team.pending ? `${team.pending} still within reply time` : undefined} />
        <Tile label="Unanswered" value={String(team.unanswered)} note={`${team.late} answered late`} />
      </section>

      {data.waiting.length > 0 && (
        <section className="card">
          <h2>Waiting for a reply right now <span className="count">{data.waiting.length}</span></h2>
          <table>
            <thead><tr><th>Agent</th><th>Customer</th><th>Wrote at</th><th className="num">Waiting (working time)</th></tr></thead>
            <tbody>
              {data.waiting.map((c, i) => (
                <tr key={i}>
                  <td>{c.agentName}</td>
                  <td>{chatWho(c)}</td>
                  <td>{localDateString(new Date(c.receivedAt), timezone)} {localTimeString(new Date(c.receivedAt), timezone)}</td>
                  <td className="num">
                    {c.status === "unanswered" ? <span className="status critical"><span aria-hidden="true" className="status-icon">✕</span>{formatDuration(c.waitSeconds)}</span> : formatDuration(c.waitSeconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h2>Agents on {date}</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th className="num">Chats</th>
                <th>Response score</th>
                <th>Rating</th>
                <th className="num">On time</th>
                <th className="num">Late</th>
                <th className="num">Unanswered</th>
                <th className="num">Typical reply</th>
                <th>Last {data.trendDates.length} days</th>
                <th>Report email</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 && (
                <tr><td colSpan={10} className="muted">No agents yet. Agents appear by themselves when a connected number gets its first message, or add one on <a href="/dashboard/agents">Manage agents</a>.</td></tr>
              )}
              {sorted.map((a) => (
                <tr key={a.id}>
                  <td><div className="agent">{a.name}</div>{a.displayPhone && <div className="muted small">+{a.displayPhone}</div>}</td>
                  <td className="num">{a.metrics?.requests ?? 0}</td>
                  <td><Meter value={a.metrics?.responseScore ?? null} /></td>
                  <td><Status score={a.metrics?.responseScore ?? null} /></td>
                  <td className="num">{pct(a.metrics?.availabilityScore)}</td>
                  <td className="num">{a.metrics?.late ?? 0}</td>
                  <td className="num">{a.metrics?.unanswered ?? 0}</td>
                  <td className="num">{formatDuration(a.metrics?.medianReplySeconds)}</td>
                  <td><Sparkline values={a.trend} dates={data.trendDates} /></td>
                  <td className="small">{a.emailedAt ? <span className="muted">Sent {localTimeString(new Date(a.emailedAt), timezone)}</span> : <span className="muted">Not sent</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Chats that need attention on {date}</h2>
        {data.attention.length === 0 ? (
          <p className="muted">{team.requests === 0 ? "No customer chats on this day." : "Every chat on this day was answered on time."}</p>
        ) : (
          <table>
            <thead><tr><th>Agent</th><th>Customer</th><th>Wrote at</th><th>Outcome</th><th className="num">Wait (working time)</th></tr></thead>
            <tbody>
              {data.attention.map((c, i) => (
                <tr key={i}>
                  <td>{c.agentName}</td>
                  <td>{chatWho(c)}</td>
                  <td>{localTimeString(new Date(c.receivedAt), timezone)}</td>
                  <td>
                    {c.status === "unanswered"
                      ? <span className="status critical"><span aria-hidden="true" className="status-icon">✕</span>No reply</span>
                      : <span className="status warning"><span aria-hidden="true" className="status-icon">!</span>Late reply</span>}
                  </td>
                  <td className="num">{formatDuration(c.waitSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <footer className="muted small">
        Response score: 100 points for a reply within the target time, falling to 0 at the zero-point time; an unanswered chat scores 0.
        “On time” means a reply within {data.slaMinutes} minutes of working time.
      </footer>
    </main>
  );
}
