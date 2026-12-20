import fs from 'node:fs';

// Ajustes pessoais (não vão pro Git): config.local.json na pasta do bot.
// Exemplo: { "grupoPrincipal": "Nome do seu grupo" }
const LOCAL = (() => {
  const arquivo = new URL('../config.local.json', import.meta.url);
  return fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')) : {};
})();

// Quem pode usar o bot. O bot roda no SEU número, então os limites protegem você.
// Valores pensados para um grupo de ~10 pessoas ativas.

export const ACESSO = {
  // false = só você usa
  outrasPessoas: true,
  // onde outras pessoas podem usar (conversa com você no privado e/ou grupos em que você está)
  noPrivado: true,
  emGrupos: true,
  // comandos liberados para outras pessoas; o resto (!salvar, !listar, !NOME, ajustes do !sa) é só seu
  comandosPublicos: ['!ajuda', '!help', '!s', '!sticker', '!figurinha', '!sa', '!baixar', '!ranking', '!mensagens', '!msgs', '!atualizacoes', '!novidades'],

  // anti-flood por pessoa (você não tem limite)
  limitePorPessoa: 10,      // comandos...
  janelaSegundos: 60,       // ...a cada X segundos
  pedidosNaFilaPorPessoa: 8, // quantos pedidos a mesma pessoa pode ter esperando/rodando ao mesmo tempo

  // cota de figurinhas por pessoa (você não tem cota). Passou disso, o pedido não é recusado:
  // vai pra fila de espera, atrás dos pedidos de todo mundo.
  cotas: {
    figurinha: { maximo: 15, janelaMinutos: 10 }, // !s / !sticker / !figurinha
    som: { maximo: 5, janelaMinutos: 60 }        // !sa: mais pesada pro PC, janela maior
  }
};

// Filas: o PC faz poucos trabalhos pesados por vez e os outros esperam a vez.
// Seus pedidos furam a fila.
export const FILAS = {
  figurinha: { simultaneas: 3, maximo: 20, nome: 'figurinhas' }, // !s, !sa, !salvar
  download: { simultaneas: 2, maximo: 8, nome: 'downloads' }     // !baixar
};

// Aviso automático quando o bot liga ("voltei") e quando você fecha ("vou dar uma pausa").
// Só vai para GRUPOS que pediram bastante coisa nas últimas 24h; ninguém mais recebe.
export const AVISOS = {
  ativo: true,
  minimoPedidos24h: 5, // pedidos (de qualquer pessoa) no grupo nas últimas 24h
  voltei: 'voltei ⋆ já pode mandar figurinha\n!ajuda pra ver os comandos',
  pausa: 'vou dar uma pausa ⋆ volto logo'
};

// Tamanho das figurinhas. O bot comprime até ficar "leve" (abaixo disso o WhatsApp
// encaminha sem reclamar); se a mídia não couber, manda a menor versão até o máximo.
export const FIGURINHA = {
  leveParada: 100 * 1024,   // figurinha normal (imagem)
  leveAnimada: 500 * 1024,  // figurinha animada / com som
  maximo: 1000 * 1024,     // teto do WhatsApp: acima de ~1 MB a figurinha chega "não disponível"/"pesada demais"
  fps: 24                   // fps máximo da animação (usa o do vídeo até esse valor; 30 = mais lisa e mais pesada)
};

// !ranking: quem mais pede no grupo principal. Conta a conversa INTEIRA: o bot pede o
// histórico antigo ao seu celular (50 mensagens por vez, devagar) e soma os pedidos novos.
export const RANKING = {
  grupo: LOCAL.grupoPrincipal || '', // grupo principal (config.local.json): o histórico dele é lido primeiro (maiúscula/acento não importam)
  outrosGrupos: true,       // true = !ranking / !mensagens funcionam em qualquer grupo, cada um com o próprio histórico
  top: 10,                  // quantas pessoas aparecem no !ranking (pedidos)
  marcar: true,             // true = marca (@) cada pessoa nos pódios; false = só o nome, sem notificar
  topMensagens: 0,          // quantas aparecem no !mensagens (0 = todo mundo, de quem mais manda até quem menos)
  esperaSegundos: 5,        // pausa entre cada lote de histórico pedido ao celular (devagar: o WhatsApp limita)
  tentarDeNovoMinutos: 30,  // celular parou de responder: espera isso antes de tentar de novo
  contar: {                 // o que conta como pedido
    '!s': 'figurinha', '!sticker': 'figurinha', '!figurinha': 'figurinha',
    '!sa': 'som', '!baixar': 'download'
  }
};

// Figurinhas que o BOT manda saem das suas "recentes" (o bot usa seu número, então
// o WhatsApp acharia que foi você). Suas figurinhas, mandadas por você, não são tocadas.
export const RECENTES = {
  limparFigurinhasDoBot: true,
  esperarSegundos: 4 // espera o celular registrar o envio antes de pedir a remoção
};
