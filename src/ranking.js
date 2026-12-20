// Rankings por grupo: !mensagens (quem mais manda mensagem) e !ranking (quem mais pede
// figurinha / download). Cada grupo tem o próprio histórico, separado.
//
// Conta a conversa inteira de cada grupo acompanhado:
//  - histórico antigo: o bot pede ao SEU celular as mensagens mais velhas, 50 por vez
//    (o mesmo que o WhatsApp Web faz quando você rola a conversa pra cima), um grupo por vez;
//  - mensagens novas: contadas na hora.
// Grupos acompanhados: o principal (RANKING.grupo) e qualquer grupo onde alguém usar
// !ranking / !mensagens. Cada mensagem conta uma vez só (pelo id). Tudo fica em ranking.json.
// A tela do terminal só mostra números, nunca nomes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { proto, jidNormalizedUser, isLidUser, getContentType } from '@whiskeysockets/baileys';
import { RANKING } from './config.js';
import { ASSINATURA, ROSTOS } from './voice.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ranking.json');
const ON_DEMAND = proto.HistorySync.HistorySyncType.ON_DEMAND;

const blankGroup = nome => ({
  nome: nome || null,
  pessoas: {},  // id -> { nome, msgs, figurinha, som, download, total }
  ids: [],      // mensagens já contadas
  pids: [],     // pedidos já contados (separado: um "!sb" editado pra "!s" vira pedido depois)
  historico: { maisAntiga: null, completo: false, desde: null, diag: {} }
});

// v1 (só pedidos, só um grupo) não tinha as mensagens: começa do zero e relê o histórico.
let data = { versao: 2, principal: null, grupos: {} };
try {
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  if (saved.versao === 2) data = saved;
  else if (saved.grupo) data.principal = saved.grupo;
} catch { /* primeira vez */ }

const sets = new Map(); // jid -> { ids: Set, pids: Set }
function setsOf(jid) {
  let s = sets.get(jid);
  if (!s) { const g = data.grupos[jid]; s = { ids: new Set(g.ids), pids: new Set(g.pids) }; sets.set(jid, s); }
  return s;
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 4000);
}
export function flush() {
  clearTimeout(saveTimer);
  try { fs.writeFileSync(FILE, JSON.stringify(data)); } catch { }
}

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function unwrap(m) {
  while (m?.ephemeralMessage || m?.viewOnceMessageV2 || m?.viewOnceMessage || m?.documentWithCaptionMessage) {
    m = m.ephemeralMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessage?.message || m.documentWithCaptionMessage?.message;
  }
  return m;
}
const textOf = m => (m?.conversation || m?.extendedTextMessage?.text || m?.imageMessage?.caption ||
  m?.videoMessage?.caption || m?.documentMessage?.caption || '');
const tsOf = message => Number(message.messageTimestamp?.low ?? message.messageTimestamp ?? 0);

// não são mensagens de alguém: edição, apagar, reação, voto, chaves...
const NOT_MESSAGE = new Set(['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage',
  'pollUpdateMessage', 'encReactionMessage', 'keepInChatMessage', 'messageContextInfo', 'editedMessage',
  'messageHistoryBundle', 'messageHistoryNotice']); // pacote/aviso de histórico compartilhado

export const mainJid = () => data.principal;
export const isTracked = jid => !!data.grupos[jid];

/** Passa a acompanhar um grupo (o histórico dele começa a ser lido). */
export function track(jid, nome) {
  if (!jid?.endsWith('@g.us')) return;
  if (!data.grupos[jid]) { data.grupos[jid] = blankGroup(nome); save(); }
  else if (nome) data.grupos[jid].nome = nome;
}

/** Acha o grupo principal pelo nome (uma vez; depois fica salvo) e atualiza os nomes. */
export async function findGroup(sock) {
  try {
    const groups = await sock.groupFetchAllParticipating();
    const hit = Object.values(groups || {}).find(g => norm(g.subject) === norm(RANKING.grupo));
    if (hit) data.principal = hit.id;
    for (const [jid, g] of Object.entries(groups || {})) if (data.grupos[jid]) data.grupos[jid].nome = g.subject;
  } catch { /* sem rede agora: usa o salvo */ }
  if (data.principal) track(data.principal, data.grupos[data.principal]?.nome || RANKING.grupo);
  return data.principal;
}

/** Mesmo membro pode aparecer como número ou como @lid: usa sempre o @lid quando dá. */
async function personOf(sock, key) {
  if (key.fromMe) return 'dono';
  let id = key.participant || key.remoteJid;
  if (!isLidUser(id)) {
    if (isLidUser(key.participantAlt)) id = key.participantAlt;
    else {
      // pergunta ao WhatsApp no máximo 5s; sem resposta, conta pelo número mesmo
      const ask = sock.signalRepository?.lidMapping?.getLIDForPN?.(id);
      try { id = (await Promise.race([ask, new Promise(r => setTimeout(r, 5000, null))])) || id; } catch { }
    }
  }
  return jidNormalizedUser(id) || id;
}

/** Guarda a mensagem mais antiga conhecida do grupo (ponto de partida do histórico). */
function noteOldest(g, message) {
  const ts = tsOf(message);
  const old = g.historico.maisAntiga;
  if (!ts || (old && old.ts <= ts)) return false;
  const { remoteJid, fromMe, id, participant } = message.key;
  g.historico.maisAntiga = { key: { remoteJid, fromMe, id, participant }, ts };
  return true;
}

/** Resposta do próprio bot (sai do seu número, mas não é você conversando). */
function isBotOutput(message, m, type) {
  if (!message.key.fromMe) return false;
  const text = textOf(m);
  if (text.startsWith(ASSINATURA) || Object.values(ROSTOS).some(r => text.startsWith(r))) return true;
  const quoted = m[type]?.contextInfo?.quotedMessage;
  return !!quoted && textOf(unwrap(quoted)).trim().startsWith('!') && ['stickerMessage', 'imageMessage', 'videoMessage', 'audioMessage'].includes(type);
}

/** Conta a mensagem (e o pedido, se for um) num grupo acompanhado. */
export async function count(sock, message) {
  const key = message?.key;
  const g = data.grupos[key?.remoteJid];
  if (!g || !key.id) return false;
  if (!g.historico.maisAntiga) noteOldest(g, message);
  const m = unwrap(message.message);
  const type = m && getContentType(m);
  if (!type || NOT_MESSAGE.has(type) || message.messageStubType) return false;

  // decide tudo antes do primeiro await (a mesma mensagem pode chegar 2x ao mesmo tempo)
  const s = setsOf(key.remoteJid);
  const isMsg = !s.ids.has(key.id) && !isBotOutput(message, m, type);
  const text = textOf(m).trim().replace(/^[!！]\s*/, '!');
  const tipo = text.startsWith('!') ? RANKING.contar[norm(text.split(/\s+/)[0])] : null;
  const isPedido = !!tipo && !s.pids.has(key.id);
  if (!isMsg && !isPedido) return false;
  if (isMsg) { s.ids.add(key.id); g.ids.push(key.id); }
  if (isPedido) { s.pids.add(key.id); g.pids.push(key.id); }

  const who = await personOf(sock, key);
  const p = g.pessoas[who] ||= { nome: null, msgs: 0, figurinha: 0, som: 0, download: 0, total: 0 };
  if (isMsg) p.msgs++;
  if (isPedido) { p[tipo]++; p.total++; }
  if (key.fromMe) p.nome = sock.user?.name || p.nome;
  else if (message.pushName) p.nome = message.pushName;
  const ts = tsOf(message);
  if (ts && (!g.historico.desde || ts < g.historico.desde)) g.historico.desde = ts;
  save();
  return true;
}

/**
 * Mensagens do histórico que o admin compartilhou ao adicionar você no grupo
 * ("compartilhar mensagens recentes"). Passa a acompanhar o grupo e conta tudo.
 */
export async function importShared(sock, jid, messages, nome) {
  track(jid, nome);
  const g = data.grupos[jid];
  if (!g) return 0;
  let n = 0;
  for (const m of messages) {
    if (!m?.key?.id) continue;
    m.key.remoteJid ||= jid;
    if (m.key.remoteJid !== jid) continue;
    if (await count(sock, m)) n++;
    noteOldest(g, m); // o histórico antigo continua a partir da mensagem mais velha do pacote
  }
  const d = g.historico.diag ||= {};
  d.pacotes = (d.pacotes || 0) + 1;
  d.doPacote = (d.doPacote || 0) + n;
  flush();
  return n;
}

// ---------- histórico antigo (um grupo por vez) ----------
const waiters = new Set();
let running = false, current = null, lastFail = 0;

/** Ligar em sock.ev 'messaging-history.set'. */
export async function onHistory(sock, { messages = [], syncType }) {
  let moved = false;
  for (const message of messages) {
    const g = data.grupos[message?.key?.remoteJid];
    if (!g) continue;
    await count(sock, message);
    if (noteOldest(g, message) && message.key.remoteJid === current) moved = true;
  }
  if (syncType === ON_DEMAND && current) {
    const d = data.grupos[current].historico.diag ||= {};
    d.respostas = (d.respostas || 0) + 1;
    d.ultimaResposta = new Date().toISOString();
    for (const w of [...waiters]) w(moved);
  }
  save();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pendingGroups = () => Object.entries(data.grupos)
  .filter(([, g]) => !g.historico.completo && g.historico.maisAntiga)
  .sort(([a], [b]) => (b === data.principal) - (a === data.principal))
  .map(([jid]) => jid);

/** Lê o histórico dos grupos (principal primeiro), do mais novo pro mais velho. Retoma de onde parou. */
export async function backfill(sock, progress = () => {}, force = false) {
  if (running || !pendingGroups().length) return;
  if (!force && Date.now() - lastFail < RANKING.tentarDeNovoMinutos * 60 * 1000) return; // celular não respondeu há pouco
  running = true;
  lastFail = 0;
  try {
    for (let jid; (jid = pendingGroups()[0]);) {
      current = jid;
      if (!(await readGroup(sock, data.grupos[jid], progress))) { lastFail = Date.now(); break; } // celular não responde: tenta depois
    }
  } finally {
    running = false;
    current = null;
    flush();
    progress(status());
  }
}

async function readGroup(sock, g, progress) {
  let falhas = 0;
  while (!g.historico.completo) {
    if (falhas >= 3) return false;
    const anchor = g.historico.maisAntiga;
    const answer = new Promise(resolve => {
      const done = v => { waiters.delete(done); clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => done(null), 60000);
      waiters.add(done);
    });
    const d = g.historico.diag ||= {};
    d.pedidos = (d.pedidos || 0) + 1;
    try { await sock.fetchMessageHistory(50, anchor.key, anchor.ts * 1000); }
    catch (e) { d.ultimoErro = String(e?.message || e).slice(0, 200); falhas++; await sleep(10000); continue; }
    const moved = await answer;
    if (moved === null) { d.semResposta = (d.semResposta || 0) + 1; falhas++; continue; } // celular offline?
    falhas = 0;
    if (!moved) g.historico.completo = true; // não veio nada mais velho: chegou no começo
    save();
    progress(status());
    await sleep(RANKING.esperaSegundos * 1000);
  }
  return true;
}

/** Relê o histórico de um grupo (nada conta duas vezes). */
export function restart(sock, jid, progress) {
  if (data.grupos[jid]) data.grupos[jid].historico.completo = false;
  return backfill(sock, progress, true);
}

// ---------- textos ----------
const fmtDate = ts => new Date(ts * 1000).toLocaleDateString('pt-BR');
const fmtNum = n => n.toLocaleString('pt-BR');
const pct = (n, total) => total ? `${Math.round((n / total) * 100)}%` : '';
const plural = (n, um, varios) => `${fmtNum(n)} ${n === 1 ? um : varios}`;

/** Resumo pra tela (só números). */
export function status(lendo = running) {
  const g = data.grupos[data.principal];
  if (!g) return 'procurando o grupo…';
  const people = Object.values(g.pessoas);
  const msgs = people.reduce((s, p) => s + p.msgs, 0);
  const pedidos = people.reduce((s, p) => s + p.total, 0);
  const others = Object.keys(data.grupos).length - 1;
  const where = g.historico.completo ? 'conversa inteira' : running || lendo ? 'lendo histórico' : 'ao vivo';
  return `${fmtNum(msgs)} msgs · ${fmtNum(pedidos)} pedidos · ${where}${others > 0 ? ` · +${others} grupo(s)` : ''}`;
}

const MEDALHAS = ['🥇', '🥈', '🥉'];
const LINHA = '┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈';

/**
 * kind 'mensagens' (quem mais manda mensagem) ou 'pedidos' (figurinha / som / download).
 * Devolve { text, mentions }; o texto usa emoji de medalha (mandar com { emoji: true }).
 */
export async function rankingMessage(sock, jid, requesterKey, kind) {
  const g = data.grupos[jid];
  const field = kind === 'mensagens' ? 'msgs' : 'total';
  const nomeGrupo = g?.nome || 'este grupo';
  const titulo = kind === 'mensagens' ? `🏆 pódio de mensagens\n${nomeGrupo}` : `🏆 pódio de pedidos\n${nomeGrupo}`;
  const list = Object.entries(g?.pessoas || {}).filter(([, p]) => p[field] > 0)
    .sort((a, b) => b[1][field] - a[1][field] || // empate: ordem alfabética
      (a[1].nome || a[0]).localeCompare(b[1].nome || b[0], 'pt-BR', { numeric: true, sensitivity: 'base' }));
  const total = list.reduce((s, [, p]) => s + p[field], 0);
  const h = g?.historico || {};
  const leitura = h.completo
    ? `📚 conversa inteira${h.desde ? `, desde ${fmtDate(h.desde)}` : ''}`
    : running && current === jid
      ? `⏳ lendo o histórico${h.maisAntiga ? ` (já cheguei em ${fmtDate(h.maisAntiga.ts)})` : ''}`
      : `📚 contando desde ${fmtDate(h.desde || h.maisAntiga?.ts || Date.now() / 1000)}`;

  if (!total) {
    const nada = kind === 'mensagens' ? 'ainda não contei nenhuma mensagem' : 'ainda não achei nenhum pedido';
    return { text: `${titulo}\n\n${nada}\n${leitura}`, mentions: [] };
  }

  const mentions = [];
  // RANKING.marcar: todo mundo vem marcado com @ (o WhatsApp mostra o nome de cada um)
  const nameOf = (id, p) => {
    const jid = id === 'dono' ? jidNormalizedUser(sock.user?.lid || sock.user?.id || '') : id;
    if ((RANKING.marcar || !p.nome) && jid?.includes('@')) {
      if (!mentions.includes(jid)) mentions.push(jid);
      return '@' + jid.split('@')[0];
    }
    const nome = p.nome || 'alguém';
    return nome.length > 22 ? nome.slice(0, 21) + '…' : nome;
  };
  const unidade = n => kind === 'mensagens' ? plural(n, 'mensagem', 'mensagens') : plural(n, 'pedido', 'pedidos');
  const detalhe = p => [
    p.figurinha && plural(p.figurinha, 'figurinha', 'figurinhas'),
    p.som && `${fmtNum(p.som)} com som`,
    p.download && plural(p.download, 'download', 'downloads')
  ].filter(Boolean).join(' · ');

  const lines = [titulo, ''];
  const limit = kind === 'mensagens' ? (RANKING.topMensagens || list.length) : RANKING.top;
  const top = list.slice(0, limit);
  top.slice(0, 3).forEach(([id, p], i) => {
    const nome = nameOf(id, p);
    lines.push(`${MEDALHAS[i]} ${nome.startsWith('@') ? nome : `*${nome}*`}`); // menção não vai em negrito
    lines.push(`      ${unidade(p[field])} · ${pct(p[field], total)}`);
    if (kind === 'pedidos' && detalhe(p)) lines.push(`      ${detalhe(p)}`);
  });
  if (top.length > 3) {
    lines.push('');
    top.slice(3).forEach(([id, p], i) => lines.push(`✦ ${i + 4}º ${nameOf(id, p)} ⇢ ${fmtNum(p[field])}`));
  }

  lines.push('', LINHA);
  lines.push(`✦ total ⇢ ${unidade(total)}`);
  if (kind === 'pedidos') {
    const sum = k => list.reduce((s, [, p]) => s + p[k], 0);
    const d = detalhe({ figurinha: sum('figurinha'), som: sum('som'), download: sum('download') });
    if (d) lines.push(`✦ ${d}`);
  }
  lines.push(`✦ ${plural(list.length, 'pessoa', 'pessoas')}`);
  lines.push(leitura);
  return { text: lines.join('\n'), mentions };
}
