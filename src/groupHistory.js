// "Compartilhar mensagens recentes": quando um admin adiciona alguém num grupo com essa opção
// ligada, o WhatsApp manda pro novo membro um pacote (messageHistoryBundle) com o histórico
// recente do grupo. A Baileys ainda não abre esse pacote; aqui abrimos na mão.
//
// Formato (o mesmo da proposta WhiskeySockets/Baileys#2936):
//   chaves  = HKDF-SHA256(mediaKey, salt vazio, info "Group History", 112 bytes)
//             iv [0:16] · cipherKey [16:48] · macKey [48:80]
//   arquivo = AES-256-CBC(...) + 10 bytes de MAC (HMAC-SHA256(macKey, iv + cifrado))
//   aberto  = zlib  ->  protobuf "GroupHistory": campo 1 = mensagens (WebMessageInfo),
//             2 = listas associadas (cada uma com mensagens no campo 1), 3/4/5 = mais mensagens

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { proto, getUrlFromDirectPath } from '@whiskeysockets/baileys';

const inflate = promisify(zlib.inflate);
const MAX = 20 * 1024 * 1024;

/** Pacote de histórico dentro da mensagem (ou null). */
export function bundleOf(msg) {
  let m = msg;
  while (m?.ephemeralMessage || m?.viewOnceMessageV2 || m?.viewOnceMessage) {
    m = m.ephemeralMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessage?.message;
  }
  return m?.messageHistoryBundle || null;
}

// ---- protobuf mínimo: só o que precisamos (campos de bytes) ----
function readVarint(buf, pos) {
  let result = 0, shift = 0, byte;
  do {
    if (pos >= buf.length) throw new Error('protobuf truncado');
    byte = buf[pos++];
    result += (byte & 0x7f) * 2 ** shift;
    shift += 7;
  } while (byte & 0x80);
  return [result, pos];
}
function* fields(buf) {
  let pos = 0;
  while (pos < buf.length) {
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const field = Math.floor(tag / 8), wire = tag & 7;
    if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      yield [field, buf.subarray(pos, pos + len)];
      pos += len;
    } else if (wire === 0) [, pos] = readVarint(buf, pos);
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error(`protobuf: tipo ${wire} inesperado`);
  }
}

/** Mensagens de dentro do pacote já aberto (GroupHistory). */
export function parseGroupHistory(plain) {
  const out = [];
  const add = bytes => { try { out.push(proto.WebMessageInfo.decode(bytes)); } catch { /* entrada estranha: pula */ } };
  for (const [field, bytes] of fields(plain)) {
    if (field === 1 || field === 3 || field === 4 || field === 5) add(bytes);
    else if (field === 2) for (const [inner, b] of fields(bytes)) if (inner === 1) add(b);
  }
  return out;
}

/** Abre um arquivo do pacote (cifrado + MAC) com a mediaKey. */
export async function decryptBundle(file, mediaKey, fileEncSha256) {
  if (fileEncSha256?.length && !crypto.createHash('sha256').update(file).digest().equals(Buffer.from(fileEncSha256))) {
    throw new Error('pacote de histórico corrompido (hash)');
  }
  const keys = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(mediaKey), Buffer.alloc(0), Buffer.from('Group History'), 112));
  const iv = keys.subarray(0, 16), cipherKey = keys.subarray(16, 48), macKey = keys.subarray(48, 80);
  const enc = file.subarray(0, file.length - 10), mac = file.subarray(file.length - 10);
  const expected = crypto.createHmac('sha256', macKey).update(iv).update(enc).digest().subarray(0, 10);
  if (!crypto.timingSafeEqual(mac, expected)) throw new Error('pacote de histórico corrompido (mac)');
  const decipher = crypto.createDecipheriv('aes-256-cbc', cipherKey, iv);
  const zipped = Buffer.concat([decipher.update(enc), decipher.final()]);
  return inflate(zipped, { maxOutputLength: MAX });
}

/** Baixa e abre o pacote; devolve as mensagens do histórico compartilhado. */
export async function downloadGroupHistory(bundle) {
  if (!bundle?.mediaKey?.length || !bundle.directPath) throw new Error('pacote de histórico sem chave/caminho');
  const res = await fetch(getUrlFromDirectPath(bundle.directPath), { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`pacote de histórico: download ${res.status}`);
  const file = Buffer.from(await res.arrayBuffer());
  if (file.length > MAX) throw new Error('pacote de histórico grande demais');
  return parseGroupHistory(await decryptBundle(file, bundle.mediaKey, bundle.fileEncSha256));
}
