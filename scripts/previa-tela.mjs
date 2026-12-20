// Prévia da tela do bot com dados de exemplo (não conecta no WhatsApp).
// Uso: node scripts/previa-tela.mjs        (tema: set ACERVO_TEMA=escuro)
import * as ui from '../src/ui.js';
const wait = ms => new Promise(r => setTimeout(r, ms));
await ui.initUI([
  ['bot', 'figurinhas · uso pessoal'],
  ['acesso', 'todo mundo faz figurinha · o resto é só seu'],
  ['motor', `baileys 7.0.0-rc14 · node ${process.version.slice(1)}`],
  ['mídia', 'ffmpeg · yt-dlp · sharp'],
  ['acervo', '12 figurinha(s) salva(s) · 3 com som ♬'],
  ['comandos', '!s !sa !baixar !salvar !listar'],
  ['fila', 'figurinhas 1/2 +3 esperando · downloads 1/1']
]);
if (process.argv.includes('--qr')) {
  ui.status('◌', 'esperando você ler o QR code');
  ui.showQR('previa-acervo-nao-e-um-qr-de-verdade');
} else {
  ui.status('●', 'online · desde 22:41');
  ui.log('info', '!ajuda', 'ajuda enviada', null, 'grupo');
  ui.log('ok', '!s', 'figurinha criada', 840, 'privado');
  ui.log('som', '!sa', 'figurinha com som', 3120, 'você');
  ui.log('ok', '!salvar', 'figurinha salva', 910, 'você');
  ui.log('erro', '!baixar', 'não consegui acessar o site agora', 9120, 'grupo');
  ui.log('som', '!gato', 'figurinha salva enviada', 400, 'você');
}
if (!process.argv.includes('--once')) await wait(1e9);
