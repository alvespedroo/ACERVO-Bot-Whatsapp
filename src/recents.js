// Tira das suas "figurinhas recentes" as figurinhas que o bot enviou.
// Usa a ação oficial de sincronização do WhatsApp (a mesma de quando você segura uma
// figurinha nas recentes e toca em "remover"): índice ["removeRecentSticker", <sha256 base64>],
// coleção regular_low, versão 7.

import { proto } from '@whiskeysockets/baileys';
import { RECENTES } from './config.js';
import { log as uiLog } from './ui.js';

const queue = [];
const queued = new Set();
let busy = false, warned = false;
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Agenda a remoção da figurinha (pelo fileSha256) das recentes. */
export function forgetRecent(sock, fileSha256) {
  if (!RECENTES.limparFigurinhasDoBot || !fileSha256 || typeof sock?.appPatch !== 'function') return;
  const hash = Buffer.from(fileSha256).toString('base64');
  if (queued.has(hash)) return;
  queued.add(hash);
  queue.push({ sock, hash, at: Date.now() });
  pump();
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const item = queue[0];
      const delay = item.at + RECENTES.esperarSegundos * 1000 - Date.now();
      if (delay > 0) await wait(delay);
      const now = Date.now();
      try {
        await item.sock.appPatch({
          syncAction: { timestamp: now, removeRecentStickerAction: { lastStickerSentTs: now } },
          index: ['removeRecentSticker', item.hash],
          type: 'regular_low',
          apiVersion: 7,
          operation: proto.SyncdMutation.SyncdOperation.SET
        });
      } catch (error) {
        if (!warned) { warned = true; uiLog('erro', 'recentes', 'não consegui limpar as recentes'); }
      }
      queue.shift();
      queued.delete(item.hash);
    }
  } finally { busy = false; }
}
