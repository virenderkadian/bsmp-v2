import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // HarfBuzz (Hindi text in the WhatsApp bill picture, src/lib/shaped-text.ts) loads a
  // WebAssembly file next to itself; bundling breaks that, so Node loads it as is.
  serverExternalPackages: ["harfbuzzjs"],
  // The bill picture reads its fonts from disk at request time, and HarfBuzz its engine;
  // make sure both ship with that function.
  outputFileTracingIncludes: {
    "/b/*/bill.png": ["./assets/fonts/*.ttf", "./node_modules/harfbuzzjs/dist/harfbuzz.wasm"],
  },
};

export default nextConfig;
