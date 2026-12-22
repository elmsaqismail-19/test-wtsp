import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { config } from "@/lib/config";
import { parseWebhook, verifySignature } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Meta calls GET once when you register the webhook URL.
export function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && config.verifyToken && p.get("hub.verify_token") === config.verifyToken) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Accepts the request if it carries the shared secret (WEBHOOK_TOKEN, sent by 360dialog as a custom
 * header "x-webhook-token") or a valid Meta signature (WHATSAPP_APP_SECRET). If neither is configured,
 * every request is accepted: fine for testing, not for real use.
 */
function isAuthorized(req: NextRequest, raw: string): boolean {
  const token = config.webhookToken;
  const secret = config.appSecret;
  if (!token && !secret) return true;
  if (token) {
    const given = req.headers.get("x-webhook-token") ?? req.nextUrl.searchParams.get("token") ?? "";
    if (given && safeEqual(given, token)) return true;
  }
  if (secret && verifySignature(raw, req.headers.get("x-hub-signature-256"), secret)) return true;
  return false;
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!isAuthorized(req, raw)) return new NextResponse("Unauthorized", { status: 401 });

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const events = parseWebhook(body);
  if (!events.length) return NextResponse.json({ ok: true, stored: 0 });

  // A number we have not seen before becomes a new agent automatically;
  // give it a name and email on /dashboard/agents.
  const numbers = new Map(events.map((e) => [e.phoneNumberId, e.displayPhone]));
  for (const [phoneNumberId, displayPhone] of numbers) {
    await prisma.agent.upsert({
      where: { phoneNumberId },
      create: {
        phoneNumberId,
        displayPhone: displayPhone?.replace(/\D/g, "") || null,
        name: displayPhone ? `New number +${displayPhone.replace(/\D/g, "")}` : `New number ${phoneNumberId}`,
        email: "",
        timezone: config.reportTimezone,
      },
      update: {},
    });
  }
  const agents = await prisma.agent.findMany({ where: { phoneNumberId: { in: [...numbers.keys()] } } });
  const agentByNumber = new Map(agents.map((a) => [a.phoneNumberId, a.id]));

  const data = events.flatMap((e) => {
    const agentId = agentByNumber.get(e.phoneNumberId);
    if (!agentId) return [];
    return [{
      id: e.id,
      agentId,
      customer: e.customer,
      customerName: e.customerName,
      direction: e.direction,
      source: e.source,
      type: e.type,
      timestamp: e.timestamp,
    }];
  });

  // Webhooks can be delivered more than once; the wamid primary key de-duplicates them.
  const { count } = await prisma.message.createMany({ data, skipDuplicates: true });
  return NextResponse.json({ ok: true, stored: count });
}
