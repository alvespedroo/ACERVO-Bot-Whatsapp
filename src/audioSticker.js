// Figurinha com áudio NATIVA do WhatsApp (recurso em beta, nov/2026).
//
// Formato (engenharia reversa da comunidade, ainda não oficial no Baileys):
//   Message
//    └─ 134 FutureProofMessage          (envelope "134"; no modo "direto" ele não existe)
//         └─ 1 Message
//              └─ 26 StickerMessage      (WebP animado)
//                   └─ 26 AudioMessage   (Ogg/Opus)
//
// O Baileys não conhece os campos 134 nem StickerMessage.26 e os DESCARTA ao ler.
// Por isso aqui a mensagem é montada/lida em bytes crus e escrita por um encoder
// adaptado. Toda figurinha que chega também é inspecionada: se vier uma figurinha
// com som de verdade, o envelope dela é detectado e passa a ser usado.

import { proto, prepareWAMessageMedia, downloadContentFromMessage, generateWAMessageFromContent } from '@whiskeysockets/baileys';
import fs from 'node:fs/promises';
import { log as uiLog } from './ui.js';
import { forgetRecent } from './recents.js';
import path from 'node:path';

const RAW = Symbol.for('acervo.rawMessageBytes'); // Symbol enumerável sobrevive a { ...msg }
const F_STICKER = 26;          // Message.stickerMessage
const F_STICKER_AUDIO = 26;    // StickerMessage.<áudio>
const F_WRAPPER = 134;         // Message.<FutureProofMessage da figurinha com som>
const F_DEVICE_SENT = 31;      // Message.deviceSentMessage
const F_CONTEXT_INFO_MSG = 35; // Message.messageContextInfo (segredo do remetente)
const F_STICKER_CTX = 17;      // StickerMessage.contextInfo (citação/encaminhada)
const KNOWN_STICKER_FIELDS = new Set([1,2,3,4,5,6,7,8,9,10,11,12,13,16,17,18,19,20,21,22,23]);
export const LIMITS = { seconds: 15, webpBytes: 1000 * 1024, audioBytes: 256_000 };

// ---------- protobuf "na mão" ----------
function readVarint(buf, pos) {
  let result = 0n, shift = 0n, byte;
  do {
    if (pos >= buf.length) throw new Error('varint truncado');
    byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    shift += 7n;
  } while (byte & 0x80);
  return [result, pos];
}
function writeVarint(n) {
  let v = BigInt(n); const out = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v);
  return Buffer.from(out);
}
export function parseFields(buf) {
  const fields = []; let pos = 0;
  while (pos < buf.length) {
    const start = pos; let tag;
    [tag, pos] = readVarint(buf, pos);
    const no = Number(tag >> 3n), wt = Number(tag & 7n);
    if (!no) throw new Error('campo 0');
    let value;
    if (wt === 0) [value, pos] = readVarint(buf, pos);
    else if (wt === 1) { value = buf.subarray(pos, pos + 8); pos += 8; }
    else if (wt === 5) { value = buf.subarray(pos, pos + 4); pos += 4; }
    else if (wt === 2) {
      let len; [len, pos] = readVarint(buf, pos);
      value = buf.subarray(pos, pos + Number(len)); pos += Number(len);
    } else throw new Error(`wire type ${wt}`);
    if (pos > buf.length) throw new Error('mensagem truncada');
    fields.push({ no, wt, value, raw: buf.subarray(start, pos) });
  }
  return fields;
}
const lenField = (no, bytes) => Buffer.concat([writeVarint((no << 3) | 2), writeVarint(bytes.length), bytes]);
const bytesOf = (fields, no) => fields.find(f => f.no === no && f.wt === 2)?.value;

// Acha a StickerMessage dentro de uma Message, com ou sem o envelope 134.
function findSticker(msgRaw) {
  const top = parseFields(msgRaw);
  const direct = bytesOf(top, F_STICKER);
  if (direct) return { sticker: direct, envelope: 'direto' };
  const wrapper = bytesOf(top, F_WRAPPER);
  const inner = wrapper && bytesOf(parseFields(wrapper), 1);
  const wrapped = inner && bytesOf(parseFields(inner), F_STICKER);
  return wrapped ? { sticker: wrapped, envelope: '134' } : null;
}
const stickerHasAudio = st => parseFields(st).some(f => f.no === F_STICKER_AUDIO && f.wt === 2);

// Tira segredo do remetente e citação, mantendo o resto (inclusive o áudio).
function cleanMessage(msgRaw) {
  return Buffer.concat(parseFields(msgRaw).filter(f => f.no !== F_CONTEXT_INFO_MSG).map(f => {
    if (f.wt !== 2) return f.raw;
    if (f.no === F_STICKER) {
      return lenField(F_STICKER, Buffer.concat(parseFields(f.value).filter(s => s.no !== F_STICKER_CTX).map(s => s.raw)));
    }
    if (f.no === F_WRAPPER) {
      return lenField(F_WRAPPER, Buffer.concat(parseFields(f.value).map(w =>
        w.no === 1 && w.wt === 2 ? lenField(1, cleanMessage(w.value)) : w.raw)));
    }
    return f.raw;
  }));
}

function dumpTree(buf, depth = 0) {
  if (depth > 8) return '…';
  let fields;
  try { fields = parseFields(buf); } catch { return null; }
  return fields.map(f => {
    const item = { campo: f.no };
    if (f.wt === 0) item.numero = f.value.toString();
    else if (f.wt !== 2) item.bytes = `${f.value.length} bytes`;
    else {
      const txt = f.value.toString('utf8');
      const sub = f.value.length > 1 ? dumpTree(f.value, depth + 1) : null;
      if (/^[\x20-\x7e]*$/.test(txt) && f.value.length < 400) item.texto = /^https?:|^\/[ov]\//.test(txt) ? '<url oculta>' : txt;
      else if (sub) item.sub = sub;
      else item.bytes = `${f.value.length} bytes`; // chaves/hashes nunca são gravados
    }
    return item;
  });
}

// ---------- estado ----------
const rawBySha = new Map(); // sha256 da figurinha (base64) -> Message crua
const dumped = new Set();
let captureUntil = 0;
let diagDir = '';
let lastCapture = null;
let envelope = '134';
let envelopeConfirmed = false;

async function saveSettings() {
  if (!diagDir) return;
  await fs.mkdir(diagDir, { recursive: true });
  await fs.writeFile(path.join(diagDir, 'modo.json'), JSON.stringify({ envelope, confirmado: envelopeConfirmed }));
}
export function getEnvelope() { return { envelope, confirmado: envelopeConfirmed }; }
export async function setEnvelope(value) {
  envelope = value; envelopeConfirmed = false; await saveSettings();
}

function remember(msgRaw) {
  let found;
  try { found = findSticker(msgRaw); } catch { return; }
  if (!found) return;
  const sha = bytesOf(parseFields(found.sticker), 2); // fileSha256
  if (!sha) return;
  const key = sha.toString('base64');
  rawBySha.set(key, Buffer.from(msgRaw));
  if (rawBySha.size > 300) rawBySha.delete(rawBySha.keys().next().value);

  const unknown = parseFields(found.sticker).map(f => f.no).filter(n => !KNOWN_STICKER_FIELDS.has(n));
  const hasAudio = stickerHasAudio(found.sticker);
  if (hasAudio && !envelopeConfirmed && !sentByBot.has(key)) {
    envelope = found.envelope; envelopeConfirmed = true;
    saveSettings().catch(() => {});
    uiLog("info", "!sa", `formato real detectado: envelope ${envelope}`);
  }
  if (((unknown.length || found.envelope === '134') && !dumped.has(key)) || Date.now() < captureUntil) {
    dumped.add(key); captureUntil = 0;
    saveDiagnostic(msgRaw, unknown, found.envelope).catch(() => {});
  }
}

async function saveDiagnostic(msgRaw, unknown, env) {
  if (!diagDir) return;
  await fs.mkdir(diagDir, { recursive: true });
  const name = `figurinha-${Date.now()}`;
  await fs.writeFile(path.join(diagDir, `${name}.json`),
    JSON.stringify({ envelope: env, camposNovosNaFigurinha: unknown, estrutura: dumpTree(msgRaw) }, null, 2));
  lastCapture = { file: `${name}.json`, unknown, envelope: env };
  uiLog('info', '!sa', `estrutura salva em diagnostico/${name}.json`);
}

// ---------- ganchos no protobuf do Baileys ----------
export async function installAudioStickerHooks(diagnosticDir) {
  diagDir = diagnosticDir;
  try {
    const saved = JSON.parse(await fs.readFile(path.join(diagDir, 'modo.json'), 'utf8'));
    if (['134', 'direto'].includes(saved.envelope)) { envelope = saved.envelope; envelopeConfirmed = !!saved.confirmado; }
  } catch { /* primeira vez */ }

  const origDecode = proto.Message.decode;
  const origEncode = proto.Message.encode;

  proto.Message.decode = function (reader, length, ...rest) {
    const msg = origDecode.call(this, reader, length, ...rest);
    if (length === undefined && reader instanceof Uint8Array) {
      try {
        const buf = Buffer.from(reader.buffer, reader.byteOffset, reader.byteLength);
        const dsm = bytesOf(parseFields(buf), F_DEVICE_SENT);
        const inner = dsm ? bytesOf(parseFields(dsm), 2) : buf;
        if (inner) remember(inner);
      } catch { /* não é figurinha */ }
    }
    return msg;
  };

  // Mensagem marcada => escreve os bytes crus no lugar do encode normal
  // (vale também quando o Baileys embrulha em deviceSentMessage para seus aparelhos).
  proto.Message.encode = function (message, writer) {
    const raw = message?.[RAW];
    if (!raw) return origEncode.call(this, message, writer);
    let bytes = raw;
    if (message.messageContextInfo) {
      bytes = Buffer.concat([bytes, origEncode.call(this, { messageContextInfo: message.messageContextInfo }).finish()]);
    }
    const w = writer || origEncode.call(this, {});
    return w._push((val, buf, pos) => { for (let i = 0; i < val.length; i++) buf[pos + i] = val[i]; }, bytes.length, bytes);
  };
}

export function armCapture(ms = 5 * 60 * 1000) { captureUntil = Date.now() + ms; lastCapture = null; }
export function getLastCapture() { return lastCapture; }

/** Message crua (limpa) de uma figurinha citada, se tiver passado pelo bot. */
export function getRawForSticker(stickerMessage) {
  const sha = stickerMessage?.fileSha256;
  const raw = sha && rawBySha.get(Buffer.from(sha).toString('base64'));
  return raw ? cleanMessage(raw) : null;
}
export function hasNativeAudio(msgRaw) {
  try { const f = findSticker(msgRaw); return !!f && stickerHasAudio(f.sticker); } catch { return false; }
}

const sentByBot = new Set();

export async function sendRawSticker(sock, jid, msgRaw) {
  const found = findSticker(msgRaw);
  if (!found) throw new Error('dados da figurinha inválidos.');
  // stickerMessage visível só para o Baileys marcar mediatype="sticker"; o que vai é o RAW.
  const stickerMessage = proto.Message.StickerMessage.decode(found.sticker);
  await sock.relayMessage(jid, { stickerMessage, [RAW]: msgRaw }, {});
}

// Sem streamingSidecar: em 216 figurinhas reais capturadas, ~30% vêm sem ele e tocam normal,
// e um sidecar calculado errado faz o celular recusar o áudio. Mandar sem é o caminho seguro.

// ---------- reenvio sem "figurinha não está mais disponível" ----------
// Reaproveitar o link da mídia original falha quando ela expira no servidor do WhatsApp.
// Por isso, para reenviar ou salvar, o bot baixa a figurinha + o áudio e sobe tudo de novo.

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
}

/** Baixa WebP + áudio de uma figurinha com som (bytes crus) para poder reenviar com upload novo. */
export async function extractSoundParts(msgRaw) {
  const found = findSticker(msgRaw);
  if (!found) throw new Error('dados da figurinha inválidos.');
  const sticker = proto.Message.StickerMessage.decode(found.sticker);
  const audioBytes = bytesOf(parseFields(found.sticker), F_STICKER_AUDIO);
  if (!audioBytes) throw new Error('figurinha sem áudio.');
  const audio = proto.Message.AudioMessage.decode(audioBytes);
  try {
    const [webp, ogg] = await Promise.all([
      streamToBuffer(await downloadContentFromMessage(sticker, 'sticker')),
      streamToBuffer(await downloadContentFromMessage(audio, 'audio'))
    ]);
    return { webp, ogg, seconds: Number(audio.seconds) || 1, mimetype: audio.mimetype || 'audio/ogg; codecs=opus' };
  } catch (error) {
    throw Object.assign(new Error(`mídia expirada: ${error.message}`), { expired: true });
  }
}

/** contextInfo de resposta (citação) igual ao que o Baileys usa em sendMessage({ quoted }). */
function replyContext(sock, jid, quoted) {
  if (!quoted?.key?.id) return null;
  const probe = generateWAMessageFromContent(jid, { extendedTextMessage: { text: '' } }, { quoted, userJid: sock.user?.id });
  return probe.message?.extendedTextMessage?.contextInfo || null;
}

/** Sobe WebP + áudio, monta a figurinha com som e envia (respondendo `quoted`, se vier). */
export async function createSoundSticker(sock, jid, { webp, ogg, seconds, mimetype = 'audio/ogg; codecs=opus' }, quoted = null) {
  const upload = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60_000 };
  const { stickerMessage } = await prepareWAMessageMedia({ sticker: webp, isAnimated: true }, upload);
  const { audioMessage } = await prepareWAMessageMedia(
    { audio: ogg, mimetype, seconds: Math.max(1, Math.round(seconds)) }, upload);
  stickerMessage.isAnimated = true;
  stickerMessage.width = 512;
  stickerMessage.height = 512;
  const ctx = replyContext(sock, jid, quoted);
  if (ctx) stickerMessage.contextInfo = ctx;
  delete audioMessage.streamingSidecar;
  delete audioMessage.ptt; // figurinhas reais não marcam o áudio como mensagem de voz

  const stickerBytes = Buffer.concat([
    proto.Message.StickerMessage.encode(stickerMessage).finish(),
    lenField(F_STICKER_AUDIO, proto.Message.AudioMessage.encode(audioMessage).finish())
  ]);
  const msgRaw = envelope === '134'
    ? lenField(F_WRAPPER, lenField(1, lenField(F_STICKER, stickerBytes)))
    : lenField(F_STICKER, stickerBytes);

  sentByBot.add(Buffer.from(stickerMessage.fileSha256).toString('base64'));
  await sendRawSticker(sock, jid, msgRaw);
  forgetRecent(sock, stickerMessage.fileSha256); // não fica nas SUAS recentes
  return msgRaw;
}
