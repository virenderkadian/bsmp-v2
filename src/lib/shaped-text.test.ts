import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { billImageFooterText } from "@/lib/city-settings.shared";
import { shapedTextImage, wrapWords } from "@/lib/shaped-text";

const font = (file: string) => new Uint8Array(readFileSync(join(process.cwd(), "assets/fonts", file)));
const fonts = { latin: font("NotoSans-Regular.ttf"), devanagari: font("NotoSansDevanagari-Regular.ttf") };

describe("wrapWords", () => {
  it("fills each line before starting the next", () => {
    // 25 + 10 + 25 + 10 + 25 = 95 fits; a fourth word would need 130.
    expect(wrapWords([25, 25, 25, 25], 10, 100)).toEqual([[0, 1, 2], [3]]);
  });

  it("gives a word wider than the line a line of its own", () => {
    expect(wrapWords([20, 150, 20], 10, 100)).toEqual([[0], [1], [2]]);
  });

  it("returns nothing for no words", () => {
    expect(wrapWords([], 10, 100)).toEqual([]);
  });
});

describe("shapedTextImage", () => {
  it("draws Hindi and English as an SVG picture within the width", async () => {
    const image = await shapedTextImage("प्रिय ग्राहक, कृपया अपने बिल की पूर्ण पेमेंट हर माह 5 तारीख से पहले करें। Thank you.", {
      fonts,
      fontSize: 20,
      color: "#333333",
      maxWidth: 400,
    });
    expect(image).not.toBeNull();
    expect(image!.dataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(image!.width).toBeLessThanOrEqual(400);
    // Too long for one 400px line, so it wraps.
    expect(image!.height).toBeGreaterThan(32);
    const svg = Buffer.from(image!.dataUrl.split(",")[1], "base64").toString();
    expect(svg).toContain("<path");
  });

  it("puts the vowel sign of बि before the consonant, as Hindi is written", async () => {
    // In the text ि comes after ब; on the page it is drawn before it. Without shaping,
    // the first outline drawn would be ब itself.
    const paths = async (text: string) => {
      const shaped = await shapedTextImage(text, { fonts, fontSize: 20, color: "#000", maxWidth: 400 });
      const svg = Buffer.from(shaped!.dataUrl.split(",")[1], "base64").toString();
      return [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
    };
    const [ba] = await paths("ब");
    const bi = await paths("बि");
    expect(bi).toHaveLength(2);
    expect(bi[0]).not.toBe(ba);
    expect(bi[1]).toBe(ba);
  });

  it("draws nothing for blank text", async () => {
    expect(await shapedTextImage("   ", { fonts, fontSize: 20, color: "#000", maxWidth: 400 })).toBeNull();
  });
});

describe("billImageFooterText", () => {
  it("uses the bill's footer, the office's own text, or nothing, as chosen", () => {
    expect(billImageFooterText({ billImageFooter: "bill", billImageFooterText: "own" }, " पेमेंट  5 तारीख\nसे पहले ")).toBe("पेमेंट 5 तारीख से पहले");
    expect(billImageFooterText({ billImageFooter: "custom", billImageFooterText: "Pay by the 5th" }, "bill note")).toBe("Pay by the 5th");
    expect(billImageFooterText({ billImageFooter: "none", billImageFooterText: "own" }, "bill note")).toBeNull();
    expect(billImageFooterText({ billImageFooter: "bill", billImageFooterText: "" }, null)).toBeNull();
    expect(billImageFooterText({ billImageFooter: "custom", billImageFooterText: "x".repeat(400) }, null)).toHaveLength(300);
  });
});
