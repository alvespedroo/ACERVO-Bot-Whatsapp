// Identidade das mensagens do bot no WhatsApp: mesma estética do terminal e do logo [=ᵕᴗᵕ=].
//
//   ⟡ ᴀᴄᴇʀᴠᴏ ♬.ᐟ [=ᵕᴗᵕ=]
//   ╰┈➤ texto da resposta

export const ASSINATURA = '⟡ ᴀᴄᴇʀᴠᴏ ♬.ᐟ';

// O rostinho muda conforme o humor da resposta.
export const ROSTOS = {
  ok: '[=ᵕᴗᵕ=]',
  som: '[=ᵕᴗᵕ=] ♬',
  espera: '[=-ᴗ-=]',
  erro: '[=;ᴗ;=]',
  bravo: '[=ò_ó=]'
};

// O rostinho faz o papel do emoji: emoji no fim some, emoji no meio vira separador ⋆
const EMOJI_END = /\s*(?:\p{Extended_Pictographic}️?\s*)+$/gmu;
const EMOJI_MID = /\s*(?:\p{Extended_Pictographic}️?\s*)+/gu;
const clean = text => String(text).replace(EMOJI_END, '').replace(EMOJI_MID, ' ⋆ ').trim();

/** Texto simples -> mensagem com a cara do acervo. */
export function brand(text, mood = 'ok', emoji = false) {
  // emoji: true mantém os emojis do texto (pódios, novidades)
  const [first, ...rest] = (emoji ? String(text).trim() : clean(text)).split('\n');
  return `${ASSINATURA} ${ROSTOS[mood] || ROSTOS.ok}\n╰┈➤ ${first}${rest.length ? `\n${rest.join('\n')}` : ''}`;
}

/** Legenda curta (uma linha) para mídias enviadas pelo bot. */
export const caption = text => `${ROSTOS.ok} ${clean(text)}`;

export function helpText(isOwner) {
  const linhas = [
    'comandos ⋆｡˚',
    '⋆ !s ⇢ figurinha de imagem, vídeo ou gif',
    '⋆ !sa ⇢ figurinha com som (vídeo até 15s)',
    '⋆ !baixar LINK ⇢ tiktok, insta, pinterest, x',
    '⋆ !mensagens ⇢ pódio de quem mais conversa no grupo',
    '⋆ !ranking ⇢ pódio de quem mais pede figurinha',
    '⋆ !novidades ⇢ o que mudou na última versão',
    '⋆ !atualizacoes ⇢ as últimas versões do bot'
  ];
  if (isOwner) linhas.push('⋆ !salvar NOME ⇢ cria o comando !NOME', '⋆ !listar ⇢ suas figurinhas salvas');
  linhas.push('', 'manda a mídia com o comando na legenda ou responde a mídia com ele');
  return linhas.join('\n');
}
