// !novidades (só a última versão) e !atualizacoes (as últimas / todas): o que mudou no bot,
// escrito pra quem USA (não pra quem mantém).
// Versão nova? Põe no topo da lista e muda "version" no package.json.
// Numeração: cada atualização sobe 0.1; depois de x.9 vem (x+1).0 (1.9 -> 2.0, 2.9 -> 3.0).

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const VERSAO = (() => { try { return require('../package.json').version.replace(/\.0$/, ''); } catch { return '?'; } })();

export const NOVIDADES = [
  { versao: '3.7', itens: [
    'se o bot cair, ele volta sozinho em uns 30 segundos'
  ] },
  { versao: '3.6', itens: [
    'assinatura nova nas figurinhas: ᴀᴄᴇʀᴠᴏ ♬.ᐟ'
  ] },
  { versao: '3.5', itens: [
    'o bot pode ficar ligado 24h num servidor na nuvem, sem depender do PC do dono'
  ] },
  { versao: '3.4', itens: [
    'figurinha de vídeo mais nítida e menos travada, ainda leve pra encaminhar no WhatsApp',
    '!sa de vídeo longo (15 s): mais quadros por segundo e imagem sem borrão'
  ] },
  { versao: '3.3', itens: [
    '!sa: o vídeo da figurinha dura o áudio inteiro, não fica mais repetindo um pedaço enquanto o som continua'
  ] },
  { versao: '3.2', itens: [
    '!baixar mais rápido: vídeo do TikTok vem direto no formato que o celular toca, sem precisar converter, e bem mais leve',
    'dá pra baixar 2 vídeos ao mesmo tempo, menos espera na fila'
  ] },
  { versao: '3.1', itens: [
    'figurinha de vídeo bem mais nítida: não fica mais borrada pra caber no WhatsApp',
    'figurinha animada sai até 2x mais rápido (com som, até 4x)',
    'pode pedir bem mais figurinha seguida sem o bot pedir calma'
  ] },
  { versao: '3.0', itens: [
    '!s, !sa e !baixar voltaram: o WhatsApp mudou o jeito de entregar os status e isso travava os pedidos',
    'pedido mandado enquanto o bot reconecta não se perde mais'
  ] },
  { versao: '2.9', itens: [
    'figurinha e download voltaram a sair na hora: a contagem do ranking não segura mais os pedidos'
  ] },
  { versao: '2.8', itens: [
    'conexão com o WhatsApp mais estável: o bot se atualiza sozinho quando o WhatsApp muda de versão'
  ] },
  { versao: '2.7', itens: [
    'figurinha animada não fica mais travada: mantém o fps do vídeo (nunca abaixo de 15)',
    'compressão mais caprichada: menos quadriculado e o !s não corta mais o vídeo à toa'
  ] },
  { versao: '2.6', itens: [
    '!baixar traz o vídeo na melhor qualidade que cabe (até 1080p), bem menos pixelado',
    'todo vídeo baixado toca em qualquer celular e continua virando figurinha com !s / !sa'
  ] },
  { versao: '2.5', itens: [
    'nos pódios de !mensagens e !ranking cada pessoa vem marcada com @',
    'o fim do pódio ficou mais limpo: só o total do grupo'
  ] },
  { versao: '2.4', itens: [
    'o histórico antigo dos grupos é lido com mais calma, pra o WhatsApp não travar a leitura',
    'pódio empatado fica em ordem alfabética'
  ] },
  { versao: '2.3', itens: [
    '!mensagens mostra todo mundo do grupo, de quem mais manda mensagem até quem menos'
  ] },
  { versao: '2.2', itens: [
    'quando um admin adiciona o bot num grupo e compartilha as mensagens recentes, essas mensagens também entram nos pódios'
  ] },
  { versao: '2.1', itens: [
    'o bot lê a conversa inteira de todo grupo onde é usado, então os pódios já ficam prontos',
    '!novidades ⇢ o que mudou na última versão',
    '!atualizacoes ⇢ as últimas versões (!atualizacoes tudo mostra todas)'
  ] },
  { versao: '2.0', itens: [
    '!mensagens ⇢ pódio de quem mais manda mensagem no grupo',
    '!ranking ⇢ pódio de quem mais pede figurinha, figurinha com som e download',
    'cada grupo tem o próprio histórico, contado desde o começo da conversa',
    '!atualizacoes ⇢ esta lista de novidades'
  ] },
  { versao: '1.9', itens: ['primeiro ranking do grupo principal'] },
  { versao: '1.8', itens: ['errou o comando? é só editar a mensagem que o bot entende'] },
  { versao: '1.7', itens: ['figurinha sempre abaixo de 1 MB: acabou o "não disponível" e o "pesada demais"'] },
  { versao: '1.6', itens: ['quem pede muita figurinha seguida vai pra fila de espera, sem travar os outros'] },
  { versao: '1.5', itens: ['a fila de figurinhas não trava mais'] },
  { versao: '1.4', itens: ['animação lisa, com o fps do próprio vídeo'] },
  { versao: '1.3', itens: ['figurinha com som de até 15 segundos'] },
  { versao: '1.2', itens: ['figurinha fica pronta bem mais rápido'] },
  { versao: '1.1', itens: [
    'figurinha leve, pra encaminhar sem aviso de pesada',
    'comando com maiúscula ou acento também funciona (!S, !Sá)',
    'download do X mais confiável'
  ] },
  { versao: '1.0', itens: ['primeira versão: !s, !sa e !baixar'] }
];

const LINHA = '┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈';

/** !novidades: só o que mudou na última versão. Usa emoji. */
export function ultimaText() {
  const v = NOVIDADES[0];
  const lines = [`🆕 novidades da v${v.versao}`, ''];
  for (const item of v.itens) lines.push(`✦ ${item}`);
  lines.push('', LINHA, '!atualizacoes ⇢ versões anteriores');
  return lines.join('\n');
}

/** !atualizacoes: as 3 últimas versões (tudo = histórico completo). Usa emoji. */
export function novidadesText(tudo = false) {
  const lista = tudo ? NOVIDADES : NOVIDADES.slice(0, 3);
  const lines = ['📰 atualizações do acervo', `versão atual ⇢ v${VERSAO}`];
  lista.forEach((v, i) => {
    lines.push('', `${i === 0 ? '🆕' : '🔹'} *v${v.versao}*`);
    for (const item of v.itens) lines.push(`✦ ${item}`);
  });
  if (!tudo && NOVIDADES.length > 3) lines.push('', LINHA, '!atualizacoes tudo ⇢ todas as versões');
  return lines.join('\n');
}
