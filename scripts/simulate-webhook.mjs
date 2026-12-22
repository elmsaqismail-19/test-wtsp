// Sends fake WhatsApp webhooks to your deployed site, as Meta would.
// No packages needed, Node 18+.
//
//   node scripts/simulate-webhook.mjs https://your-app.vercel.app demo-1 customer   # a customer writes
//   node scripts/simulate-webhook.mjs https://your-app.vercel.app demo-1 reply      # the agent replies from the app
//
// Optional: WHATSAPP_APP_SECRET=... signs the request like Meta does.
// Optional: CUSTOMER=212611111111 to choose the customer number.
import crypto from "node:crypto";

const [url, phoneNumberId = "demo-1", kind = "customer"] = process.argv.slice(2);
if (!url) {
  console.error("Usage: node scripts/simulate-webhook.mjs <site-url> [phone_number_id] [customer|reply]");
  process.exit(1);
}
const customer = process.env.CUSTOMER ?? "212611111111";
const ts = String(Math.floor(Date.now() / 1000));
const id = `wamid.test-${kind}-${Date.now()}`;
const metadata = { display_phone_number: "212600000001", phone_number_id: phoneNumberId };

const change = kind === "reply"
  ? { field: "smb_message_echoes", value: { messaging_product: "whatsapp", metadata, message_echoes: [{ id, from: metadata.display_phone_number, to: customer, timestamp: ts, type: "text", text: { body: "Hello, how can I help?" } }] } }
  : { field: "messages", value: { messaging_product: "whatsapp", metadata, contacts: [{ wa_id: customer, profile: { name: "Test customer" } }], messages: [{ id, from: customer, timestamp: ts, type: "text", text: { body: "Hi, is this available?" } }] } };

const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "TEST_WABA", changes: [change] }] });
const headers = { "content-type": "application/json" };
if (process.env.WEBHOOK_TOKEN) headers["x-webhook-token"] = process.env.WEBHOOK_TOKEN;
if (process.env.WHATSAPP_APP_SECRET) {
  headers["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(body).digest("hex");
}

const res = await fetch(`${url.replace(/\/$/, "")}/api/whatsapp/webhook`, { method: "POST", headers, body });
console.log(res.status, await res.text());
