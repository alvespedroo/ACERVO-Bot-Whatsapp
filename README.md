# ᴀᴄᴇʀᴠᴏ ♬.ᐟ `[=ᵕᴗᵕ=]`

Bot de WhatsApp que faz figurinhas (inclusive **com som**), baixa vídeos por link e monta rankings dos grupos.
Roda no seu próprio número, direto do seu PC.

> **O visual não é criação minha.** O rostinho `[=ᵕᴗᵕ=]` e o desenho em ASCII que aparece no terminal são
> a logo do álbum **_I Love My Computer_**, da **[Ninajirachi](https://ninajirachi.bandcamp.com)**.
> O visual do bot é inspirado nele. Veja os [créditos](#créditos).

## O que ele faz

- **Figurinhas** de imagem, vídeo e GIF, em 512×512 e sempre com até 1 MB
- **Figurinhas com som** de vídeos de até 15 segundos
- **Download por link** do TikTok, Instagram, Pinterest e X
- **Rankings** de quem mais conversa e de quem mais pede figurinha em cada grupo
- **Filas e limites por pessoa**, para o grupo não travar o bot
- **Volta sozinho** em 30 segundos se cair

## Comandos

Mande a mídia com o comando na legenda ou responda a uma mídia com ele.

| Comando | O que faz |
|---|---|
| `!s` | figurinha de imagem, vídeo ou GIF |
| `!sa` | figurinha com som |
| `!baixar LINK` | baixa o vídeo ou a imagem do link |
| `!mensagens` | pódio de quem mais conversa no grupo |
| `!ranking` | pódio de quem mais pede figurinha e download |
| `!novidades` | o que mudou na última versão |
| `!atualizacoes` | as últimas versões |
| `!ajuda` | lista os comandos |

Só o dono do número usa:

| Comando | O que faz |
|---|---|
| `!salvar NOME` | salva uma figurinha e cria o comando `!NOME` |
| `!listar` | mostra as figurinhas salvas |

## Como instalar (Windows)

1. Instale o [Node.js](https://nodejs.org/) 20 ou mais novo.
2. Instale o FFmpeg e o yt-dlp:

   ```powershell
   winget install Gyan.FFmpeg.Shared
   winget install yt-dlp.yt-dlp
   ```

3. Diga ao bot para usar os programas instalados no sistema:

   ```powershell
   setx ACERVO_FFMPEG ffmpeg
   setx ACERVO_YTDLP yt-dlp
   ```

4. Baixe este projeto e abra o `INICIAR.bat`. Na primeira vez ele instala o resto sozinho.
5. Leia o QR code no celular: **WhatsApp › Dispositivos conectados › Conectar dispositivo**.

Os limites, avisos e filas se ajustam em [`src/config.js`](src/config.js).
Para definir o grupo principal do ranking, crie um `config.local.json` na pasta do bot:

```json
{ "grupoPrincipal": "Nome do seu grupo" }
```

O guia completo está no [LEIA-ME.txt](LEIA-ME.txt), e os detalhes técnicos no [RESUMO-TECNICO.md](RESUMO-TECNICO.md).
Para Linux, o [NUVEM-ORACLE.md](NUVEM-ORACLE.md) serve de base, mas essa instalação ainda não foi testada.

## Antes de usar

- **Não é um bot oficial.** Ele usa o [Baileys](https://github.com/WhiskeySockets/Baileys), que não tem ligação com o
  WhatsApp. Pode parar de funcionar ou causar restrições na conta. Prefira um número secundário.
- **Nunca compartilhe a pasta `sessao`.** Quem tiver esses arquivos entra no seu WhatsApp.
- **Avise o grupo.** O `ranking.json` guarda no seu PC os nomes e a contagem de mensagens dos participantes.
- **Baixe só o que você pode usar**, respeitando os direitos autorais e as regras de cada site.

## Créditos

**Visual:** o rostinho `[=ᵕᴗᵕ=]` e a logo em `assets/`, que o bot transforma em ASCII no terminal, vêm do álbum
**_I Love My Computer_** (2025), da **Ninajirachi**. Todos os direitos dessa arte são da artista e de quem a criou.
Este é um projeto de fã, sem fins lucrativos e sem ligação com ela. [Ouça no Bandcamp](https://ninajirachi.bandcamp.com) ♬

**Feito com:** [Baileys](https://github.com/WhiskeySockets/Baileys), [FFmpeg](https://ffmpeg.org),
[yt-dlp](https://github.com/yt-dlp/yt-dlp) e [sharp](https://sharp.pixelplumbing.com).
O código foi desenvolvido com ajuda de IA (Claude Code).
