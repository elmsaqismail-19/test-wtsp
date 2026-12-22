// Usage:
//   npm run agents:add -- --name "Sara" --email sara@your-site.com --phone-number-id 123456789012345 \
//     --display-phone 212600000001 [--hours 09:00-18:00] [--days 1,2,3,4,5,6] [--tz Africa/Casablanca]
import { prisma } from "../lib/db";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const name = arg("name"), email = arg("email"), phoneNumberId = arg("phone-number-id");
  if (!name || !email || !phoneNumberId) {
    console.error("Required: --name, --email, --phone-number-id");
    process.exit(1);
  }
  const [workStart, workEnd] = (arg("hours") ?? "09:00-18:00").split("-");
  const data = {
    name,
    email,
    phoneNumberId,
    displayPhone: arg("display-phone")?.replace(/\D/g, "") ?? null,
    workStart,
    workEnd,
    workDays: arg("days") ?? "1,2,3,4,5,6",
    timezone: arg("tz") ?? process.env.REPORT_TIMEZONE ?? "Africa/Casablanca",
  };
  const agent = await prisma.agent.upsert({ where: { phoneNumberId }, create: data, update: data });
  console.log("Saved agent:", agent);
}

main().finally(() => prisma.$disconnect());
