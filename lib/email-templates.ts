// Pure functions that build the emails. Kept separate from sending so they can be previewed and tested.

import type { DayMetrics, RequestStatus } from "./scoring";
import { scoreLabel } from "./scoring";
import { formatDuration, localTimeString } from "./time";

export type ChatDetail = {
  customer: string;
  customerName: string | null;
  receivedAt: string; // ISO
  repliedAt: string | null; // ISO
  waitSeconds: number;
  status: RequestStatus;
};

export type Email = { subject: string; html: string; text: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pct = (n: number | null) => (n == null ? "—" : `${n}%`);
const score = (n: number | null) => (n == null ? "—" : `${n}/100`);
const who = (c: ChatDetail) => (c.customerName ? `${c.customerName} (+${c.customer})` : `+${c.customer}`);
const waLink = (c: ChatDetail) => `https://wa.me/${c.customer}`;

function chatLine(c: ChatDetail, tz: string): string {
  const at = localTimeString(new Date(c.receivedAt), tz);
  return c.status === "unanswered"
    ? `${who(c)} wrote at ${at}: no reply yet (waiting ${formatDuration(c.waitSeconds)} of working time)`
    : `${who(c)} wrote at ${at}: replied after ${formatDuration(c.waitSeconds)}`;
}

const wrap = (body: string) => `<!doctype html><html><body style="margin:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#191919">
<div style="max-width:600px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:8px;padding:24px">${body}</div>
<p style="color:#666;font-size:12px;text-align:center;margin-top:12px">Times count working hours only. Sent automatically by the WhatsApp response tracker.</p></div></body></html>`;

function tile(label: string, value: string, note: string) {
  return `<td style="padding:12px;border:1px solid #e5e5e5;border-radius:6px;width:33%;vertical-align:top">
<div style="font-size:12px;color:#666">${label}</div><div style="font-size:24px;font-weight:bold;margin:4px 0">${value}</div>
<div style="font-size:12px;color:#666">${note}</div></td>`;
}

export function agentDailyEmail(opts: {
  agentName: string;
  date: string;
  timezone: string;
  metrics: DayMetrics;
  chats: ChatDetail[];
  slaMinutes: number;
  dashboardUrl: string;
}): Email {
  const { agentName, date, metrics: m, chats, slaMinutes, timezone } = opts;
  const attention = chats.filter((c) => c.status === "unanswered" || c.status === "late");
  const unanswered = chats.filter((c) => c.status === "unanswered");

  const subject = m.requests
    ? `Your WhatsApp report for ${date}: response score ${score(m.responseScore)}${unanswered.length ? ` · ${plural(unanswered.length, "chat", "chats")} still waiting` : ""}`
    : `Your WhatsApp report for ${date}: no customer chats`;

  const intro = !m.requests
    ? "No customer wrote to your WhatsApp number on this day."
    : unanswered.length
      ? `<strong>${plural(unanswered.length, "customer is", "customers are")} still waiting for your reply.</strong> Please answer them first.`
      : m.availabilityScore != null && m.availabilityScore >= 80
        ? "Great work: you answered most customers on time."
        : `Aim to reply within ${slaMinutes} minutes during your working hours.`;

  const rows = attention
    .map((c) => `<tr><td style="padding:8px 0;border-top:1px solid #eee">${esc(chatLine(c, timezone))}
${c.status === "unanswered" ? ` <a href="${waLink(c)}" style="color:#1b64be">Open chat</a>` : ""}</td></tr>`)
    .join("");

  const html = wrap(`<h2 style="margin:0 0 4px">Hi ${esc(agentName)},</h2>
<p style="margin:0 0 16px;color:#666">Here is how fast you answered customers on WhatsApp on ${date}.</p>
<p>${intro}</p>
${m.requests ? `<table role="presentation" width="100%" cellspacing="8" style="border-collapse:separate"><tr>
${tile("Response score", score(m.responseScore), scoreLabel(m.responseScore))}
${tile("Answered on time", pct(m.availabilityScore), `within ${slaMinutes} min`)}
${tile("Typical reply time", formatDuration(m.medianReplySeconds), `${plural(m.requests, "chat", "chats")} received`)}
</tr></table>` : ""}
${attention.length ? `<h3 style="margin:20px 0 4px">Chats that need attention</h3><table width="100%">${rows}</table>` : ""}
<p style="margin-top:20px"><a href="${opts.dashboardUrl}" style="color:#1b64be">Open the dashboard</a></p>`);

  const text = [
    `Hi ${agentName},`,
    `WhatsApp report for ${date}.`,
    intro.replace(/<[^>]+>/g, ""),
    m.requests
      ? `Response score: ${score(m.responseScore)} (${scoreLabel(m.responseScore)}). Answered on time: ${pct(m.availabilityScore)}. Typical reply: ${formatDuration(m.medianReplySeconds)}. Chats: ${m.requests}.`
      : "",
    attention.length ? "Chats that need attention:\n" + attention.map((c) => "- " + chatLine(c, timezone)).join("\n") : "",
    `Dashboard: ${opts.dashboardUrl}`,
  ].filter(Boolean).join("\n\n");

  return { subject, html, text };
}

export function managerDailyEmail(opts: {
  date: string;
  team: DayMetrics;
  agents: { name: string; metrics: DayMetrics }[];
  dashboardUrl: string;
}): Email {
  const { date, team, agents, dashboardUrl } = opts;
  const sorted = [...agents].sort((a, b) => (a.metrics.responseScore ?? 101) - (b.metrics.responseScore ?? 101));
  const rows = sorted
    .map(({ name, metrics: m }) => `<tr>
<td style="padding:6px;border-top:1px solid #eee">${esc(name)}</td>
<td style="padding:6px;border-top:1px solid #eee;text-align:right">${m.requests}</td>
<td style="padding:6px;border-top:1px solid #eee;text-align:right">${score(m.responseScore)}</td>
<td style="padding:6px;border-top:1px solid #eee;text-align:right">${pct(m.availabilityScore)}</td>
<td style="padding:6px;border-top:1px solid #eee;text-align:right">${formatDuration(m.medianReplySeconds)}</td>
<td style="padding:6px;border-top:1px solid #eee;text-align:right">${m.unanswered}</td></tr>`)
    .join("");

  const subject = `WhatsApp team report ${date}: score ${score(team.responseScore)}, ${pct(team.availabilityScore)} on time, ${team.unanswered} unanswered`;
  const html = wrap(`<h2 style="margin:0 0 4px">WhatsApp team report</h2><p style="margin:0 0 16px;color:#666">${date}</p>
<table role="presentation" width="100%" cellspacing="8" style="border-collapse:separate"><tr>
${tile("Team response score", score(team.responseScore), scoreLabel(team.responseScore))}
${tile("Answered on time", pct(team.availabilityScore), `${team.onTime} of ${team.scored} chats`)}
${tile("Unanswered", String(team.unanswered), `${team.late} answered late`)}
</tr></table>
<table width="100%" style="border-collapse:collapse;font-size:14px;margin-top:12px">
<tr style="color:#666;font-size:12px"><th align="left">Agent</th><th align="right">Chats</th><th align="right">Score</th><th align="right">On time</th><th align="right">Typical reply</th><th align="right">Unanswered</th></tr>
${rows}</table>
<p style="margin-top:20px"><a href="${dashboardUrl}" style="color:#1b64be">Open the dashboard</a></p>`);
  const text = [
    `WhatsApp team report ${date}`,
    `Team score ${score(team.responseScore)}, ${pct(team.availabilityScore)} on time, ${team.unanswered} unanswered, ${team.late} late.`,
    ...sorted.map(({ name, metrics: m }) => `- ${name}: ${m.requests} chats, score ${score(m.responseScore)}, ${pct(m.availabilityScore)} on time, ${m.unanswered} unanswered`),
    `Dashboard: ${dashboardUrl}`,
  ].join("\n");
  return { subject, html, text };
}

export function waitingReminderEmail(opts: { agentName: string; chats: ChatDetail[]; timezone: string }): Email {
  const { agentName, chats, timezone } = opts;
  const subject = chats.length === 1
    ? `A customer is waiting for your WhatsApp reply`
    : `${chats.length} customers are waiting for your WhatsApp reply`;
  const items = chats
    .map((c) => `<li style="margin:6px 0">${esc(chatLine(c, timezone))} <a href="${waLink(c)}" style="color:#1b64be">Open chat</a></li>`)
    .join("");
  const html = wrap(`<h2 style="margin:0 0 8px">Hi ${esc(agentName)},</h2><p>Please reply on WhatsApp:</p><ul style="padding-left:18px">${items}</ul>`);
  const text = `Hi ${agentName},\n\nPlease reply on WhatsApp:\n` + chats.map((c) => `- ${chatLine(c, timezone)} ${waLink(c)}`).join("\n");
  return { subject, html, text };
}
