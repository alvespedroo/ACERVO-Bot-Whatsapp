// Transforma erros técnicos (yt-dlp, ffmpeg, WhatsApp) em respostas curtas de bot.

const RULES = [
  [/getaddrinfo|Failed to resolve|ENOTFOUND|EAI_AGAIN|Name or service not known|Temporary failure in name resolution/i,
    'não consegui acessar o site agora 📡 parece ser a internet do PC. tenta de novo daqui a pouco'],
  [/timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|Connection aborted|Read timed out/i,
    'o site demorou demais pra responder ⏳ tenta de novo'],
  [/private|login|log in|sign in|cookies|requires authentication|age.?restricted/i,
    'esse post é privado ou pede login 🔒'],
  [/HTTP Error 429|Too Many Requests|rate.?limit/i,
    'o site bloqueou por excesso de pedidos 🚧 espera uns minutos'],
  [/HTTP Error 404|not found|removed|unavailable|does not exist|deleted/i,
    'esse post não existe mais ou foi removido 🫥'],
  [/Unsupported URL|no video formats|No media found|There is no video/i,
    'não achei mídia nesse link 🤔'],
  [/File is larger|max-filesize|maior que/i,
    'o arquivo é grande demais 📦'],
  [/Invalid data found|could not find codec|moov atom|Error while decoding|Conversion failed/i,
    'não consegui converter essa mídia 🎞️ tenta outro arquivo'],
  [/reupload|media.*(expired|not available)|Failed to fetch stream|403/i,
    'a mídia expirou no WhatsApp 📭 manda de novo'],
];

/** Mensagens que já foram escritas para o usuário passam direto. */
export class BotError extends Error {}

export function friendlyError(error) {
  if (error instanceof BotError) return error.message;
  const raw = String(error?.message || error || '');
  for (const [pattern, text] of RULES) if (pattern.test(raw)) return text;
  return 'deu ruim aqui 😵 tenta de novo';
}

export const isNetworkError = error =>
  RULES[0][0].test(String(error?.message || '')) || RULES[1][0].test(String(error?.message || ''));
