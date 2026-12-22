import type { ScoredRequest } from "./scoring";
import type { ChatDetail } from "./email-templates";

export function toDetail(r: ScoredRequest): ChatDetail {
  return {
    customer: r.customer,
    customerName: r.customerName,
    receivedAt: r.receivedAt.toISOString(),
    repliedAt: r.repliedAt?.toISOString() ?? null,
    waitSeconds: Math.round(r.waitSeconds),
    status: r.status,
  };
}
