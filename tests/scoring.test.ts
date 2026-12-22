// Run with: npm test   (uses Node's built-in test runner through tsx)
import { test } from "node:test";
import assert from "node:assert/strict";
import { businessSeconds, startOfLocalDay, localDateString, type Schedule } from "../lib/time";
import { buildRequests, scoreRequests, summarize, pointsFor, DEFAULT_SCORING, type ChatMessage } from "../lib/scoring";
import { parseWebhook, verifySignature } from "../lib/whatsapp";
import crypto from "node:crypto";

const casa: Schedule = { timezone: "Africa/Casablanca", workDays: [1, 2, 3, 4, 5, 6], workStart: "09:00", workEnd: "18:00" };
const utc: Schedule = { timezone: "UTC", workDays: [0, 1, 2, 3, 4, 5, 6], workStart: "09:00", workEnd: "18:00" };
const at = (iso: string) => new Date(iso);

test("business time skips nights and days off", () => {
  // Mon 21:00 → Tue 09:05 UTC: only 5 working minutes
  assert.equal(businessSeconds(at("2026-12-21T21:00:00Z"), at("2026-12-22T09:05:00Z"), utc), 300);
  // Inside hours, partial minutes count exactly
  assert.equal(businessSeconds(at("2026-12-21T10:00:30Z"), at("2026-12-21T10:02:00Z"), utc), 90);
  // Sunday is a day off in the Casablanca schedule
  const sunMs = businessSeconds(at("2026-12-20T10:00:00Z"), at("2026-12-20T12:00:00Z"), casa);
  assert.equal(sunMs, 0);
});

test("local day boundaries", () => {
  assert.equal(startOfLocalDay("2026-12-21", "UTC").toISOString(), "2026-12-21T00:00:00.000Z");
  assert.equal(startOfLocalDay("2026-12-21", "Europe/Paris").toISOString(), "2026-12-20T23:00:00.000Z");
  assert.equal(localDateString(at("2026-12-20T23:30:00Z"), "Europe/Paris"), "2026-12-21");
});

test("message bursts form one request, closed by the reply", () => {
  const msgs: ChatMessage[] = [
    { customer: "1", direction: "in", timestamp: at("2026-12-21T10:00:00Z"), customerName: "Sara" },
    { customer: "1", direction: "in", timestamp: at("2026-12-21T10:01:00Z") },
    { customer: "1", direction: "out", timestamp: at("2026-12-21T10:04:00Z") },
    { customer: "1", direction: "out", timestamp: at("2026-12-21T10:05:00Z") }, // follow-up, not a reply
    { customer: "1", direction: "in", timestamp: at("2026-12-21T11:00:00Z") },
    { customer: "2", direction: "out", timestamp: at("2026-12-21T11:00:00Z") }, // agent-initiated, no request
  ];
  const reqs = buildRequests(msgs);
  assert.equal(reqs.length, 2);
  assert.equal(reqs[0].messageCount, 2);
  assert.equal(reqs[0].customerName, "Sara");
  assert.equal(reqs[0].repliedAt?.toISOString(), "2026-12-21T10:04:00.000Z");
  assert.equal(reqs[1].repliedAt, null);
});

test("points decay linearly from target to zero-point", () => {
  assert.equal(pointsFor(4 * 60, DEFAULT_SCORING), 100);
  assert.equal(pointsFor(5 * 60, DEFAULT_SCORING), 100);
  assert.equal(pointsFor(32.5 * 60, DEFAULT_SCORING), 50);
  assert.equal(pointsFor(60 * 60, DEFAULT_SCORING), 0);
});

test("statuses and day metrics", () => {
  const now = at("2026-12-21T17:00:00Z");
  const msgs: ChatMessage[] = [
    { customer: "a", direction: "in", timestamp: at("2026-12-21T10:00:00Z") },
    { customer: "a", direction: "out", timestamp: at("2026-12-21T10:03:00Z") }, // on time, 100
    { customer: "b", direction: "in", timestamp: at("2026-12-21T11:00:00Z") },
    { customer: "b", direction: "out", timestamp: at("2026-12-21T11:40:00Z") }, // late, 40 min
    { customer: "c", direction: "in", timestamp: at("2026-12-21T12:00:00Z") }, // unanswered
    { customer: "d", direction: "in", timestamp: at("2026-12-21T16:55:00Z") }, // pending (5 min so far)
  ];
  const scored = scoreRequests(buildRequests(msgs), utc, now);
  assert.deepEqual(scored.map((r) => r.status), ["on_time", "late", "unanswered", "pending"]);
  const m = summarize(scored);
  assert.equal(m.requests, 4);
  assert.equal(m.scored, 3);
  assert.equal(m.availabilityScore, 33);
  assert.equal(m.responseScore, Math.round((100 + pointsFor(40 * 60, DEFAULT_SCORING) + 0) / 3));
  assert.equal(m.medianReplySeconds, (180 + 2400) / 2);
});

test("webhook parsing: inbound, app echoes, API statuses", () => {
  const meta = { display_phone_number: "212600000001", phone_number_id: "PNID1" };
  const body = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              metadata: meta,
              contacts: [{ wa_id: "212611111111", profile: { name: "Youssef" } }],
              messages: [
                { id: "wamid.in1", from: "212611111111", timestamp: "1766311200", type: "text", text: { body: "Salam" } },
                { id: "wamid.r1", from: "212611111111", timestamp: "1766311201", type: "reaction" },
              ],
              statuses: [{ id: "wamid.api1", status: "sent", recipient_id: "212622222222", timestamp: "1766311300" }],
            },
          },
          {
            field: "smb_message_echoes",
            value: {
              metadata: meta,
              message_echoes: [
                { id: "wamid.out1", from: "212600000001", to: "+212 611-111-111", timestamp: "1766311260", type: "text" },
              ],
            },
          },
        ],
      },
    ],
  };
  const parsed = parseWebhook(body);
  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed.map((p) => [p.id, p.direction, p.source, p.customer]), [
    ["wamid.in1", "in", "customer", "212611111111"],
    ["wamid.api1", "out", "api", "212622222222"],
    ["wamid.out1", "out", "app", "212611111111"],
  ]);
  assert.equal(parsed[0].customerName, "Youssef");
});

test("signature verification", () => {
  const raw = '{"a":1}';
  const sig = "sha256=" + crypto.createHmac("sha256", "secret").update(raw).digest("hex");
  assert.equal(verifySignature(raw, sig, "secret"), true);
  assert.equal(verifySignature(raw, sig, "other"), false);
  assert.equal(verifySignature(raw, null, "secret"), false);
});
