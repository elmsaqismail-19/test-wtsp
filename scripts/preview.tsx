// Renders the dashboard and the emails with made-up sample data, no database needed.
// Usage: npm run preview   → writes preview/*.html
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import DashboardView, { type AgentRow, type DashboardData, type WaitingRow } from "../components/DashboardView";
import { buildRequests, combine, scoreRequests, summarize, type ChatMessage } from "../lib/scoring";
import { agentDailyEmail, managerDailyEmail, waitingReminderEmail } from "../lib/email-templates";
import { toDetail } from "../lib/report-helpers";
import { addDays, startOfLocalDay, type Schedule } from "../lib/time";

const tz = "Africa/Casablanca";
const date = "2026-12-21";
const schedule: Schedule = { timezone: tz, workDays: [1, 2, 3, 4, 5, 6], workStart: "09:00", workEnd: "18:00" };
const now = new Date(startOfLocalDay(addDays(date, 1), tz).getTime() + 8 * 3_600_000); // next day 08:00

// Deterministic pseudo-random generator so the preview is stable.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const people = [
  { id: "a1", name: "Sara El Amrani", phone: "212600000001", speed: 4, skip: 0.0 },
  { id: "a2", name: "Youssef Benali", phone: "212600000002", speed: 12, skip: 0.04 },
  { id: "a3", name: "Imane Tazi", phone: "212600000003", speed: 28, skip: 0.1 },
  { id: "a4", name: "Karim Idrissi", phone: "212600000004", speed: 7, skip: 0.02 },
];
const names = ["Nadia", "Omar", "Hajar", "Mehdi", "Salma", "Ayoub", null, "Khadija", "Reda", null];

function sampleDay(p: (typeof people)[number], day: string) {
  const start = startOfLocalDay(day, tz).getTime();
  if (new Date(start + 12 * 3_600_000).getUTCDay() === 0) return []; // Sunday: day off
  const msgs: ChatMessage[] = [];
  const count = 8 + Math.floor(rand() * 10);
  for (let i = 0; i < count; i++) {
    const customer = `2126${Math.floor(10_000_000 + rand() * 89_999_999)}`;
    const at = start + (9 * 60 + rand() * 9 * 60) * 60_000; // during working hours
    msgs.push({ customer, direction: "in", timestamp: new Date(at), customerName: names[i % names.length] });
    if (rand() < p.skip) continue;
    const wait = (p.speed * (0.3 + rand() * 1.6)) * 60_000;
    msgs.push({ customer, direction: "out", timestamp: new Date(at + wait) });
  }
  return scoreRequests(buildRequests(msgs), schedule, now);
}

const trendDates = Array.from({ length: 7 }, (_, i) => addDays(date, i - 6));
const attention: WaitingRow[] = [];
const agents: AgentRow[] = people.map((p) => {
  const days = trendDates.map((d) => sampleDay(p, d));
  const today = days[days.length - 1];
  for (const r of today) if (r.status === "late" || r.status === "unanswered") attention.push({ ...toDetail(r), agentName: p.name });
  return {
    id: p.id,
    name: p.name,
    displayPhone: p.phone,
    metrics: summarize(today),
    emailedAt: new Date(now.getTime() + 60_000).toISOString(),
    trend: days.map((d) => summarize(d).responseScore),
  };
});
attention.sort((a, b) => b.waitSeconds - a.waitSeconds);
const waiting = attention.filter((c) => c.status === "unanswered");

const data: DashboardData = {
  date,
  prevDate: addDays(date, -1),
  nextDate: addDays(date, 1),
  timezone: tz,
  slaMinutes: 15,
  trendDates,
  team: combine(agents.map((a) => a.metrics!)),
  agents,
  attention,
  waiting,
};

const outDir = path.join(process.cwd(), "preview");
fs.mkdirSync(outDir, { recursive: true });
const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");
fs.writeFileSync(
  path.join(outDir, "dashboard.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WhatsApp response tracking (sample data)</title><style>${css}</style></head><body>${renderToStaticMarkup(<DashboardView data={data} />)}</body></html>`,
);

const imane = agents[2];
const imaneChats = attention.filter((c) => c.agentName === imane.name);
fs.writeFileSync(path.join(outDir, "email-agent.html"), agentDailyEmail({
  agentName: "Imane", date, timezone: tz, metrics: imane.metrics!, chats: imaneChats, slaMinutes: 15, dashboardUrl: "https://your-site.com/dashboard",
}).html);
fs.writeFileSync(path.join(outDir, "email-manager.html"), managerDailyEmail({
  date, team: data.team, agents: agents.map((a) => ({ name: a.name, metrics: a.metrics! })), dashboardUrl: "https://your-site.com/dashboard",
}).html);
fs.writeFileSync(path.join(outDir, "email-reminder.html"), waitingReminderEmail({
  agentName: "Imane", timezone: tz, chats: waiting.slice(0, 2),
}).html);
console.log(`Wrote previews to ${outDir}`);
