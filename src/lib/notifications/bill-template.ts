import "server-only";
import { listTemplates } from "@/lib/notifications/zoepact";
import { loadActiveTemplates } from "@/lib/notifications/template-wording";
import { ZOEPACT_TEMPLATES, type MonthlyBillTemplateKey } from "@/lib/notifications/zoepact-templates";

// Bills are sent only with v2 (last date to pay, link on bill.bsmp.in). No bill was ever
// sent with v1, so there is no old link to keep working: until Meta approves v2 this
// returns v1, and the Send bills action refuses to queue rather than send v1.
export async function monthlyBillTemplateInUse(): Promise<MonthlyBillTemplateKey> {
  const active = await loadActiveTemplates();
  if (!active.monthly_bill_link_v2.isDefault) return "monthly_bill_link_v2";

  const listed = await listTemplates();
  const approved =
    listed.ok &&
    listed.data.some((template) => template.name === ZOEPACT_TEMPLATES.monthly_bill_link_v2.zoepactName && template.status === "approved");
  return approved ? "monthly_bill_link_v2" : "monthly_bill_link_v1";
}
