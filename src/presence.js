// Conta pedidos por grupo nas últimas 24h (salvo em estado.json) para decidir
// quem recebe o aviso de "voltei" / "vou dar uma pausa".

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVISOS } from './config.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'estado.json');
const DAY = 24 * 60 * 60 * 1000;
let state = { grupos: {} };
try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); state.grupos ||= {}; } catch { /* primeira vez */ }

function prune(now = Date.now()) {
  for (const [jid, list] of Object.entries(state.grupos)) {
    const fresh = list.filter(t => now - t < DAY);
    if (fresh.length) state.grupos[jid] = fresh; else delete state.grupos[jid];
  }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(FILE, JSON.stringify(state)); } catch { } }, 2000);
}
export function flush() {
  clearTimeout(saveTimer);
  try { prune(); fs.writeFileSync(FILE, JSON.stringify(state)); } catch { }
}

/** Registra um pedido feito num grupo. */
export function recordGroupUse(jid) {
  if (!jid.endsWith('@g.us')) return;
  (state.grupos[jid] ||= []).push(Date.now());
  if (state.grupos[jid].length > 500) state.grupos[jid].splice(0, state.grupos[jid].length - 500);
  save();
}

/** Grupos que pediram pelo menos o mínimo nas últimas 24h. */
export function activeGroups() {
  if (!AVISOS.ativo) return [];
  prune();
  return Object.entries(state.grupos).filter(([, l]) => l.length >= AVISOS.minimoPedidos24h).map(([jid]) => jid);
}

/** Manda `text` para os grupos ativos, sem passar de `timeoutMs` no total. */
const MIN_GAP = 30 * 60 * 1000; // o mesmo aviso não se repete em menos de 30 min

export async function announce(sock, kind, text, mood, timeoutMs = 15000) {
  const groups = activeGroups();
  state.avisos ||= {};
  if (!groups.length || Date.now() - (state.avisos[kind] || 0) < MIN_GAP) return 0;
  state.avisos[kind] = Date.now();
  flush();
  let sent = 0;
  const work = (async () => {
    for (const jid of groups) {
      try { await sock.sendMessage(jid, { text, mood }); sent++; } catch { /* grupo saiu/bloqueou: ignora */ }
      await new Promise(r => setTimeout(r, 400)); // não dispara tudo de uma vez
    }
  })();
  await Promise.race([work, new Promise(r => setTimeout(r, timeoutMs))]);
  return sent;
}
