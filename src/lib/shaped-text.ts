import "server-only";

// Draws a paragraph that may contain Hindi as an SVG picture, for the WhatsApp bill
// picture (src/app/b/[token]/bill.png).
//
// next/og (Satori) lays text out without a shaping engine, so Hindi comes out wrong:
// the vowel sign of "बिल" lands after the letter, conjuncts fall apart. HarfBuzz, the
// shaping engine browsers and Android use, gets it right. It turns each word into
// positioned glyph outlines, the words are wrapped into lines here, and the result is
// handed to Satori as an <img>. Words with Hindi in them use the Devanagari font,
// the rest the Latin one.

export type ShapedTextFonts = { latin: Uint8Array; devanagari: Uint8Array };

export type ShapedText = { dataUrl: string; width: number; height: number };

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/;

// Greedy line filling: which words go on which line, given each word's width. A word
// wider than the line gets a line of its own rather than being cut.
export function wrapWords(widths: number[], spaceWidth: number, maxWidth: number): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let used = 0;
  widths.forEach((width, index) => {
    const needed = line.length === 0 ? width : used + spaceWidth + width;
    if (line.length > 0 && needed > maxWidth) {
      lines.push(line);
      line = [index];
      used = width;
    } else {
      line.push(index);
      used = needed;
    }
  });
  if (line.length > 0) lines.push(line);
  return lines;
}

type HarfBuzz = typeof import("harfbuzzjs");
type LoadedFont = { font: InstanceType<HarfBuzz["Font"]>; upem: number };

let engine: Promise<{ hb: HarfBuzz; fonts: Map<Uint8Array, LoadedFont> }> | null = null;

// The engine is loaded the first time a picture needs it, then kept.
function loadEngine() {
  engine ??= import("harfbuzzjs")
    .then((hb) => ({ hb, fonts: new Map<Uint8Array, LoadedFont>() }))
    .catch((error) => {
      engine = null;
      throw error;
    });
  return engine;
}

function fontFor(hb: HarfBuzz, cache: Map<Uint8Array, LoadedFont>, data: Uint8Array): LoadedFont {
  let loaded = cache.get(data);
  if (!loaded) {
    const face = new hb.Face(new hb.Blob(data));
    loaded = { font: new hb.Font(face), upem: face.upem };
    cache.set(data, loaded);
  }
  return loaded;
}

type ShapedWord = { width: number; paths: Array<{ d: string; x: number; y: number }>; scale: number };

function shapeWord(hb: HarfBuzz, { font, upem }: LoadedFont, word: string, fontSize: number): ShapedWord {
  const buffer = new hb.Buffer();
  buffer.addText(word);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  const scale = fontSize / upem;
  const infos = buffer.getGlyphInfos();
  const positions = buffer.getGlyphPositions();
  let pen = 0;
  const paths: ShapedWord["paths"] = [];
  infos.forEach((info, index) => {
    const position = positions[index];
    const d = font.glyphToPath(info.codepoint);
    if (d) paths.push({ d, x: (pen + position.xOffset) * scale, y: position.yOffset * scale });
    pen += position.xAdvance;
  });
  return { width: pen * scale, paths, scale };
}

const round = (value: number) => Math.round(value * 100) / 100;

export async function shapedTextImage(
  text: string,
  options: { fonts: ShapedTextFonts; fontSize: number; color: string; maxWidth: number; lineHeight?: number },
): Promise<ShapedText | null> {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;

  const { hb, fonts } = await loadEngine();
  const latin = fontFor(hb, fonts, options.fonts.latin);
  const devanagari = fontFor(hb, fonts, options.fonts.devanagari);
  const shaped = words.map((word) => shapeWord(hb, DEVANAGARI.test(word) ? devanagari : latin, word, options.fontSize));
  const spaceWidth = options.fontSize * 0.28;
  const lineHeight = options.lineHeight ?? options.fontSize * 1.6;
  const lines = wrapWords(
    shaped.map((word) => word.width),
    spaceWidth,
    options.maxWidth,
  );

  // Baseline sits about three quarters down each line, leaving room for vowel signs above and below.
  const glyphs: string[] = [];
  let widest = 0;
  lines.forEach((line, lineIndex) => {
    const baseline = lineIndex * lineHeight + lineHeight * 0.74;
    let x = 0;
    line.forEach((wordIndex, position) => {
      if (position > 0) x += spaceWidth;
      const word = shaped[wordIndex];
      for (const path of word.paths) {
        // Font outlines point y up; SVG points y down.
        glyphs.push(`<path transform="translate(${round(x + path.x)} ${round(baseline - path.y)}) scale(${word.scale} ${-word.scale})" d="${path.d}"/>`);
      }
      x += word.width;
    });
    widest = Math.max(widest, x);
  });

  const width = Math.ceil(Math.min(widest, options.maxWidth));
  const height = Math.ceil(lines.length * lineHeight);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g fill="${options.color}">${glyphs.join("")}</g></svg>`;
  return { dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, width, height };
}
