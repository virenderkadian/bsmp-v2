import type { FailedMessage } from "@/lib/notifications/outbox";

export type FailureGroup = { reason: string; unconfirmed: boolean; messages: FailedMessage[] };

// Failed messages gathered by their reason, the commonest first.
export function groupFailures(failed: FailedMessage[]): FailureGroup[] {
  const groups = new Map<string, FailedMessage[]>();
  for (const message of failed) {
    const reason = message.lastError?.trim() || "Unknown error";
    const list = groups.get(reason);
    if (list) list.push(message);
    else groups.set(reason, [message]);
  }

  return [...groups.entries()]
    .map(([reason, messages]) => ({ reason, unconfirmed: reason.startsWith("UNCONFIRMED"), messages }))
    .sort((a, b) => b.messages.length - a.messages.length);
}
