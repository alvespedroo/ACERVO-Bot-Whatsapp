// Assinatura da figurinha (nome do pacote que o WhatsApp mostra ao tocar nela).
// Fica num bloco EXIF dentro do WebP, com um JSON na tag 0x5741.

export const STICKER_PACK = 'ᴀᴄᴇʀᴠᴏ ♬.ᐟ'; // letras em versalete unicode (ᴀ ᴄ ᴇ ʀ ᴠ ᴏ)
export const STICKER_AUTHOR = '';

function exifFor(pack, author) {
  const json = Buffer.from(JSON.stringify({
    'sticker-pack-id': 'acervo-bot',
    'sticker-pack-name': pack,
    'sticker-pack-publisher': author,
    'emojis': ['']
  }), 'utf8');
  const header = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00,
    0x41, 0x57, 0x07, 0x00, 0, 0, 0, 0, 0x16, 0x00, 0x00, 0x00]);
  header.writeUInt32LE(json.length, 14);
  return Buffer.concat([header, json]);
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'ascii');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

function readChunks(webp) {
  if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('arquivo não é WebP.');
  }
  const chunks = []; let pos = 12;
  while (pos + 8 <= webp.length) {
    const type = webp.toString('ascii', pos, pos + 4);
    const size = webp.readUInt32LE(pos + 4);
    chunks.push({ type, data: webp.subarray(pos + 8, pos + 8 + size) });
    pos += 8 + size + (size % 2);
  }
  return chunks;
}

// Tamanho real da imagem para montar o cabeçalho VP8X de WebP simples.
function simpleSize({ type, data }) {
  if (type === 'VP8 ') return [data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff, false];
  // VP8L: 14 bits largura-1, 14 bits altura-1, 1 bit alpha
  const bits = data.readUInt32LE(1);
  return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, !!((bits >> 28) & 1)];
}

/** Devolve o WebP com a assinatura (substitui uma assinatura anterior, se houver). */
export function addStickerMetadata(webp, pack = STICKER_PACK, author = STICKER_AUTHOR) {
  let chunks = readChunks(webp).filter(c => c.type !== 'EXIF');

  if (chunks[0].type !== 'VP8X') {
    const image = chunks.find(c => c.type === 'VP8 ' || c.type === 'VP8L');
    if (!image) throw new Error('WebP sem imagem.');
    const [w, h, alphaL] = simpleSize(image);
    const vp8x = Buffer.alloc(10);
    vp8x[0] = (alphaL || chunks.some(c => c.type === 'ALPH')) ? 0x10 : 0;
    vp8x.writeUIntLE(w - 1, 4, 3);
    vp8x.writeUIntLE(h - 1, 7, 3);
    chunks = [{ type: 'VP8X', data: vp8x }, ...chunks];
  } else {
    chunks[0] = { type: 'VP8X', data: Buffer.from(chunks[0].data) };
  }
  chunks[0].data[0] |= 0x08; // flag "tem EXIF"
  chunks.push({ type: 'EXIF', data: exifFor(pack, author) });

  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...chunks.map(c => chunk(c.type, c.data))]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}
