"use client";

import { useState } from "react";
import { DeliveryBoard } from "@/app/whatsapp/delivery-board";
import { FormInput } from "@/components/admin/form-input";

// Today in India as YYYY-MM-DD, so the date box opens on the right day wherever the browser is.
function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// Who was delivered milk on a day and whether their delivery message has gone, by route
// or vehicle, with one press to send for a whole group.
export function TodayPanel({ canSend, initialDay }: { canSend: boolean; initialDay?: string }) {
  const [day, setDay] = useState(() => initialDay ?? todayIst());

  return (
    <div className="space-y-3">
      <div className="min-w-0 sm:max-w-xs">
        <FormInput label="Delivery date" type="date" value={day} onChange={(event) => event.target.value && setDay(event.target.value)} />
      </div>
      <DeliveryBoard key={day} day={day} canSend={canSend} />
    </div>
  );
}
