import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { verifyBillLink } from "@/lib/bill-link";
import { buildBillPaymentQr } from "@/lib/bill-payment-qr";
import { billImageFooterText } from "@/lib/city-settings.shared";
import { getCitySettings } from "@/lib/city-settings";
import { shapedTextImage } from "@/lib/shaped-text";
import { setCityContext } from "@/lib/city-context";
import { getMonthlyBillDetail } from "@/lib/monthly-bills";
import { prisma } from "@/lib/prisma";
import { BILL_IMAGE_HEIGHT, BILL_IMAGE_WIDTH, BillImage } from "./bill-image";

// The bill as a PNG, at /b/<token>/bill.png. WhatsApp's servers fetch it once when a
// bill message with an image on top is sent (see zoepact-sender.ts), so it is public
// like the bill page beside it and protected the same way: the signed, expiring token
// names one issued bill and nothing else. Same checks, same single bill read.

const FONT_DIR = join(process.cwd(), "assets/fonts");

// Read once per server instance, not per image.
type Fonts = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]>;
let fonts: Promise<Fonts> | null = null;

function loadFonts() {
  fonts ??= Promise.all(
    [
      ["Noto Sans", "NotoSans-Regular.ttf", 400],
      ["Noto Sans", "NotoSans-Bold.ttf", 700],
      ["Noto Sans Devanagari", "NotoSansDevanagari-Regular.ttf", 400],
      ["Noto Sans Devanagari", "NotoSansDevanagari-Bold.ttf", 700],
    ].map(async ([name, file, weight]) => ({
      name: name as string,
      data: await readFile(join(FONT_DIR, file as string)),
      weight: weight as 400 | 700,
      style: "normal" as const,
    })),
  ).catch((error) => {
    fonts = null;
    throw error;
  });
  return fonts;
}

// The regular weight of a loaded font, as bytes for HarfBuzz. The same bytes object every
// time, so HarfBuzz reuses the font it loaded instead of loading it again per picture.
const fontBytes = new WeakMap<object, Uint8Array>();
function fontData(list: Fonts, name: string): Uint8Array {
  const found = list.find((font) => font.name === name && font.weight === 400);
  if (!found) throw new Error(`Font not loaded: ${name}`);
  let bytes = fontBytes.get(found.data);
  if (!bytes) {
    bytes = new Uint8Array(found.data as ArrayBuffer);
    fontBytes.set(found.data, bytes);
  }
  return bytes;
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // Rejected before any database access, as on the bill page.
  const link = verifyBillLink(token);
  if (!link.ok) return notFound();

  const head = await prisma.monthlyBill.findUnique({
    where: { id: link.billId },
    select: { status: true, route: { select: { cityId: true } } },
  });
  if (!head || (head.status !== "GENERATED" && head.status !== "LOCKED")) return notFound();

  setCityContext(head.route.cityId);
  const { bill } = await getMonthlyBillDetail(link.billId);
  if (!bill) return new Response("Bill unavailable", { status: 503, headers: { "cache-control": "no-store" } });

  const [qrDataUrl, fontList, settings] = await Promise.all([buildBillPaymentQr(bill, 360), loadFonts(), getCitySettings(head.route.cityId)]);

  // The footer the city chose (Settings > Configuration > WhatsApp), drawn with HarfBuzz so Hindi comes out right.
  const footerText = billImageFooterText(settings, bill.businessProfile?.footerNote);
  const footer = footerText
    ? await shapedTextImage(footerText, {
        fonts: { latin: fontData(fontList, "Noto Sans"), devanagari: fontData(fontList, "Noto Sans Devanagari") },
        fontSize: 19,
        color: "#334155",
        maxWidth: BILL_IMAGE_WIDTH - 96,
      })
    : null;

  return new ImageResponse(<BillImage bill={bill} qrDataUrl={qrDataUrl} footer={footer} />, {
    width: BILL_IMAGE_WIDTH,
    height: BILL_IMAGE_HEIGHT,
    fonts: fontList,
    headers: {
      // Each message carries a freshly signed token, so a URL is one send. A short cache
      // lets a repeat fetch by WhatsApp skip the database; no-referrer as on the page.
      "cache-control": "public, max-age=300, s-maxage=3600",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
