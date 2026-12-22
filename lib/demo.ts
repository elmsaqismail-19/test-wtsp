// Demo data for testing on Vercel without connecting real WhatsApp numbers.
// Everything it creates is marked with the "demo-" prefix, so it can be removed cleanly.
import { prisma } from "./db";
import { addDays, localDateString, startOfLocalDay } from "./time";

const DEMO_AGENTS = [
  { key: "1", name: "Sara (demo)", speedMin: 4, skip: 0.0 },
  { key: "2", name: "Youssef (demo)", speedMin: 12, skip: 0.05 },
  { key: "3", name: "Imane (demo)", speedMin: 28, skip: 0.12 },
  { key: "4", name: "Karim (demo)", speedMin: 7, skip: 0.02 },
];
const NAMES = ["Nadia", "Omar", "Hajar", "Mehdi", "Salma", "Ayoub", "Khadija", "Reda"];

export async function seedDemo(opts: { email: string; timezone: string; days?: number }) {
  const days = opts.days ?? 7;
  const now = Date.now();
  const today = localDateString(new Date(), opts.timezone);
  let seed = 42;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  let messages = 0;
  for (const a of DEMO_AGENTS) {
    const phoneNumberId = `demo-${a.key}`;
    const agent = await prisma.agent.upsert({
      where: { phoneNumberId },
      create: { name: a.name, email: opts.email, phoneNumberId, displayPhone: `21260000000${a.key}`, timezone: opts.timezone },
      update: { name: a.name, email: opts.email, timezone: opts.timezone, active: true },
    });

    const rows: { id: string; agentId: string; customer: string; customerName: string; direction: string; source: string; type: string; timestamp: Date }[] = [];
    for (let d = days; d >= 0; d--) {
      const date = addDays(today, -d);
      const dayStart = startOfLocalDay(date, opts.timezone).getTime();
      if (new Date(dayStart + 12 * 3_600_000).getUTCDay() === 0) continue; // Sunday off
      const count = 6 + Math.floor(rand() * 8);
      for (let i = 0; i < count; i++) {
        const at = dayStart + (9 * 60 + rand() * 9 * 60) * 60_000; // between 09:00 and 18:00
        if (at > now) continue;
        const customer = `2126${Math.floor(10_000_000 + rand() * 89_999_999)}`;
        const base = `demo-${a.key}-${date}-${i}`;
        rows.push({ id: `${base}-in`, agentId: agent.id, customer, customerName: NAMES[i % NAMES.length], direction: "in", source: "customer", type: "text", timestamp: new Date(at) });
        if (rand() < a.skip) continue; // left unanswered
        const reply = at + a.speedMin * (0.3 + rand() * 1.6) * 60_000;
        if (reply > now) continue;
        rows.push({ id: `${base}-out`, agentId: agent.id, customer, customerName: "", direction: "out", source: "app", type: "text", timestamp: new Date(reply) });
      }
    }
    const { count } = await prisma.message.createMany({ data: rows, skipDuplicates: true });
    messages += count;
  }
  return { agents: DEMO_AGENTS.length, messagesAdded: messages };
}

export async function clearDemo() {
  const agents = await prisma.agent.findMany({ where: { phoneNumberId: { startsWith: "demo-" } }, select: { id: true } });
  const ids = agents.map((a) => a.id);
  const where = { agentId: { in: ids } };
  const [m, r, rem] = await Promise.all([
    prisma.message.deleteMany({ where }),
    prisma.dailyReport.deleteMany({ where }),
    prisma.reminder.deleteMany({ where }),
  ]);
  const a = await prisma.agent.deleteMany({ where: { id: { in: ids } } });
  return { agents: a.count, messages: m.count, reports: r.count, reminders: rem.count };
}
