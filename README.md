# WhatsApp agent response tracker

Tracks how fast each agent answers customers on WhatsApp, gives each agent a daily
**response score** and **availability score**, emails a report every morning, and
shows everything on a dashboard on your website (`/dashboard`).

Agents keep using the **WhatsApp Business app on their own phone**. Nothing changes for them.

## How it works

```
Customer ──► Agent's WhatsApp Business app (phone)
                 │  (Coexistence: same number also connected to the Cloud API)
                 ▼
         Meta webhooks ──► /api/whatsapp/webhook ──► PostgreSQL (message times only, no text)
                                                        │
      Every 10 min  /api/cron/reminders  ──► email to agent: "customer waiting 15 min"
      Every morning /api/cron/daily-report ──► scores yesterday, emails each agent + manager
                                                        │
                                               /dashboard on your website
```

- `messages` webhook → customer wrote to the agent.
- `smb_message_echoes` webhook → agent replied **from the Business app on the phone**.
- `statuses` (`sent`) → a reply sent through the API, if you ever send from your site.

### Why Coexistence is required

The WhatsApp Business app has no API of its own. Meta's **Coexistence** onboarding
connects a number that is already used in the Business app to the Cloud API, while
the app keeps working on the phone. After that, Meta sends a webhook for every
customer message and an "echo" for every message the agent sends from the app.

Requirements (from Meta's docs):
- Business app version 2.24.17 or later on each agent's phone.
- Onboarding goes through Embedded Signup by a **Solution Partner or Tech Provider**.
  The easy route is a provider that supports Coexistence, for example 360dialog,
  Twilio or Telnyx: they give you the signup link, the agent scans a QR code in the app.
- Each agent's number gets its own `phone_number_id`. That id is how this app knows
  which agent a webhook belongs to.
- Numbers on Coexistence are limited to 20 messages per second, which is far above what an agent sends.
- Messages sent from the Business app stay free; only messages sent through the API are billed.

Do **not** use unofficial "WhatsApp Web" libraries (whatsapp-web.js, Baileys…) to read
the agents' phones: they break WhatsApp's terms and numbers get banned.

## The scores

Times are counted in **working time only** (each agent's days and hours). A message
at 21:00 answered at 09:05 the next morning, with a 09:00 start, is a 5-minute wait.

A **request** starts with a customer's first unanswered message; further messages
before the reply belong to the same request. It ends at the agent's next reply.
Messages the agent starts first are not requests. Reactions are ignored.

| Metric | Meaning | Default |
|---|---|---|
| Response score (0–100) | Average points per request: 100 if replied within `TARGET_REPLY_MINUTES`, falling linearly to 0 at `ZERO_POINT_MINUTES`; unanswered = 0 | 5 min → 60 min |
| Availability score (%) | Share of requests answered within `SLA_MINUTES` | 15 min |
| Typical reply | Median wait for answered requests | |
| Late / Unanswered | Replied after the SLA / no reply yet and SLA passed | |
| Pending | No reply yet but the SLA has not run out (e.g. arrived 5 min before closing). Not scored until it is. | |

Rating: 80+ Good, 60–79 Needs work, below 60 Poor.

Known limit: a customer's closing "thanks 👍" opens a request that may never be
answered. Reactions are already ignored; if this skews scores, add a rule in
`buildRequests` (lib/scoring.ts), e.g. ignore short texts like "ok", "merci", "shukran".

## Setup

1. **Install**
   ```bash
   npm install
   cp .env.example .env     # fill in the values
   npx prisma db push       # creates the tables in PostgreSQL
   ```
2. **Onboard each agent's number** with your provider's Coexistence signup, then note
   the number's `phone_number_id`.
3. **Add each agent**: easiest on `/dashboard/agents` (a number also appears there by itself after its first message). Or from a terminal:
   ```bash
   npm run agents:add -- --name "Sara El Amrani" --email sara@your-site.com \
     --phone-number-id 123456789012345 --display-phone 212600000001 \
     --hours 09:00-18:00 --days 1,2,3,4,5,6
   ```
   Days: 0 = Sunday … 6 = Saturday.
4. **Point the webhook** to `https://your-site.com/api/whatsapp/webhook` with the
   verify token from `WHATSAPP_VERIFY_TOKEN`, subscribed to `messages` and
   `smb_message_echoes`. With 360dialog, set the webhook on each phone number
   (Meta sends echoes to the number's webhook URL). Set `WHATSAPP_APP_SECRET`
   if your setup signs webhooks with `X-Hub-Signature-256`.
5. **Schedule the jobs** (both need `Authorization: Bearer $CRON_SECRET`):
   - `GET /api/cron/daily-report` once a day, e.g. 08:00 Casablanca. It scores
     yesterday, emails agents and `MANAGER_EMAILS`, and quietly re-scores the day before.
   - `GET /api/cron/reminders` every 10 minutes during working hours.

   `vercel.json` contains only the daily report, because Vercel's free (Hobby) plan
   rejects crons that run more than once a day. Call the reminders URL every 10
   minutes from cron-job.org, GitHub Actions or a server crontab (or add it to
   `vercel.json` with `*/10 * * * *` if you are on Vercel Pro):
   ```bash
   curl -H "Authorization: Bearer $CRON_SECRET" https://your-site.com/api/cron/reminders
   ```
6. **Email**: any SMTP account (Google Workspace, Brevo, SendGrid, Amazon SES…).
   Without `SMTP_HOST`, emails are skipped and logged.
7. Open `https://your-site.com/dashboard` (login: `DASHBOARD_USER` / `DASHBOARD_PASSWORD`).

### Adding it to an existing Next.js site

Copy `lib/`, `components/DashboardView.tsx`, `app/api/whatsapp`, `app/api/cron`,
`app/dashboard`, `prisma/schema.prisma` (merge the models into yours) and
`middleware.ts` (or protect `/dashboard` with your own login), then add
`globals.css` rules to your styles.

## Test on Vercel (no WhatsApp numbers needed)

1. Push this folder to a GitHub repository, then in Vercel: **Add New → Project** and import it.
   Vercel detects Next.js and runs the `vercel-build` script, which also creates the tables.
2. Before the first deploy (or right after, then redeploy), in the project:
   - **Storage → Create Database → Postgres** (Neon or Prisma Postgres) and connect it.
     Check **Settings → Environment Variables** has `DATABASE_URL`; if the integration
     used another name, add `DATABASE_URL` with the same value. If the build fails at
     `prisma db push`, use the non-pooled ("unpooled"/direct) connection string.
   - Add these variables: `CRON_SECRET`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`,
     `WHATSAPP_VERIFY_TOKEN`, `APP_URL` (your `https://….vercel.app` address),
     `DEMO_MODE=true`, `DEMO_EMAIL` (your address), and the `SMTP_*` / `MAIL_FROM`
     values if you want to receive the emails. Leave `WHATSAPP_APP_SECRET` empty for now.
   - Redeploy after changing variables (**Deployments → ⋯ → Redeploy**).
3. Open in the browser, replacing the key with your `CRON_SECRET`:
   - `https://your-app.vercel.app/api/dev/demo?key=SECRET&action=seed` → 4 demo agents, 7 days of chats
   - `https://your-app.vercel.app/dashboard` → log in with `DASHBOARD_USER` / `DASHBOARD_PASSWORD`
   - `…/api/dev/demo?key=SECRET&action=report&email=true` → emails yesterday's reports to `DEMO_EMAIL`
   - `…/api/dev/demo?key=SECRET&action=reminders` → "customer waiting" emails
4. Test the webhook the way Meta will call it (needs Node 18+ on your computer):
   ```bash
   node scripts/simulate-webhook.mjs https://your-app.vercel.app demo-1 customer
   # wait a minute, then:
   node scripts/simulate-webhook.mjs https://your-app.vercel.app demo-1 reply
   ```
   Each call should answer `200 {"ok":true,"stored":1}`. The chat shows up under
   "Sara (demo)" on today's dashboard (use the → arrow or pick today's date).
5. When done: `…/api/dev/demo?key=SECRET&action=clear`, then set `DEMO_MODE=false`.

Logs: Vercel project → **Logs** (kept for 1 hour on the free plan).

## Useful commands

```bash
npm test                         # scoring, working-hours, webhook parsing tests
npm run preview                  # dashboard + emails with sample data → preview/*.html
npm run report -- 2026-12-20     # build (and email) the report for a given day
npm run report -- 2026-12-20 --no-email
```

## Privacy

Only metadata is stored: message id, customer number and profile name, direction,
time. Message text is never saved. Tell agents what is measured, and check
your local rules on employee monitoring (in Morocco, CNDP / law 09-08).

## Files

| Path | What it does |
|---|---|
| `app/api/whatsapp/webhook/route.ts` | Receives and stores WhatsApp events |
| `app/api/cron/daily-report/route.ts` | Daily scoring + emails |
| `app/api/cron/reminders/route.ts` | "Customer waiting" emails |
| `app/api/dev/demo/route.ts`, `lib/demo.ts` | Demo data and manual runs for testing (`DEMO_MODE=true`) |
| `scripts/simulate-webhook.mjs` | Sends fake WhatsApp webhooks to a deployed site |
| `app/dashboard/page.tsx` | Loads data for the dashboard |
| `components/DashboardView.tsx` | Dashboard UI |
| `lib/scoring.ts` | Requests, points, scores (pure, tested) |
| `lib/time.ts` | Time zones and working-time maths (pure, tested) |
| `lib/whatsapp.ts` | Webhook parsing and signature check (pure, tested) |
| `lib/report.ts` | Daily report and reminders (database + email) |
| `lib/email-templates.ts` | Email content |
| `prisma/schema.prisma` | Tables: Agent, Message, DailyReport, Reminder |
