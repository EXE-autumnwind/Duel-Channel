

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { decode, init as initPng } from '@jsquash/png/decode.js';
import encode, { init as initWebp } from '@jsquash/webp/encode.js';

const require = createRequire(import.meta.url);
let ready = null;

function load() {
  if (!ready) {
    const wasm = (p) => WebAssembly.compile(readFileSync(require.resolve(p)));
    ready = Promise.all([
      wasm('@jsquash/png/codec/pkg/squoosh_png_bg.wasm').then((m) => initPng(m)),
      wasm('@jsquash/webp/codec/enc/webp_enc.wasm').then((m) => initWebp(m)),
    ]);
  }
  return ready;
}

export async function pngToWebp(png, quality = 90) {
  await load();
  const img = await decode(png);
  return Buffer.from(await encode(img, { quality, method: 6, alpha_quality: 100 }));
}
