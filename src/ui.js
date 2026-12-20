// Tela do terminal: dot art (braille) do logo + painel estilo neofetch + log.
// Nunca mostra número, nome de contato ou conteúdo de mensagem (tela pronta pra foto).

import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// ===== ajuste aqui =====
export const TEMA = process.env.ACERVO_TEMA || 'escuro'; // 'escuro' ou 'claro'
const NOME = 'acervo ♬.ᐟ';
// versão vem do package.json (1.8.0 -> "1.8")
const VERSAO = (() => { try { return require('../package.json').version.replace(/\.0$/, ''); } catch { return '?'; } })();
const LOGO_COLUNAS = 58; // largura do dot art em caracteres
// =======================

const AZUL = [0x01, 0x00, 0xf4];   // #0100F4
const LAVANDA = [0x43, 0x43, 0xa3]; // #4343A3
const TEMAS = {
  // logo: [cor de cima, cor de baixo] do dot art
  claro: { fundo: [0xf1, 0xf1, 0xf7], logo: [LAVANDA, AZUL], tinta: AZUL, tinta2: LAVANDA, texto: [0x22, 0x22, 0x55], apagado: [0x9a, 0x9a, 0xc4], erro: [0xd0, 0x10, 0x60] },
  escuro: { fundo: [0x07, 0x07, 0x12], logo: [[0xff, 0xff, 0xff], [0xff, 0xff, 0xff]], tinta: [0x6a, 0x6a, 0xff], tinta2: LAVANDA, texto: [0xd4, 0xd4, 0xf4], apagado: [0x4a, 0x4a, 0x7a], erro: [0xff, 0x4d, 0x8d] }
};
const T = TEMAS[TEMA] || TEMAS.claro;

const ESC = '\x1b[';
const fg = ([r, g, b]) => `${ESC}38;2;${r};${g};${b}m`;
const bg = ([r, g, b]) => `${ESC}48;2;${r};${g};${b}m`;
const BASE = bg(T.fundo) + fg(T.texto);          // nunca usa \x1b[0m: o fundo do tema fica
const c = (cor, s) => `${fg(cor)}${s}${fg(T.texto)}`;
const b = s => `${ESC}1m${s}${ESC}22m`;
const mix = (a, z, t) => a.map((v, i) => Math.round(v + (z[i] - v) * t));
const visible = s => s.replace(/\x1b\[[0-9;]*m/g, '');
// Sem terminal (servidor rodando em segundo plano com pm2): em vez de redesenhar a tela,
// escreve uma linha simples por evento, que vai pro log (pm2 logs acervo).
const TELA = Boolean(process.stdout.isTTY);
const linha = s => process.stdout.write(`${new Date().toLocaleString('pt-BR', { hour12: false })}  ${s}\n`);

// ---------- dot art do logo ----------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGO = path.join(ROOT, 'assets', 'logo.png');

async function brailleLogo(cols) {
  if (!fs.existsSync(LOGO)) return [];
  const img = sharp(LOGO).ensureAlpha().trim({ threshold: 1 });
  const { data, info } = await img.resize(cols * 2, null, { kernel: 'lanczos3' }).raw()
    .toBuffer({ resolveWithObject: true });
  const on = (x, y) => x < info.width && y < info.height && data[(y * info.width + x) * 4 + 3] > 110;
  const bits = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
  const lines = [];
  for (let y = 0; y < info.height; y += 4) {
    let line = '';
    for (let x = 0; x < info.width; x += 2) {
      let code = 0;
      for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) if (on(x + dx, y + dy)) code |= bits[dy][dx];
      line += code ? String.fromCharCode(0x2800 + code) : ' ';
    }
    lines.push(line);
  }
  return lines;
}

// ---------- QR em preto e branco fixos (lê em qualquer tema) ----------
function qrLines(text) {
  const QRCode = require('qrcode-terminal/vendor/QRCode');
  const L = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
  const qr = new QRCode(-1, L.L);
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), q = 2;
  const dark = (r, col) => r >= q && col >= q && r < n + q && col < n + q && qr.modules[r - q][col - q];
  const W = [255, 255, 255], K = [0, 0, 0], out = [];
  for (let r = 0; r < n + q * 2; r += 2) {
    let line = '';
    for (let col = 0; col < n + q * 2; col++) {
      line += fg(dark(r, col) ? K : W) + bg(dark(r + 1, col) ? K : W) + '▀';
    }
    out.push(line + bg(T.fundo) + fg(T.texto));
  }
  return out;
}

// ---------- estado da tela ----------
const state = { logo: [], info: [], status: { icon: '◌', text: 'iniciando…' }, qr: null, log: [] };
const MAX_LOG = 10;

function rule(title, width) {
  const head = title ? `── ${title} ` : '';
  return c(T.apagado, head + '─'.repeat(Math.max(0, width - head.length)));
}

function render() {
  if (!TELA) return;
  const cols = process.stdout.columns || 80;
  const width = Math.min(64, cols - 4);
  const pad = ' '.repeat(Math.max(2, Math.floor((cols - width) / 2)));
  const out = [];
  const push = (s = '') => out.push(pad + s);

  out.push('');
  const logoPad = ' '.repeat(Math.max(0, Math.floor((width - (state.logo[0]?.length || 0)) / 2)));
  state.logo.forEach((l, i, all) => push(logoPad + c(mix(T.logo[0], T.logo[1], all.length > 1 ? i / (all.length - 1) : 0), l)));
  push();

  const ver = c(T.apagado, `v${VERSAO}`);
  const title = `${b(c(T.tinta, NOME))} `;
  push(title + c(T.apagado, '─'.repeat(Math.max(1, width - visible(title).length - 5))) + ' ' + ver);
  for (const [k, v] of state.info) push(`${c(T.tinta2, '▸')} ${c(T.tinta, k.padEnd(9))} ${v}`);
  push([AZUL, LAVANDA, mix(LAVANDA, T.fundo, 0.45), mix(AZUL, T.fundo, 0.75)].map(cor => c(cor, '███')).join(' '));
  push();

  push(rule('status', width));
  push(`${c(T.tinta, state.status.icon)} ${state.status.text}`);
  if (state.qr) {
    push(c(T.apagado, 'WhatsApp › Dispositivos conectados › Conectar dispositivo'));
    push();
    for (const l of state.qr) push(l);
  }
  push();

  push(rule('log', width));
  if (!state.log.length) push(c(T.apagado, 'nada por aqui ainda. manda um !ajuda ♬'));
  for (const e of state.log) push(e);
  out.push('');

  process.stdout.write(`${BASE}${ESC}2J${ESC}3J${ESC}H` + out.join('\n') + '\n');
}

// ---------- API ----------
const time = () => new Date().toLocaleTimeString('pt-BR', { hour12: false });

export async function initUI(info) {
  if (!TELA) {
    state.info = info;
    linha(`${NOME} v${VERSAO} iniciando · ${info.map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
    return;
  }
  process.stdout.write(`\x1b]0;${NOME}\x07`);
  try { state.logo = await brailleLogo(LOGO_COLUNAS); } catch { state.logo = []; }
  state.info = info;
  render();
  process.stdout.on('resize', render);
  const reset = () => process.stdout.write(`${ESC}0m`);
  process.on('exit', reset);
}

export function setInfo(key, value) {
  const row = state.info.find(r => r[0] === key);
  if (row) row[1] = value; else state.info.push([key, value]);
  render();
}

export function status(icon, text) {
  if (!TELA && (state.status.icon !== icon || state.status.text !== text)) linha(`${icon} ${text}`);
  state.status = { icon, text }; render();
}
export function showQR(text) {
  state.qr = text ? qrLines(text) : null;
  if (!TELA && state.qr) {
    linha('QR: WhatsApp › Dispositivos conectados › Conectar dispositivo');
    process.stdout.write(state.qr.join(`${ESC}0m\n`) + `${ESC}0m\n`);
  }
  render();
}

/** kind: 'ok' | 'som' | 'erro' | 'info' */
export function log(kind, command, text, ms, origem = '') {
  const icon = { ok: '✦', som: '♬', erro: '✕', info: '·' }[kind] || '·';
  const cor = kind === 'erro' ? T.erro : kind === 'info' ? T.apagado : T.tinta;
  const dur = ms != null ? c(T.apagado, `${(ms / 1000).toFixed(1)}s`.padStart(6)) : ''.padStart(6);
  const cmd = command ? c(T.tinta2, command.padEnd(9)) : ''.padEnd(9);
  const from = origem ? c(origem === 'você' ? T.tinta2 : T.apagado, ` ${origem}`) : '';
  text = text.length > 26 ? text.slice(0, 25) + '…' : text;
  state.log.push(`${c(T.apagado, time())}  ${c(cor, icon)} ${cmd} ${kind === 'erro' ? c(T.erro, text.padEnd(26)) : text.padEnd(26)}${dur}${from}`);
  if (state.log.length > MAX_LOG) state.log.shift();
  if (!TELA) linha(visible(state.log[state.log.length - 1]).slice(10));
  render();
}
