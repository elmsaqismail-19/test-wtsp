import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function saveAgent(formData: FormData) {
  "use server";
  const id = String(formData.get("id") ?? "");
  const str = (k: string) => String(formData.get(k) ?? "").trim();
  const days = DAYS.map((_, i) => i).filter((i) => formData.get(`day${i}`) === "on").join(",");
  const hhmm = (v: string, d: string) => (/^\d{2}:\d{2}$/.test(v) ? v : d);
  const data = {
    name: str("name") || "Unnamed agent",
    email: str("email"),
    phoneNumberId: str("phoneNumberId"),
    displayPhone: str("displayPhone").replace(/\D/g, "") || null,
    timezone: str("timezone") || config.reportTimezone,
    workStart: hhmm(str("workStart"), "09:00"),
    workEnd: hhmm(str("workEnd"), "18:00"),
    workDays: days || "1,2,3,4,5,6",
    active: formData.get("active") === "on",
  };
  if (!data.phoneNumberId) return;
  if (id) await prisma.agent.update({ where: { id }, data });
  else await prisma.agent.upsert({ where: { phoneNumberId: data.phoneNumberId }, create: data, update: data });
  revalidatePath("/dashboard/agents");
  revalidatePath("/dashboard");
}

type AgentForm = {
  id?: string; name: string; email: string; phoneNumberId: string; displayPhone: string | null;
  timezone: string; workStart: string; workEnd: string; workDays: string; active: boolean;
};

function AgentRow({ a, isNew }: { a: AgentForm; isNew?: boolean }) {
  const days = new Set(a.workDays.split(",").map(Number));
  const needsSetup = !isNew && (!a.email || a.name.startsWith("New number"));
  return (
    <form action={saveAgent} className={`agent-form${needsSetup ? " needs-setup" : ""}`}>
      {a.id && <input type="hidden" name="id" value={a.id} />}
      {needsSetup && <p className="setup-note">New number detected: add the agent&apos;s name and email, then save.</p>}
      <div className="fields">
        <label>Name<input name="name" defaultValue={a.name} required /></label>
        <label>Email<input name="email" type="email" defaultValue={a.email} placeholder="agent@company.com" /></label>
        <label>WhatsApp number<input name="displayPhone" defaultValue={a.displayPhone ?? ""} placeholder="212600000000" /></label>
        <label>Phone number ID<input name="phoneNumberId" defaultValue={a.phoneNumberId} required readOnly={!isNew} /></label>
        <label>Starts<input name="workStart" type="time" defaultValue={a.workStart} /></label>
        <label>Ends<input name="workEnd" type="time" defaultValue={a.workEnd} /></label>
        <label>Time zone<input name="timezone" defaultValue={a.timezone} /></label>
      </div>
      <div className="fields-row">
        <span className="muted small">Working days</span>
        {DAYS.map((d, i) => (
          <label key={d} className="check"><input type="checkbox" name={`day${i}`} defaultChecked={days.has(i)} />{d}</label>
        ))}
        <label className="check"><input type="checkbox" name="active" defaultChecked={a.active} />Tracked</label>
        <button type="submit">{isNew ? "Add agent" : "Save"}</button>
      </div>
    </form>
  );
}

export default async function AgentsPage() {
  const agents = await prisma.agent.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] });
  const blank: AgentForm = {
    name: "", email: "", phoneNumberId: "", displayPhone: "", timezone: config.reportTimezone,
    workStart: "09:00", workEnd: "18:00", workDays: "1,2,3,4,5,6", active: true,
  };
  return (
    <main className="page">
      <header className="top">
        <div>
          <h1>Agents</h1>
          <p className="muted">Each agent is one WhatsApp number. A number appears here by itself when its first message arrives.</p>
        </div>
        <nav className="date-nav"><a href="/dashboard" style={{ width: "auto", padding: "0 12px" }}>← Dashboard</a></nav>
      </header>
      <section className="card">
        <h2>Agents ({agents.length})</h2>
        {agents.length === 0 && <p className="muted">No agents yet. Send a WhatsApp message to a connected number, or add one below.</p>}
        {agents.map((a) => <AgentRow key={a.id} a={a} />)}
      </section>
      <section className="card">
        <h2>Add an agent manually</h2>
        <p className="muted small">The phone number ID is shown in 360dialog (or Meta) for the connected number.</p>
        <AgentRow a={blank} isNew />
      </section>
    </main>
  );
}
