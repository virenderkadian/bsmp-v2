import { describe, expect, it } from "vitest";
import { groupFailures } from "@/app/whatsapp/outbox-view";

const failed = (id: string, lastError: string | null) => ({ id, customerCode: id, customerName: id, recipient: "91", attempts: 1, lastError, createdAt: new Date() });

describe("outbox failures", () => {
  it("groups by reason, commonest first, and marks unconfirmed sends", () => {
    const groups = groupFailures([failed("a", "Bad number"), failed("b", "UNCONFIRMED: timed out"), failed("c", "UNCONFIRMED: timed out"), failed("d", null)]);
    expect(groups.map((group) => [group.reason, group.messages.length, group.unconfirmed])).toEqual([
      ["UNCONFIRMED: timed out", 2, true],
      ["Bad number", 1, false],
      ["Unknown error", 1, false],
    ]);
  });
});
