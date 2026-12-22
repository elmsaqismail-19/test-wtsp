import { NextRequest, NextResponse } from "next/server";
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

export async function POST(req: NextRequest) {
  const raw = await req.text();

  if (config.appSecret) {
    if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), config.appSecret)) {
      return new NextResponse("Invalid signature", { status: 401 });
    }
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const events = parseWebhook(body);
  if (!events.length) return NextResponse.json({ ok: true, stored: 0 });

  const ids = [...new Set(events.map((e) => e.phoneNumberId))];
  const agents = await prisma.agent.findMany({ where: { phoneNumberId: { in: ids } } });
  const agentByNumber = new Map(agents.map((a) => [a.phoneNumberId, a.id]));

  const data = events.flatMap((e) => {
    const agentId = agentByNumber.get(e.phoneNumberId);
    if (!agentId) {
      console.warn(`[webhook] no agent for phone_number_id ${e.phoneNumberId} (${e.displayPhone}); add it in the Agent table`);
      return [];
    }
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
