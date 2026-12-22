// Parsing and verification of WhatsApp Cloud API webhooks.
// With Coexistence, agents keep using the WhatsApp Business app on their phone;
// Meta sends customer messages in the `messages` field and the agent's
// replies from the app in the `smb_message_echoes` field.

import crypto from "node:crypto";

export type ParsedMessage = {
  id: string; // wamid
  phoneNumberId: string; // identifies the agent's number
  displayPhone: string | null;
  customer: string; // digits only
  customerName: string | null;
  direction: "in" | "out";
  source: "customer" | "app" | "api";
  type: string;
  timestamp: Date;
};

// Customer events that are not a request needing a reply.
const IGNORED_INBOUND = new Set(["reaction", "system", "unsupported", "ephemeral", "request_welcome"]);
// Agent events that are not a reply.
const IGNORED_OUTBOUND = new Set(["revoke", "reaction"]);

export const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

function toDate(ts: unknown): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseWebhook(body: any): ParsedMessage[] {
  const out: ParsedMessage[] = [];
  if (body?.object !== "whatsapp_business_account") return out;

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const phoneNumberId = String(value.metadata?.phone_number_id ?? "");
      const displayPhone = value.metadata?.display_phone_number ?? null;
      if (!phoneNumberId) continue;

      if (change.field === "messages") {
        const names = new Map<string, string>();
        for (const c of value.contacts ?? []) {
          if (c.wa_id && c.profile?.name) names.set(digits(c.wa_id), c.profile.name);
        }
        // Customer → agent
        for (const m of value.messages ?? []) {
          if (!m.id || IGNORED_INBOUND.has(m.type)) continue;
          const customer = digits(m.from);
          out.push({
            id: m.id,
            phoneNumberId,
            displayPhone,
            customer,
            customerName: names.get(customer) ?? null,
            direction: "in",
            source: "customer",
            type: m.type ?? "unknown",
            timestamp: toDate(m.timestamp),
          });
        }
        // Agent → customer sent through the API (e.g. from your website). "sent" is the first status.
        for (const s of value.statuses ?? []) {
          if (s.status !== "sent" || !s.id) continue;
          out.push({
            id: s.id,
            phoneNumberId,
            displayPhone,
            customer: digits(s.recipient_id),
            customerName: null,
            direction: "out",
            source: "api",
            type: "status_sent",
            timestamp: toDate(s.timestamp),
          });
        }
      }

      if (change.field === "smb_message_echoes") {
        // Agent → customer sent from the WhatsApp Business app on the phone
        for (const m of value.message_echoes ?? []) {
          if (!m.id || IGNORED_OUTBOUND.has(m.type)) continue;
          out.push({
            id: m.id,
            phoneNumberId,
            displayPhone,
            customer: digits(m.to),
            customerName: null,
            direction: "out",
            source: "app",
            type: m.type ?? "unknown",
            timestamp: toDate(m.timestamp),
          });
        }
      }
    }
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}
