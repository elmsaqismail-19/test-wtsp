// Usage: npm run report -- [YYYY-MM-DD] [--no-email]
import { prisma } from "../lib/db";
import { runDailyReport } from "../lib/report";

const date = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const sendEmails = !process.argv.includes("--no-email");

runDailyReport({ date, sendEmails })
  .then((r) => console.log(JSON.stringify(r, null, 2)))
  .finally(() => prisma.$disconnect());
