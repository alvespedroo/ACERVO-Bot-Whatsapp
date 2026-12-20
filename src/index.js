import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  downloadMediaMessage,
  getContentType,
  fetchLatestWaWebVersion,
  Browsers,
  buildAckStanza
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import * as ui from './ui.js';
import { BotError, friendlyError, isNetworkError } from './errors.js';
import { ACESSO, FILAS, AVISOS, FIGURINHA, RANKING } from './config.js';
import { recordGroupUse, announce, flush as flushPresence } from './presence.js';
import * as rk from './ranking.js';
import { novidadesText, ultimaText } from './novidades.js';
import { bundleOf, downloadGroupHistory } from './groupHistory.js';
import { forgetRecent } from './recents.js';
import { brand, caption, helpText } from './voice.js';
import sharp from 'sharp';
import { addStickerMetadata } from './stickerMeta.js';
import { spawn } from 'node:child_process';
// Windows (seu PC): caminhos do WinGet. Linux (servidor na nuvem): ffmpeg, ffprobe e yt-dlp
// instalados no sistema (scripts/instalar-servidor.sh). Dá pra trocar com ACERVO_FFMPEG / ACERVO_YTDLP.
const NO_WINDOWS = process.platform === 'win32';
const WINGET = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages');
const FFMPEG_PATH = process.env.ACERVO_FFMPEG || (NO_WINDOWS
  ? path.join(WINGET, 'Gyan.FFmpeg.Shared_Microsoft.Winget.Source_8wekyb3d8bbwe', 'ffmpeg-9.1-full_build-shared', 'bin', 'ffmpeg.exe')
  : 'ffmpeg');
const YTDLP_PATH = process.env.ACERVO_YTDLP || (NO_WINDOWS
  ? path.join(WINGET, 'yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe', 'yt-dlp.exe')
  : 'yt-dlp');
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  installAudioStickerHooks, armCapture, getLastCapture, getEnvelope, setEnvelope,
  getRawForSticker, hasNativeAudio, createSoundSticker, extractSoundParts, LIMITS
} from './audioSticker.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMP = path.join(ROOT, 'temporarios');
const STICKERS = path.join(ROOT, 'midia');
const AUTH = path.join(ROOT, 'sessao');
const COMMANDS_FILE = path.join(ROOT, 'comandos.json');
const DIAG = path.join(ROOT, 'diagnostico');
const MAX_DOWNLOAD_MB = 80;
const DOWNLOAD_ALVO_MB = 60; // escolhe a melhor versão até esse tamanho (sobra espaço pro áudio)
// Quadrado 512x512 preenchido: amplia sem distorcer e corta as sobras pelo centro.
const SQUARE_VF = 'scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512,setsar=1,format=yuva420p';
const RESERVED = ['s','sticker','figurinha','sa','ajuda','help','baixar','salvar','listar','ranking','mensagens','msgs','atualizacoes','novidades'];

await installAudioStickerHooks(DIAG);
const FFPROBE_PATH = path.isAbsolute(FFMPEG_PATH)
  ? path.join(path.dirname(FFMPEG_PATH), NO_WINDOWS ? 'ffprobe.exe' : 'ffprobe')
  : 'ffprobe';

await fs.mkdir(TEMP, { recursive: true });
await fs.mkdir(STICKERS, { recursive: true });
try { await fs.access(COMMANDS_FILE); }
catch { await fs.writeFile(COMMANDS_FILE, '{}', 'utf8'); }

async function readCommands() {
  try { return JSON.parse(await fs.readFile(COMMANDS_FILE, 'utf8')); }
  catch { return {}; }
}
async function saveCommand(name, stickerPath) {
  const commands = await readCommands();
  commands[name] = path.basename(stickerPath);
  await fs.writeFile(COMMANDS_FILE, JSON.stringify(commands, null, 2), 'utf8');
}

function withTimeout(promise, ms, why) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(why)), ms); })])
    .finally(() => clearTimeout(timer));
}

// Erro técnico de verdade vai para erros.log (fica só no PC, fora do git) pra dar pra investigar.
const ERRORS_LOG = path.join(ROOT, 'erros.log');
async function logError(command, error) {
  try {
    const stat = await fs.stat(ERRORS_LOG).catch(() => null);
    if (stat?.size > 512 * 1024) await fs.rename(ERRORS_LOG, `${ERRORS_LOG}.old`).catch(() => {});
    const line = `[${new Date().toLocaleString('pt-BR')}] ${command} :: ${String(error?.stack || error?.message || error).slice(0, 1500)}\n`;
    await fs.appendFile(ERRORS_LOG, line);
  } catch { }
}

process.on('unhandledRejection', e => logError('sem dono', e));
process.on('uncaughtException', e => logError('sem dono', e));

function run(command, args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stderr.on('data', d => stderr += d.toString());
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(stderr.slice(-1200) || `${command} terminou com código ${code}`));
    });
  });
}

async function getMedia(message, sock) {
  const msg = message.message;
  const type = getContentType(msg);
  if (!type) throw new BotError('não achei mídia nessa mensagem 🤔');

  let mediaMessage = msg[type];
  let mediaType = type;

  if (type === 'viewOnceMessage' || type === 'viewOnceMessageV2') {
    const inner = mediaMessage.message;
    mediaType = getContentType(inner);
    mediaMessage = inner[mediaType];
  }
  if (!['imageMessage', 'videoMessage', 'documentMessage'].includes(mediaType)) {
    throw new BotError('só aceito imagem, vídeo ou GIF 🖼️');
  }

  // sem limite de tempo, um download que nunca termina travava a fila inteira
  const buffer = await withTimeout(downloadMediaMessage(
    message, 'buffer', {},
    { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
  ), 90000, 'download da mídia do WhatsApp demorou demais (timed out)');
  const mime = mediaMessage.mimetype || '';
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' :
    mime.includes('gif') ? 'gif' : (mediaType === 'videoMessage' ? 'mp4' : 'jpg');
  const file = path.join(TEMP, `${randomUUID()}.${ext}`);
  await fs.writeFile(file, buffer);
  return { file, mime, mediaType };
}

async function getQuotedMedia(message, sock) {
  const context = message.message?.extendedTextMessage?.contextInfo ||
    message.message?.imageMessage?.contextInfo ||
    message.message?.videoMessage?.contextInfo;
  if (!context?.quotedMessage) return null;
  const quoted = {
    key: { remoteJid: message.key.remoteJid, id: context.stanzaId, participant: context.participant },
    message: context.quotedMessage
  };
  return getMedia(quoted, sock);
}

function runOutput(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let out = '';
    child.stdout.on('data', d => out += d.toString());
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`${command} código ${code}`)));
  });
}

// Vídeo -> WebP animado (até 500 KB) + Ogg/Opus mono (até LIMITS.seconds = 15 s).
async function makeSoundStickerMedia(videoFile) {
  const id = randomUUID();
  const ogg = path.join(TEMP, `${id}.ogg`);
  const webp = path.join(TEMP, `${id}.webp`);
  const t = String(LIMITS.seconds);
  try {
    const streams = await runOutput(FFPROBE_PATH,
      ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', videoFile]).catch(() => '');
    if (!streams) throw new BotError('esse vídeo não tem som 🔇 usa !s pra figurinha sem áudio');
    // aresample async/first_pts: conserta áudio que começa atrasado ou tem buracos de tempo
    // (comum em vídeo baixado de rede social), que gerava Ogg com timestamps quebrados.
    await run(FFMPEG_PATH, ['-y', '-i', videoFile, '-t', t, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '48k', '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', ogg]);
    const audio = await fs.readFile(ogg);
    if (audio.length < 1024) throw new BotError('não achei som nesse vídeo 🔇 usa !s pra figurinha sem áudio');
    if (audio.length > LIMITS.audioBytes) throw new BotError('o áudio ficou grande demais 📦');
    const seconds = Number(await runOutput(FFPROBE_PATH,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', ogg])) || 1;

    // a imagem acompanha o áudio inteiro, então aqui não corta duração
    const image = await animatedWebp(videoFile, LIMITS.seconds, false);
    return { webp: image, ogg: audio, seconds };
  } finally {
    await fs.unlink(ogg).catch(() => {});
    await fs.unlink(webp).catch(() => {});
  }
}

// ---------- compressão ----------
const tooBig = () => new BotError(`a figurinha passou de ${+(FIGURINHA.maximo / 1048576).toFixed(1)} MB mesmo comprimida 📦 tenta uma mídia menor ou mais curta`);

/** Vídeo/GIF -> WebP animado 512x512.
 *  Prioridade (o que o pessoal mais nota primeiro): 1) imagem nítida; 2) animação lisa
 *  (fps do vídeo, até FIGURINHA.fps); 3) duração; 4) tamanho.
 *  Fica leve (FIGURINHA.leveAnimada) quando dá com qualidade boa; quando não dá, usa mais
 *  espaço até FIGURINHA.maximo em vez de estragar a imagem. Só se nem assim couber:
 *  tira granulado, baixa um pouco o fps (18 -> 15), encurta, e só no fim suaviza a imagem
 *  (antes suavizava primeiro e a figurinha saía borrada).
 *  Rápido porque recorta o vídeo para 512x512 UMA vez (arquivo sem perda) e testa várias
 *  qualidades AO MESMO TEMPO (cada encode usa 1 núcleo), em vez de uma por uma. */
const ANIM_QUALITY = [80, 75, 70, 65, 60, 55, 50]; // da melhor para a mais leve
const ANIM_FPS_MIN = 15;      // abaixo disso a animação parece travada

async function animatedWebp(videoFile, seconds, canTrim) {
  const id = randomUUID();
  const prep = path.join(TEMP, `${id}.mkv`);

  // compression_level 4: ~25% menor que o 1 com a mesma imagem (mais lento, mas os encodes
  // rodam em paralelo). Num vídeo de 15 s esse espaço vira mais fps e imagem mais nítida.
  // extra: { secs, fps, vf } — vf = filtros extras (tirar granulado, suavizar)
  const encode = async (q, { secs = seconds, fps: f = null, vf = [] } = {}) => {
    const out = path.join(TEMP, `${randomUUID()}.webp`);
    const filters = [...(f ? [`fps=${f}`] : []), ...vf];
    try {
      await run(FFMPEG_PATH, ['-y', '-t', String(secs), '-i', prep, '-an', ...(filters.length ? ['-vf', filters.join(',')] : []),
        '-loop', '0', '-c:v', 'libwebp_anim', '-quality', String(q), '-compression_level', '4', out]);
      return addStickerMetadata(await fs.readFile(out));
    } finally { await fs.unlink(out).catch(() => {}); }
  };
  // todas as qualidades em paralelo; devolve a melhor que cabe em `limit` (ou null)
  const best = async (qs, opts, limit) => {
    const images = await Promise.all(qs.map(q => encode(q, opts)));
    return images.find(img => img.length <= limit) || null;
  };
  const DENOISE = 'hqdn3d=4:4:8:8';                                  // tira granulado (pesa muito e quase não se vê)
  const SOFT = 'scale=400:400:flags=area,scale=512:512:flags=lanczos'; // imagem mais suave (último caso)
  const SOFT2 = 'scale=320:320:flags=area,scale=512:512:flags=lanczos';

  try {
    // fps do próprio vídeo, até FIGURINHA.fps (nunca inventa quadros em vídeo/GIF mais lento)
    const rate = await runOutput(FFPROBE_PATH, ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=avg_frame_rate', '-of', 'csv=p=0', videoFile]).catch(() => '');
    const [n, d] = rate.split('/').map(Number);
    const fps = Math.max(8, Math.min(FIGURINHA.fps, Math.round(n / (d || 1)) || FIGURINHA.fps));
    const dur = Number(await runOutput(FFPROBE_PATH, ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'csv=p=0', videoFile]).catch(() => '')) || seconds;
    const len = Math.min(seconds, dur); // duração real da animação
    await run(FFMPEG_PATH, ['-y', '-t', String(seconds), '-i', videoFile, '-an', '-vf',
      `fps=${fps},${SQUARE_VF.replace(',format=', ',hqdn3d=1.5:1.5:3:3,format=')}`,
      '-c:v', 'ffv1', '-pix_fmt', 'yuva420p', prep]);

    // amostra rápida (2 s, qualidade 50) para estimar o tamanho do vídeo inteiro: se já está
    // muito acima do teto, pula direto para o passo 2 (antes perdia vários segundos aqui)
    const probeSecs = Math.min(2, len);
    let q50 = (await encode(50, { secs: probeSecs })).length * len / probeSecs;
    if (q50 <= FIGURINHA.maximo * 1.4) {
      // 1) todas as qualidades boas de uma vez: a melhor que fica leve; senão a melhor até o teto
      const images = await Promise.all(ANIM_QUALITY.map(q => encode(q)));
      const good = images.find(img => img.length <= FIGURINHA.leveAnimada) || images.find(img => img.length <= FIGURINHA.maximo);
      if (good) return good;
      q50 = images.at(-1).length;
    }

    // 2) nem com qualidade 50 cabe no teto (vídeo longo/agitado). Baixar a qualidade quase não
    // diminui o arquivo (50 -> 35 = só ~20%) e borra; o que pesa é a quantidade de quadros.
    // Nesta ordem: 18 fps -> 15 fps -> encurta -> suaviza (último caso). Em vez de testar
    // nível por nível, estima pelo tamanho da qualidade 50 qual nível já cabe e testa ele e
    // o anterior juntos (o anterior fica mais bonito se couber).
    const f = x => (x < fps ? x : null);
    const short = (canTrim ? [4, 3] : [Math.ceil(len / 2), 4]).filter(x => x < len);
    const shortest = Math.min(len, ...short);
    // O WebP animado não aproveita o quadro anterior quando a câmera mexe: cada quadro custa
    // quase uma imagem inteira (mesmo borrado, ~4 KB). Por isso suavizar quase não diminui;
    // o que diminui é baixar a qualidade (LOW) e os quadros. Suavizar fica para o fim.
    const Q = [50, 45, 40, 35];
    const LOW = [30, 25, 20]; // abaixo de 20 o rosto fica quadriculado: melhor baixar o fps
    const tiers = canTrim ? [
      // !s: pode encurtar (antes de borrar)
      [{ vf: [DENOISE], fps: f(18) }, Q],
      [{ vf: [DENOISE], fps: f(ANIM_FPS_MIN) }, Q],
      [{ vf: [DENOISE], fps: f(ANIM_FPS_MIN) }, LOW],
      ...short.map(secs => [{ vf: [DENOISE], fps: f(ANIM_FPS_MIN), secs }, Q]),
      [{ vf: [DENOISE, SOFT], fps: f(ANIM_FPS_MIN), secs: shortest }, [45, 35, 25]],
      [{ vf: [DENOISE, SOFT2], fps: f(12), secs: shortest }, [35, 25, 15]]
    ] : [
      // !sa: a imagem tem que durar o áudio inteiro. Antes encurtava a animação e o vídeo
      // acabava no meio do som. Agora baixa fps e qualidade; suavizar e encurtar são o fim.
      // (vídeo de 15 s: antes caía em 8 fps borrado; agora fica em 10–12 fps nítido)
      [{ vf: [DENOISE], fps: f(18) }, Q],
      [{ vf: [DENOISE], fps: f(ANIM_FPS_MIN) }, Q],
      [{ vf: [DENOISE], fps: f(12) }, Q],
      [{ vf: [DENOISE], fps: f(12) }, LOW],
      [{ vf: [DENOISE], fps: f(10) }, LOW],
      [{ vf: [DENOISE, SOFT], fps: f(10) }, [20, 10, 5]],
      [{ vf: [DENOISE, SOFT2], fps: f(8) }, [20, 10, 5]],
      ...short.map(secs => [{ vf: [DENOISE, SOFT2], fps: f(10), secs }, [25, 15, 5]])
    ].filter((t, i, all) => all.findIndex(x => JSON.stringify(x) === JSON.stringify(t)) === i); // vídeo de 15 fps: "18" e "15" dão o mesmo
    // fração de quadros/detalhe que sobra em cada nível (estimativa do tamanho)
    const frac = ({ fps: f2, secs = len, vf }, qs) => (f2 || fps) / fps * secs / len *
      (vf.includes(SOFT2) ? 0.5 : vf.includes(SOFT) ? 0.7 : 1) * (qs[0] <= 30 ? 0.65 : 1);
    let start = tiers.findIndex(([o, qs]) => q50 * frac(o, qs) * 0.8 <= FIGURINHA.maximo);
    if (start < 0) start = tiers.length - 1;
    let i = Math.max(0, start - 1);
    while (i < tiers.length) {
      const batch = tiers.slice(i, i === start - 1 ? i + 2 : i + 1);
      const found = await Promise.all(batch.map(([o, qs]) => best(qs, o, FIGURINHA.maximo)));
      const image = found.find(Boolean);
      if (image) return image;
      i += batch.length;
    }
    // último recurso: melhor sair simples do que dar erro
    for (const secs of canTrim ? [shortest] : [len, shortest]) {
      const image = await encode(10, { vf: [DENOISE, SOFT2], fps: f(canTrim ? 10 : 8), secs });
      if (image.length <= FIGURINHA.maximo) return image;
    }
  } finally {
    await fs.unlink(prep).catch(() => {});
  }
  throw tooBig();
}

/** Imagem -> WebP 512x512 com a melhor qualidade que fica leve (FIGURINHA.leveParada).
 *  Nunca abaixo de 50: se nem assim ficar leve, manda maior (até o teto) em vez de borrar. */
async function staticWebp(file) {
  const base = await sharp(file, { animated: false }).rotate()
    .resize(512, 512, { fit: 'cover', position: 'centre', kernel: 'lanczos3' }).toBuffer();
  const images = await Promise.all([92, 85, 80, 75, 70, 60, 50].map(async quality =>
    addStickerMetadata(await sharp(base).webp({ quality, effort: 4, smartSubsample: true }).toBuffer())));
  const image = images.find(img => img.length <= FIGURINHA.leveParada) || images.at(-1);
  if (image.length > FIGURINHA.maximo) throw tooBig();
  return image;
}

function quotedOf(msg) {
  const type = getContentType(msg);
  return (type && msg[type]?.contextInfo?.quotedMessage) || null;
}

async function handleAudioSticker(sock, jid, message, msg, arg, modeArg, isOwner) {
  const reply = text => sock.sendMessage(jid, { text }, { quoted: message });
  if (arg && !isOwner) throw new BotError('só o dono do bot pode salvar ou mudar ajustes 🔒 usa só !sa');

  if (arg === 'capturar') {
    armCapture();
    return reply('modo captura ligado por 5 min ⋆ manda ou recebe uma figurinha com som que eu salvo o formato em diagnostico/');
  }

  if (arg === 'modo') {
    const value = text => text === 'direto' ? 'direto' : text === '134' ? '134' : null;
    const wanted = value(modeArg);
    if (wanted) await setEnvelope(wanted);
    const { envelope, confirmado } = getEnvelope();
    return reply(`formato do áudio: ${envelope} (${confirmado ? 'confirmado por figurinha real' : 'não confirmado'})\ntrocar: !sa modo 134 ou !sa modo direto`);
  }

  let safeName = null;
  if (arg) {
    safeName = arg.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
    if (!safeName || RESERVED.includes(safeName)) throw new BotError('nome inválido ✏️ usa só letras, números, _ ou -');
  }
  const save = async parts => {
    if (!safeName) return;
    await saveSoundParts(safeName, parts);
    await sock.sendMessage(jid, { text: `figurinha com som salva ⋆ usa !${safeName}`, mood: 'som' }, { quoted: message });
  };

  // 1) Responder a uma figurinha com som: baixa figurinha + áudio e reenvia com upload novo
  //    (reaproveitar o link antigo dava "essa figurinha não está mais disponível").
  const quoted = unwrap(quotedOf(msg) || {});
  if (quoted?.stickerMessage) {
    const raw = getRawForSticker(quoted.stickerMessage);
    if (!raw) throw new BotError('essa figurinha chegou antes de eu ligar 😴 reenvia ela e tenta de novo');
    if (!hasNativeAudio(raw)) throw new BotError('essa figurinha não tem som 🔇');
    const parts = await soundPartsOrExpired(raw);
    if (safeName) return save(parts);
    return createSoundSticker(sock, jid, parts, message);
  }

  // 2) Vídeo anexado com a legenda !sa ou vídeo respondido com !sa: cria do zero.
  const own = getContentType(msg) === 'videoMessage';
  const media = own ? await getMedia({ ...message, message: msg }, sock)
    : quoted?.videoMessage ? await getQuotedMedia({ ...message, message: msg }, sock) : null;
  if (!media) {
    const last = getLastCapture();
    const base = `*figurinha com som* ♬ (até ${LIMITS.seconds}s)
manda um vídeo com !sa na legenda ou responde um vídeo com !sa`;
    return reply(isOwner ? `${base}
!sa NOME → cria e salva como !NOME
responder uma figurinha com som com !sa → reenvia
!sa modo / !sa capturar → ajustes de formato${last ? `\núltima captura: diagnostico/${last.file}` : ''}` : base);
  }
  try {
    const parts = await makeSoundStickerMedia(media.file);
    await createSoundSticker(sock, jid, parts, message);
    await save(parts);
  } finally {
    await fs.unlink(media.file).catch(() => {});
  }
}

// Figurinha com som salva = arquivos locais (WebP + áudio), com upload novo a cada envio.
async function saveSoundParts(name, { webp, ogg, seconds, mimetype }) {
  const base = path.join(STICKERS, `${name}.sa`);
  await fs.writeFile(`${base}.webp`, webp);
  await fs.writeFile(`${base}.audio`, ogg);
  await fs.writeFile(`${base}.json`, JSON.stringify({ seconds, mimetype }));
  await fs.unlink(base).catch(() => {}); // remove formato antigo (link que expira), se houver
  await saveCommand(name, `${name}.sa`);
}
async function loadSoundParts(file) {
  const base = path.join(STICKERS, file);
  try {
    const meta = JSON.parse(await fs.readFile(`${base}.json`, 'utf8'));
    return { webp: await fs.readFile(`${base}.webp`), ogg: await fs.readFile(`${base}.audio`), ...meta };
  } catch {
    // formato antigo: só os bytes da mensagem; tenta baixar a mídia e já converte pro formato novo
    const parts = await soundPartsOrExpired(await fs.readFile(base));
    await saveSoundParts(path.basename(file, '.sa'), parts);
    return parts;
  }
}
async function soundPartsOrExpired(raw) {
  try { return await extractSoundParts(raw); }
  catch (error) {
    if (error.expired) throw new BotError('essa figurinha expirou no WhatsApp 📭 manda ela de novo que eu salvo');
    throw error;
  }
}

async function makeSticker(input, sock, jid, quotedMsg, saveAs = null) {
  const isVideo = input.mediaType === 'videoMessage' ||
    input.mime.includes('video') || input.mime.includes('gif');
  let sticker;
  try {
    // animada: até 6 s, e pode encurtar se precisar pra ficar leve
    sticker = isVideo ? await animatedWebp(input.file, 6, true) : await staticWebp(input.file);
  } catch (error) {
    await fs.unlink(input.file).catch(() => {});
    throw error;
  }
  if (saveAs) {
    const safeName = saveAs.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
    if (!safeName || RESERVED.includes(safeName)) throw new BotError('nome inválido ✏️ usa só letras, números, _ ou -');
    const savedPath = path.join(STICKERS, `${safeName}.webp`);
    await fs.writeFile(savedPath, sticker);
    await saveCommand(safeName, savedPath);
    await sock.sendMessage(jid, { text: `figurinha salva ⋆ usa !${safeName}` }, { quoted: quotedMsg });
  } else {
    await sock.sendMessage(jid, { sticker }, { quoted: quotedMsg });
  }
  await fs.unlink(input.file).catch(() => {});
}

function validUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      /(^|\.)((pinterest\.[a-z.]+)|(pin\.it)|(tiktok\.com)|(instagram\.com)|(instagr\.am)|(twitter\.com)|(x\.com)|(youtube\.com)|(youtu\.be))$/i.test(url.hostname);
  } catch { return false; }
}

const CABE = `[filesize<?${DOWNLOAD_ALVO_MB}M][filesize_approx<?${DOWNLOAD_ALVO_MB}M]`;
const H264 = "[vcodec~='^(avc|h264)'][height>=540]";

async function downloadLink(url) {
  if (!validUrl(url)) throw new BotError('esse link eu não baixo 🙅 só Pinterest, TikTok, Instagram ou X');
  const id = randomUUID();
  const template = path.join(TEMP, `${id}.%(ext)s`);
  const args = [
    '--no-playlist', '--no-warnings', '--max-filesize', `${MAX_DOWNLOAD_MB}M`,
    '--retries', '3', '--socket-timeout', '20',
    '-N', '4', // baixa 4 pedaços ao mesmo tempo (X/Instagram mandam o vídeo em pedaços)
    // Melhor versão que caiba no limite (até 1080p, H.264/AAC de preferência). Antes o bot
    // pegava o arquivo de 1080p mais pesado (ex.: 141 MB no X), passava do limite e caía
    // num plano B pixelado. X/TikTok separam vídeo e áudio: junta os dois num mp4.
    // 1º tenta H.264 de pelo menos 540p: o TikTok oferece HEVC em 720p, mas aí o bot tinha
    // que converter (lento) e o arquivo saía ~3x maior (upload pro WhatsApp bem mais demorado).
    '-f', [`bv*${H264}${CABE}+ba`, `b${H264}${CABE}`, `bv*${CABE}+ba`, `b${CABE}`, 'bv*+ba', 'b'].join('/'),
    '-S', 'res:1080,vcodec:h264,acodec:aac',
    '--merge-output-format', 'mp4',
    // no Linux o ffmpeg está no PATH; o YouTube precisa de um motor de JavaScript: usa o próprio Node
    ...(path.isAbsolute(FFMPEG_PATH) ? ['--ffmpeg-location', path.dirname(FFMPEG_PATH)] : []),
    ...(NO_WINDOWS ? [] : ['--js-runtimes', 'node']),
    '-o', template
  ];
  // Conteúdo com restrição de idade/sensível só baixa logado: usa cookies.txt se você colocar um.
  // (exportado do navegador por você; fica fora do git; os downloads saem pela conta desses cookies)
  const cookies = path.join(ROOT, 'cookies.txt');
  if (await fs.access(cookies).then(() => true, () => false)) args.push('--cookies', cookies);

  const ytdlp = async extra => {
    // Falha de rede/DNS costuma ser passageira: tenta mais 2 vezes antes de desistir.
    for (let attempt = 1; ; attempt++) {
      try { return await run(YTDLP_PATH, [...args, ...extra, url], 240000); }
      catch (error) {
        if (attempt >= 3 || !isNetworkError(error)) throw error;
        await new Promise(r => setTimeout(r, attempt * 3000));
      }
    }
  };
  const isX = /(^|\.)(twitter\.com|x\.com)$/i.test(new URL(url).hostname);
  try {
    await ytdlp([]);
  } catch (error) {
    if (!isX || isNetworkError(error)) throw error;
    // X: post sensível/restrito ou API instável. 1) outra API do yt-dlp; 2) espelho público (FxTwitter).
    try { await ytdlp(['--extractor-args', 'twitter:api=syndication']); }
    catch { if (!(await downloadFromFx(url, id))) throw error; }
  }
  const files = await fs.readdir(TEMP);
  const found = files.find(f => f.startsWith(id + '.') && !f.endsWith('.part'));
  // o yt-dlp desiste sem erro quando o arquivo passa do limite (--max-filesize)
  if (!found) throw new BotError(`esse vídeo é grande demais pro WhatsApp 📦 (máx. ${MAX_DOWNLOAD_MB} MB)`);
  const file = path.join(TEMP, found);
  return ['.mp4', '.mov', '.webm', '.mkv', '.m4v'].includes(path.extname(file).toLowerCase()) ? playableVideo(file) : file;
}

/**
 * Deixa o vídeo do jeito que todo celular toca sem perder qualidade: H.264 + AAC em mp4.
 * Já está assim? só reorganiza o arquivo (instantâneo). HEVC/AV1/VP9 (TikTok às vezes
 * manda HEVC) é convertido com qualidade alta (crf 20), no máximo 1080p.
 */
async function playableVideo(file) {
  const probe = async args => (await runOutput(FFPROBE_PATH, ['-v', 'error', ...args, '-of', 'csv=p=0', file]).catch(() => '')).split(/\r?\n/)[0].trim();
  const [vcodec, pix] = (await probe(['-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt'])).split(',');
  if (!vcodec) return file; // sem vídeo (só áudio?) — manda como veio
  const acodec = await probe(['-select_streams', 'a:0', '-show_entries', 'stream=codec_name']);
  const ok = vcodec === 'h264' && pix === 'yuv420p' && (!acodec || acodec === 'aac');
  const out = file.replace(/\.[^.]+$/, '') + '.wa.mp4';
  const audio = !acodec ? ['-an'] : acodec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k'];
  const video = ok ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-vf', "scale='min(iw,1920)':'min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2"];
  try {
    await run(FFMPEG_PATH, ['-y', '-v', 'error', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', ...video, ...audio, '-movflags', '+faststart', out], 300000);
    await fs.unlink(file).catch(() => {});
    return out;
  } catch (error) {
    await fs.unlink(out).catch(() => {});
    logError('converter vídeo', error);
    return file; // não deu pra converter: manda o original mesmo
  }
}

/** Plano C para o X: pega o link direto do vídeo/foto pela API pública do FxTwitter
 *  (funciona com post sensível sem login). Só o link do post é enviado. */
async function downloadFromFx(url, id) {
  const status = url.match(/status(?:es)?\/(\d+)/)?.[1];
  if (!status) return false;
  const res = await fetch(`https://api.fxtwitter.com/status/${status}`, { headers: { 'user-agent': 'acervo-bot' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) return false;
  const media = (await res.json())?.tweet?.media;
  const all = media?.all || [...(media?.videos || []), ...(media?.photos || [])];
  const pick = all.find(m => m.type === 'video' || m.type === 'gif') || all.find(m => m.type === 'photo') || all[0];
  if (!pick?.url) throw new BotError('não achei vídeo nem foto nesse post 🤔');
  const file = await fetch(pick.url, { signal: AbortSignal.timeout(120000) });
  if (!file.ok) return false;
  const size = Number(file.headers.get('content-length') || 0);
  if (size > MAX_DOWNLOAD_MB * 1024 * 1024) throw new BotError('o arquivo é grande demais 📦');
  const ext = pick.type === 'photo' ? (path.extname(new URL(pick.url).pathname) || '.jpg') : '.mp4';
  await fs.writeFile(path.join(TEMP, `${id}${ext}`), Buffer.from(await file.arrayBuffer()));
  return true;
}

function unwrap(message) {
  let msg = message;
  while (msg?.ephemeralMessage || msg?.viewOnceMessageV2 || msg?.viewOnceMessage) {
    msg = msg.ephemeralMessage?.message || msg.viewOnceMessageV2?.message || msg.viewOnceMessage?.message;
  }
  return msg;
}

// Versão do WhatsApp Web: a que vem dentro da Baileys envelhece e o WhatsApp passa a recusar
// conexão nova (erro 405, QR não aparece). Busca a mais recente uma vez por execução.
// Diagnóstico técnico da conexão (só no PC, pasta diagnostico/ fica fora do git).
const BAILEYS_LOG = path.join(DIAG, 'conexao.log');
try { if (fsSync.statSync(BAILEYS_LOG).size > 5e6) fsSync.renameSync(BAILEYS_LOG, BAILEYS_LOG + '.old'); } catch { }
const baileysLog = pino({ level: process.env.ACERVO_LOG || 'info' }, pino.destination({ dest: BAILEYS_LOG, sync: false, mkdir: true }));
let waVersion = null;
async function currentWaVersion() {
  if (waVersion) return waVersion;
  try {
    const { version } = await withTimeout(fetchLatestWaWebVersion(), 15000, 'versão do whatsapp');
    if (Array.isArray(version)) waVersion = version;
  } catch { /* sem internet agora: usa a da Baileys */ }
  return waVersion;
}

let reconnectDelay = 0; // espera crescente entre tentativas (não fica martelando o WhatsApp)

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH);
  const version = await currentWaVersion();
  const sock = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    // "Windows Chrome": com a plataforma padrão (macOS) o WhatsApp recusa conexão nova (405)
    browser: Browsers.windows('Chrome'),
    logger: baileysLog,
    markOnlineOnConnect: false,
    // histórico só na hora de conectar pelo QR: o celular manda tudo de uma vez nesse momento.
    // Depois disso o bot não pede mais nada (pedir faz o celular mostrar "sincronizando").
    syncFullHistory: true,
    shouldSyncHistoryMessage: () => true
  });
  // Toda mensagem de texto do bot sai com a assinatura do acervo; { mood } escolhe o rostinho.
  // Status (stories) dos contatos agora chegam como <status>, que esta Baileys não conhece.
  // Sem confirmar o recebimento, o WhatsApp segura TODAS as outras mensagens atrás deles
  // (o bot parava de ver os comandos). O bot não usa status: só confirma e descarta.
  sock.ws.on('CB:status', node => {
    const ack = buildAckStanza(node, undefined, sock.authState?.creds?.me?.id);
    sock.sendNode(ack).catch(e => baileysLog.warn({ err: e?.message }, 'acervo: falha ao confirmar status'));
  });
  const rawSend = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, content, opts) => {
    if (content && typeof content.text === 'string') {
      const { mood, emoji, ...rest } = content;
      content = { ...rest, text: brand(content.text, mood, emoji) };
    }
    const sent = await rawSend(jid, content, opts);
    // figurinha enviada pelo bot não fica nas SUAS recentes
    if (content?.sticker) forgetRecent(sock, sent?.message?.stickerMessage?.fileSha256);
    return sent;
  };

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr, isNewLogin }) => {
    if (isNewLogin) syncLiberado = true; // acabou de conectar pelo QR: pode ler o histórico antigo
    if (qr) {
      ui.status('◌', 'esperando você ler o QR code');
      ui.showQR(qr);
    }
    if (connection === 'connecting') ui.status('◌', 'conectando ao whatsapp…');
    if (connection === 'open') {
      liveSock = sock;
      reconnectDelay = 0;
      ui.showQR(null);
      ui.status('●', `online · desde ${new Date().toLocaleTimeString('pt-BR', { hour12: false, hour: '2-digit', minute: '2-digit' })}`);
      // ACERVO_SILENCIOSO=1: reinício feito por manutenção (não foi você que ligou), sem "voltei"
      rk.findGroup(sock).then(() => startRanking(sock, true));
      ui.setInfo('ranking', rk.status(syncLiberado));
      if (!saidHello && SILENT_START) { saidHello = true; ui.log('info', 'aviso', 'reinício silencioso'); }
      if (!saidHello) { // só na primeira conexão do dia de uso, não a cada reconexão
        saidHello = true;
        setTimeout(() => announce(sock, 'voltei', AVISOS.voltei, 'ok')
          .then(n => n && ui.log('info', 'aviso', `"voltei" em ${n} grupo(s)`)), 3000);
      }
    }
    if (connection === 'close') {
      if (liveSock === sock) liveSock = null;
      const code = new Boom(lastDisconnect?.error).output?.statusCode;
      if (code !== DisconnectReason.loggedOut) {
        // 515 = o WhatsApp pede pra reconectar (ex.: logo depois de ler o QR): na hora.
        // Outros erros: espera cada vez mais (2s, 5s, 15s, 30s, 60s) e busca a versão de novo.
        if (code === DisconnectReason.restartRequired) reconnectDelay = 0;
        else {
          reconnectDelay = reconnectDelay ? Math.min(60, reconnectDelay * 2.5) : 2;
          if (code === 405) waVersion = null;
        }
        const wait = Math.round(reconnectDelay);
        ui.status('◌', wait ? `reconectando em ${wait}s… (erro ${code ?? '?'})` : 'reconectando…');
        setTimeout(() => start().catch(err => ui.status('✕', `falha ao conectar: ${err.message}`)), wait * 1000);
      } else {
        ui.status('✕', 'sessão encerrada · apague a pasta sessao e abra de novo');
      }
    }
  });

  // histórico pedido pro ranking chega por aqui (nunca roda comando)
  sock.ev.on('messaging-history.set', h => rk.onHistory(sock, h).catch(e => logError('ranking', e)));

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    baileysLog.info({ acervo: 'upsert', type, itens: messages.map(m => ({
      chat: m.key?.remoteJid?.endsWith('@g.us') ? (rk.isTracked(m.key.remoteJid) ? 'grupo-ranking' : 'grupo') : 'privado',
      eu: !!m.key?.fromMe, idade: Math.round(Date.now() / 1000 - Number(m.messageTimestamp || 0)),
      tipo: m.message ? Object.keys(unwrap(m.message) || {})[0] : `vazia:${m.messageStubType ?? ''}`,
      cmd: (textOf(unwrap(m.message)).trim().match(/^[!！]\s*\S+/) || [''])[0]
    })) }, 'acervo upsert');
    // comandos primeiro e sem esperar o ranking: contagem lenta nunca segura figurinha
    // "append" = chegou enquanto o bot reconectava: só atende se for de até 2 min atrás
    const recentAppend = m => type === 'append' && Date.now() / 1000 - Number(m.messageTimestamp || 0) <= 120;
    for (const message of messages) {
      if (type !== 'notify' && !recentAppend(message)) continue;
      if (!message.message || !message.key?.id) continue;
      const entry = remember(message);
      processMessage(sock, message, entry).catch(e => logError('mensagem', e));
    }
    for (const message of messages) {
      // histórico que o admin compartilhou quando adicionou você no grupo
      const bundle = bundleOf(message?.message);
      if (bundle && message.key?.remoteJid?.endsWith('@g.us')) readSharedHistory(sock, message.key.remoteJid, bundle);
      if (!rk.isTracked(message?.key?.remoteJid)) continue;
      rk.count(sock, message).catch(e => logError('ranking', e));
      startRanking(sock);
    }
  });

  // Mensagem editada: o WhatsApp manda só o conteúdo novo. Espera a pessoa parar de editar
  // (vale a ÚLTIMA versão) e roda como se tivesse chegado assim, se for um comando válido.
  sock.ev.on('messages.update', updates => {
    for (const { key, update } of updates) {
      const edited = update?.message?.editedMessage?.message;
      if (!edited || !key?.id || !key.remoteJid) continue;
      const at = Number(update.messageTimestamp || 0) * 1000;
      if (at && Date.now() - at > EDICAO.janelaMinutos * 60 * 1000) continue; // edição antiga (sincronização)
      const id = `${key.remoteJid}:${key.id}`;
      const prev = edits.get(id);
      clearTimeout(prev?.timer);
      const timer = setTimeout(() => {
        edits.delete(id);
        runEdit(sock, key, edited).catch(e => logError('edição', e));
      }, EDICAO.esperaSegundos * 1000);
      edits.set(id, { timer });
    }
  });
}

// ---------- mensagens editadas ----------
// Guarda as mensagens recentes (a edição não traz a mídia nem a resposta citada; vem da original).
const EDICAO = { janelaMinutos: 15, esperaSegundos: 3 }; // o WhatsApp só deixa editar por 15 min
const recent = new Map(); // `${jid}:${id}` -> { message, state, at }
const edits = new Map();  // `${jid}:${id}` -> { timer }
function remember(message) {
  const id = `${message.key.remoteJid}:${message.key.id}`;
  let entry = recent.get(id);
  if (!entry) { entry = { message, state: null, at: Date.now() }; recent.set(id, entry); }
  if (recent.size > 600) {
    const old = Date.now() - EDICAO.janelaMinutos * 60 * 1000;
    for (const [k, v] of recent) if (v.at < old || recent.size > 600) recent.delete(k); else break;
  }
  return entry;
}
const textOf = msg => (msg?.conversation || msg?.extendedTextMessage?.text ||
  msg?.imageMessage?.caption || msg?.videoMessage?.caption || msg?.documentMessage?.caption || '');

async function runEdit(sock, key, edited) {
  const id = `${key.remoteJid}:${key.id}`;
  const entry = recent.get(id) || remember({ key, message: edited });
  // já rodou certinho (ou está rodando)? não repete por causa da edição
  if (entry.state === 'ok' || entry.state === 'rodando') return;
  const newText = textOf(unwrap(edited));
  if (!newText) return;
  // a original com o texto trocado: mantém mídia, resposta citada etc.
  const base = unwrap(entry.message.message) || {};
  const type = getContentType(base);
  let merged;
  if (['imageMessage', 'videoMessage', 'documentMessage'].includes(type)) merged = { ...base, [type]: { ...base[type], caption: newText } };
  else if (type === 'extendedTextMessage') merged = { ...base, extendedTextMessage: { ...base.extendedTextMessage, text: newText } };
  else merged = { ...(unwrap(edited) || {}), conversation: undefined, extendedTextMessage: { ...(unwrap(edited)?.extendedTextMessage || {}), text: newText } };
  const message = { ...entry.message, key: entry.message.key || key, message: merged };
  rk.count(sock, message).catch(() => {}); // pedido corrigido conta no ranking (uma vez)
  await processMessage(sock, message, entry, true);
}

/** Roda um comando (mensagem nova ou editada). entry.state: null → rodando → ok | erro | nada */
async function processMessage(sock, message, entry, edited = false) {
  const jid = message.key.remoteJid;
  if (!jid || jid === 'status@broadcast') return;
  const msg = unwrap(message.message);
  const text = textOf(msg).trim()
    .replace(/^[!！]\s*/, '!'); // "! sa" e "！sa" (teclado de celular) viram "!sa"
  if (!text.startsWith('!')) return;
  const command = normalizeCommand(text.split(/\s+/)[0]);
  // edição só vale se virou um comando de verdade ("seguindo o comando certinho")
  if (edited && !(await isKnownCommand(command))) return;

  // Você usa tudo, de qualquer chat. Outras pessoas: só comandos públicos, com limites.
  const isOwner = !!message.key.fromMe;
  const isGroup = jid.endsWith('@g.us');
  const origem = isOwner ? 'você' : isGroup ? 'grupo' : 'privado';
  const sender = message.key.participant || jid;
  const reply = (text, mood) => sock.sendMessage(jid, { text, mood }, { quoted: message }).catch(() => {});
  if (!isOwner) {
    if (!ACESSO.outrasPessoas || (isGroup ? !ACESSO.emGrupos : !ACESSO.noPrivado)) return;
    if (!ACESSO.comandosPublicos.includes(command)) return; // silêncio: não expõe o que é só seu
    const verdict = checkRate(sender);
    if (verdict === 'block') return;
    if (verdict === 'warn') { await reply('calma aí, espera um minutinho e manda de novo', 'bravo'); return; }
  }

  // grupo onde o bot é usado: passa a ler o histórico inteiro dele (pódios prontos quando pedirem)
  if (isGroup && !rk.isTracked(jid) && (RANKING.outrosGrupos || jid === rk.mainJid()) && await isKnownCommand(command)) {
    rk.track(jid, null);
    sock.groupMetadata(jid).then(m => rk.track(jid, m.subject)).catch(() => {});
    rk.count(sock, message).catch(() => {}); // esta mensagem vira o ponto de partida
    startRanking(sock, true);
  }

  entry.state = 'rodando';
  const job = async () => { entry.state = await handleCommand(sock, message, msg, jid, text, command, isOwner, origem); };
  const kind = queueKind(command, text);
  if (isGroup) recordGroupUse(jid); // para saber quais grupos recebem "voltei"/"pausa"
  if (!kind) { job().catch(() => { entry.state = 'erro'; }); return; } // comandos leves não entram na fila

  const q = queues[kind];
  if (!isOwner) {
    if ((pending.get(sender) || 0) >= ACESSO.pedidosNaFilaPorPessoa) {
      entry.state = 'erro';
      await reply('você já tem pedidos na fila, espera eles saírem primeiro', 'espera'); return;
    }
    if (q.jobs.length >= q.cfg.maximo) {
      entry.state = 'erro';
      await reply(`a fila de ${q.cfg.nome} tá cheia agora, tenta daqui a pouco`, 'espera'); return;
    }
  }
  // passou da cota: não recusa, vai pro fim da fila (os pedidos dos outros passam na frente)
  const tipo = command === '!sa' ? 'som' : 'figurinha';
  const over = !isOwner && kind === 'figurinha' && overQuota(sender, tipo);
  const level = isOwner ? 0 : over ? 2 : 1;
  const pos = enqueue(kind, () => job().catch(e => { entry.state = 'erro'; throw e; }), sender, level);
  if (over) {
    const { maximo } = ACESSO.cotas[tipo];
    await reply(`você passou de ${maximo} figurinhas${tipo === 'som' ? ' com som' : ''} ⋆ foi pra fila de espera${pos > 0 ? `, ${pos}º lugar` : ''}`, 'espera');
  } else if (pos > 0) await reply(`você tá na fila ⋆ ${pos}º lugar`, 'espera');
}

async function isKnownCommand(command) {
  const name = command.slice(1);
  if (RESERVED.includes(name)) return true;
  return !!(await readCommands())[name];
}

/** !Baixar, !BAIXAR, !baixAr, !Sá → !baixar / !sa (ignora maiúsculas e acentos). */
function normalizeCommand(word) {
  return word.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// ---------- limites para outras pessoas ----------
const rate = new Map(); // remetente -> { start, count, warned }
function checkRate(sender) {
  const now = Date.now(), win = ACESSO.janelaSegundos * 1000;
  let r = rate.get(sender);
  if (!r || now - r.start > win) { r = { start: now, count: 0, warned: false }; rate.set(sender, r); }
  r.count++;
  if (rate.size > 500) for (const [k, v] of rate) if (now - v.start > win) rate.delete(k);
  if (r.count <= ACESSO.limitePorPessoa) return 'ok';
  if (r.warned) return 'block';
  r.warned = true;
  return 'warn';
}

// cota por pessoa: X figurinhas (ou X com som) por janela. Registra o pedido e diz se passou da cota.
const quotas = new Map(); // `${tipo}:${remetente}` -> [timestamps]
function overQuota(sender, tipo) {
  const { maximo, janelaMinutos } = ACESSO.cotas[tipo];
  const now = Date.now(), win = janelaMinutos * 60 * 1000, key = `${tipo}:${sender}`;
  const list = (quotas.get(key) || []).filter(t => now - t < win);
  const over = list.length >= maximo;
  if (!over) list.push(now); // pedido da fila de espera não conta (senão a espera nunca acaba)
  quotas.set(key, list);
  if (quotas.size > 1000) for (const [k, v] of quotas) if (!v.some(t => now - t < 60 * 60 * 1000)) quotas.delete(k);
  return over;
}

// ---------- filas ----------
// figurinha: !s, !sa (criando), !salvar · download: !baixar · o resto responde na hora
function queueKind(command, text) {
  if (command === '!baixar') return text.split(/\s+/)[1] ? 'download' : null;
  if (['!s', '!sticker', '!figurinha', '!salvar'].includes(command)) return 'figurinha';
  if (command === '!sa') return ['capturar', 'modo'].includes(text.split(/\s+/)[1]?.toLowerCase()) ? null : 'figurinha';
  return null;
}
const queues = Object.fromEntries(Object.entries(FILAS).map(([k, cfg]) => [k, { cfg, running: 0, jobs: [] }]));
const pending = new Map(); // remetente -> pedidos esperando/rodando

/** Enfileira e devolve a posição de espera (0 = já começou).
 *  level: 0 = você (fura a fila) · 1 = normal · 2 = passou da cota (fica atrás de todo mundo). */
function enqueue(kind, job, sender, level = 1) {
  const q = queues[kind];
  pending.set(sender, (pending.get(sender) || 0) + 1);
  const after = q.jobs.findIndex(j => j.level > level);
  q.jobs.splice(after < 0 ? q.jobs.length : after, 0, { job, sender, level });
  const waitPos = q.running < q.cfg.simultaneas ? 0 : q.jobs.findIndex(j => j.job === job) + 1;
  pump(kind);
  refreshQueueInfo();
  return waitPos;
}
function pump(kind) {
  const q = queues[kind];
  while (q.running < q.cfg.simultaneas && q.jobs.length) {
    const { job, sender } = q.jobs.shift();
    q.running++;
    // vigia: pedido travado há 5 min libera a vaga (senão a fila para pra todo mundo)
    withTimeout(job(), 5 * 60 * 1000, 'pedido travado na fila').catch(e => logError(`fila ${kind}`, e)).finally(() => {
      q.running--;
      const left = (pending.get(sender) || 1) - 1;
      if (left) pending.set(sender, left); else pending.delete(sender);
      pump(kind);
      refreshQueueInfo();
    });
  }
}
function refreshQueueInfo() {
  const parts = Object.values(queues).map(q => `${q.cfg.nome} ${q.running}/${q.cfg.simultaneas}${q.jobs.length ? ` +${q.jobs.length} esperando` : ''}`);
  ui.setInfo('fila', parts.join(' · '));
}

async function handleCommand(sock, message, msg, jid, text, command, isOwner, origem) {
      const t0 = Date.now();
      let done = null; // [tipo, texto] para o log da tela
      // `continue` virou `return` dentro desta função; o finally continua registrando o log
      try {
        if (['!ajuda', '!help'].includes(command)) {
          await sock.sendMessage(jid, { text: helpText(isOwner) }, { quoted: message });
          done = ['info', 'ajuda enviada'];
          return;
        }

        if (['!ranking', '!mensagens', '!msgs'].includes(command)) {
          const kind = command === '!ranking' ? 'pedidos' : 'mensagens';
          // no grupo: o ranking daquele grupo · no privado: o do grupo principal (só você)
          const target = jid.endsWith('@g.us') ? jid : isOwner ? rk.mainJid() : null;
          if (!target) throw new BotError(isOwner ? `não achei o grupo ${RANKING.grupo} 🔍` : 'esse comando é pra usar num grupo');
          if (!rk.isTracked(target)) {
            if (!RANKING.outrosGrupos && !isOwner) throw new BotError(`o ranking é do grupo ${RANKING.grupo}`);
            const nome = await sock.groupMetadata(target).then(m => m.subject).catch(() => null);
            rk.track(target, nome);
            await rk.count(sock, message); // esta mensagem vira o ponto de partida do histórico
          }
          if (isOwner && /^atualizar$/i.test(text.split(/\s+/)[1] || '')) {
            rk.restart(sock, target, s => ui.setInfo('ranking', s)).catch(e => logError('ranking', e)); // pedido seu: libera
            await sock.sendMessage(jid, { text: 'lendo o histórico do grupo de novo ⋆ nada conta duas vezes', mood: 'espera' }, { quoted: message });
            done = ['info', 'ranking: relendo histórico'];
            return;
          }
          startRanking(sock); // se o histórico tinha pausado (e já deu o tempo), retoma
          const { text: rankText, mentions } = await rk.rankingMessage(sock, target, message.key, kind);
          await sock.sendMessage(jid, { text: rankText, mentions, emoji: true }, { quoted: message });
          done = ['info', `pódio de ${kind}`];
          return;
        }

        if (command === '!novidades') {
          await sock.sendMessage(jid, { text: ultimaText(), emoji: true }, { quoted: message });
          done = ['info', 'novidades enviadas'];
          return;
        }

        if (command === '!atualizacoes') {
          const tudo = /^tudo$/i.test(text.split(/\s+/)[1] || '');
          await sock.sendMessage(jid, { text: novidadesText(tudo), emoji: true }, { quoted: message });
          done = ['info', 'atualizações enviadas'];
          return;
        }

        if (command === '!baixar') {
          const url = text.split(/\s+/)[1];
          if (!url) throw new BotError('manda assim: !baixar LINK');
          if (!validUrl(url)) throw new BotError('esse link eu não baixo 🙅 só Pinterest, TikTok, Instagram ou X');
          await sock.sendMessage(jid, { text: 'baixando…', mood: 'espera' }, { quoted: message });
          const file = await downloadLink(url);
          const ext = path.extname(file).toLowerCase();
          const buffer = await fs.readFile(file);
          if (['.jpg','.jpeg','.png','.webp'].includes(ext)) {
            await sock.sendMessage(jid, { image: buffer, caption: caption('pronto ⋆ responde com !s (ou !sa se tiver som) pra virar figurinha') }, { quoted: message });
          } else {
            await sock.sendMessage(jid, { video: buffer, caption: caption('pronto ⋆ responde com !s (ou !sa se tiver som) pra virar figurinha') }, { quoted: message });
          }
          await fs.unlink(file).catch(() => {});
          done = ['ok', 'mídia baixada'];
          return;
        }

        if (command === '!listar') {
          const commands = await readCommands();
          const names = Object.keys(commands);
          await sock.sendMessage(jid, { text: names.length
            ? `suas figurinhas ⋆｡˚\n${names.map(n => `!${n}${commands[n].endsWith('.sa') ? ' ♬' : ''}`).join('\n')}`
            : 'você ainda não salvou nenhuma figurinha' }, { quoted: message });
          done = ['info', `${names.length} figurinha(s) listada(s)`];
          return;
        }

        if (command === '!salvar') {
          const name = text.split(/\s+/)[1];
          if (!name) throw new BotError('manda assim: !salvar NOME (respondendo uma mídia)');
          let media;
          if (getContentType(msg) && ['imageMessage','videoMessage','documentMessage'].includes(getContentType(msg))) {
            media = await getMedia({ ...message, message: msg }, sock);
          } else {
            media = await getQuotedMedia({ ...message, message: msg }, sock);
          }
          if (!media) throw new BotError('responde uma imagem, vídeo ou GIF com !salvar NOME');
          await makeSticker(media, sock, jid, message, name);
          done = ['ok', 'figurinha salva'];
          return;
        }

        if (command === '!sa') {
          const [, arg, modeArg] = text.toLowerCase().split(/\s+/);
          await handleAudioSticker(sock, jid, message, msg, arg, modeArg, isOwner);
          done = arg === 'capturar' ? ['info', 'modo captura ligado']
            : arg === 'modo' ? ['info', 'formato do áudio'] : ['som', 'figurinha com som'];
          return;
        }

        const customName = command.startsWith('!') ? command.slice(1) : '';
        if (customName && !RESERVED.includes(customName)) {
          const commands = await readCommands();
          if (commands[customName]) {
            const file = commands[customName];
            if (file.endsWith('.sa')) {
              await createSoundSticker(sock, jid, await loadSoundParts(file), message);
            } else {
              const stickerBuffer = await fs.readFile(path.join(STICKERS, file));
              await sock.sendMessage(jid, { sticker: addStickerMetadata(stickerBuffer) }, { quoted: message });
            }
            done = [file.endsWith('.sa') ? 'som' : 'ok', 'figurinha salva enviada'];
            return;
          }
        }

        if (['!s', '!sticker', '!figurinha'].includes(command)) {
          let media;
          if (getContentType(msg) && ['imageMessage','videoMessage','documentMessage'].includes(getContentType(msg))) {
            media = await getMedia({ ...message, message: msg }, sock);
          } else {
            media = await getQuotedMedia({ ...message, message: msg }, sock);
          }
          if (!media) throw new BotError('manda uma imagem, vídeo ou GIF com !s na legenda, ou responde uma com !s ✨');
          await makeSticker(media, sock, jid, message);
          done = ['ok', 'figurinha criada'];
        }
      } catch (error) {
        const friendly = friendlyError(error);
        if (!(error instanceof BotError)) logError(command, error);
        // na tela: só o texto, sem emoji; o erro técnico vai numa linha discreta abaixo da tela
        done = ['erro', friendly.replace(/\s*\p{Extended_Pictographic}.*$/u, '').slice(0, 40)];
        await sock.sendMessage(jid, { text: friendly, mood: 'erro' }, { quoted: message }).catch(() => {});
      } finally {
        if (done) {
          ui.log(done[0], command, done[1], done[0] === 'info' ? null : Date.now() - t0, origem);
          if (['!salvar', '!sa'].includes(command)) ui.setInfo('acervo', await savedSummary());
        }
        // resultado pra saber se uma edição posterior ainda deve rodar
        // eslint-disable-next-line no-unsafe-finally
        return !done ? 'nada' : done[0] === 'erro' ? 'erro' : 'ok';
      }
}

// "compartilhar mensagens recentes" do admin: abre o pacote e conta no ranking do grupo
async function readSharedHistory(sock, jid, bundle) {
  if (!RANKING.outrosGrupos && jid !== rk.mainJid()) return;
  try {
    const messages = await downloadGroupHistory(bundle);
    const nome = await sock.groupMetadata(jid).then(m => m.subject).catch(() => null);
    const n = await rk.importShared(sock, jid, messages, nome);
    ui.log('info', 'histórico', `${n} msg(s) compartilhada(s)`);
    startRanking(sock, true); // continua lendo o que veio antes do pacote
  } catch (e) {
    logError('histórico do grupo', e);
  }
}

// Pedir histórico antigo ao celular faz aparecer "sincronizando" nele. Por isso só acontece
// depois de conectar pelo QR (nessa execução do bot) ou com "!ranking atualizar" (você).
let syncLiberado = false;
function startRanking(sock, force = false) {
  if (!syncLiberado) return;
  rk.backfill(sock, s => ui.setInfo('ranking', s), force).catch(e => logError('ranking', e));
}

async function savedSummary() {
  const files = Object.values(await readCommands());
  const som = files.filter(f => f.endsWith('.sa')).length;
  return `${files.length} figurinha(s) salva(s)${som ? ` · ${som} com som ♬` : ''}`;
}

const BAILEYS_VERSION = JSON.parse(await fs.readFile(
  path.join(ROOT, 'node_modules', '@whiskeysockets', 'baileys', 'package.json'), 'utf8')).version;
await ui.initUI([
  ['bot', 'figurinhas · uso pessoal'],
  ['acesso', ACESSO.outrasPessoas ? 'todo mundo faz figurinha · o resto é só seu' : 'só você'],
  ['motor', `baileys ${BAILEYS_VERSION} · node ${process.version.slice(1)}`],
  ['mídia', 'ffmpeg · yt-dlp · sharp'],
  ['acervo', await savedSummary()],
  ['comandos', '!s !sa !baixar !ranking !mensagens !salvar'],
  ['ranking', rk.status(false)],
  ['fila', 'figurinhas 0/' + FILAS.figurinha.simultaneas + ' · downloads 0/' + FILAS.download.simultaneas]
]);

// ---------- despedida ao fechar ----------
// Ctrl+C = SIGINT · fechar a janela = SIGHUP (o Windows dá ~10s antes de matar o processo)
// Reinício de manutenção: ACERVO_SILENCIOSO=1 ou o arquivo .reinicio-silencioso (criado há
// menos de 5 min, apagado ao ler). Assim o "voltei" só vai quando é você que liga o bot.
const SILENT_FLAG = path.join(ROOT, '.reinicio-silencioso');
async function silentRestart() {
  if (process.env.ACERVO_SILENCIOSO === '1') return true;
  const stat = await fs.stat(SILENT_FLAG).catch(() => null);
  if (!stat) return false;
  await fs.unlink(SILENT_FLAG).catch(() => {});
  return Date.now() - stat.mtimeMs < 5 * 60 * 1000;
}
const SILENT_START = await silentRestart();

let liveSock = null, saidHello = false, closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  ui.status('◌', 'despedindo dos grupos…');
  try {
    // .reinicio-silencioso criado antes do restart (servidor: scripts/reiniciar-silencioso.sh): sem despedida
    if (liveSock && !fsSync.existsSync(SILENT_FLAG)) {
      const n = await announce(liveSock, 'pausa', AVISOS.pausa, 'espera', 5000);
      if (n) ui.log('info', 'aviso', `"pausa" em ${n} grupo(s)`);
    }
  } finally {
    flushPresence();
    rk.flush();
    process.exit(0);
  }
}
for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM']) process.on(sig, shutdown);

start().catch(err => { ui.status('✕', `falha ao iniciar: ${err.message}`); process.exit(1); });
