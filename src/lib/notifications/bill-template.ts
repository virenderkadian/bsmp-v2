import "server-only";
import { listTemplates } from "@/lib/notifications/zoepact";
import { loadActiveTemplates } from "@/lib/notifications/template-wording";
import { ZOEPACT_TEMPLATES, type MonthlyBillTemplateKey } from "@/lib/notifications/zoepact-templates";

// A template is usable once a reworded version of it has been switched on (which
// requires approval), or Meta shows its built-in name as approved.
async function isApproved(key: "monthly_bill_link_v2" | "monthly_bill_image_v1"): Promise<boolean> {
  const active = await loadActiveTemplates();
  if (!active[key].isDefault) return true;

  const listed = await listTemplates();
  return listed.ok && listed.data.some((template) => template.name === ZOEPACT_TEMPLATES[key].zoepactName && template.status === "approved");
}

// Bills are sent only with v2 (last date to pay, link on bill.bsmp.in). No bill was ever
// sent with v1, so there is no old link to keep working: until Meta approves v2 this
// returns v1, and the Send bills action refuses to queue rather than send v1.
export async function monthlyBillTemplateInUse(): Promise<MonthlyBillTemplateKey> {
  return (await isApproved("monthly_bill_link_v2")) ? "monthly_bill_link_v2" : "monthly_bill_link_v1";
}

// The same message with a picture of the bill on top. Chosen per run on the Send bills
// tab; usable only once Meta has approved bsmp_monthly_bill_image_v1.
export async function monthlyBillImageTemplateReady(): Promise<boolean> {
  return isApproved("monthly_bill_image_v1");
}
