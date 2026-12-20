// Gera assets/acervo.ico a partir de assets/logo.png.
// Corta as margens transparentes para o desenho não ficar minúsculo no ícone.
// Uso: node scripts/gerar-icone.mjs   (rode de novo se trocar o logo)
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'assets', 'logo.png');
const OUT = path.join(ROOT, 'assets', 'acervo.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

const SMALL_MAX = 64; // até aqui o logo inteiro fica fino demais; usa só a parte central

const trimmed = await sharp(SRC).ensureAlpha().trim({ threshold: 1 }).png().toBuffer();

// Parte central = maior bloco contínuo de colunas com desenho (no logo atual, o rostinho).
async function centerPiece(png) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const runs = []; let start = -1;
  for (let x = 0; x <= info.width; x++) {
    let filled = false;
    for (let y = 0; x < info.width && y < info.height && !filled; y++) filled = data[(y * info.width + x) * 4 + 3] > 128;
    if (filled && start < 0) start = x;
    if (!filled && start >= 0) { runs.push([start, x - 1]); start = -1; }
  }
  const [a, b] = runs.reduce((best, r) => (r[1] - r[0] > best[1] - best[0] ? r : best));
  return sharp(png).extract({ left: a, top: 0, width: b - a + 1, height: info.height })
    .trim({ threshold: 1 }).png().toBuffer();
}
const small = await centerPiece(trimmed);

const images = await Promise.all(SIZES.map(size => {
  const pad = size <= 32 ? 0 : Math.round(size * 0.04); // ícones pequenos: sem margem nenhuma
  return sharp(size <= SMALL_MAX ? small : trimmed)
    .resize(size - pad * 2, size - pad * 2, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png().toBuffer();
}));

// ICO com PNGs embutidos (Windows Vista em diante).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(SIZES.length, 4);
let offset = 6 + 16 * SIZES.length;
const entries = SIZES.map((size, i) => {
  const e = Buffer.alloc(16);
  e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size;
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i].length, 8); e.writeUInt32LE(offset, 12);
  offset += images[i].length;
  return e;
});
await fs.writeFile(OUT, Buffer.concat([header, ...entries, ...images]));
const meta = await sharp(trimmed).metadata();
console.log(`Ícone gerado: ${OUT} (desenho recortado para ${meta.width}x${meta.height})`);
