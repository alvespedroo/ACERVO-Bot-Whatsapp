# Acervo — Resumo técnico do projeto

> Bot de WhatsApp para figurinhas, downloads de mídia e rankings de grupo.
> Levantamento feito a partir do código-fonte (`src/`, `scripts/`), do `LEIA-ME.txt`,
> do changelog (`src/novidades.js`), dos logs de diagnóstico e das notas de manutenção.
> Período: 25/11/2026 a 06/12/2026 · versão atual **3.4** · 25 versões publicadas.

---

## 1. Visão geral

O **Acervo** é um bot em Node.js que roda no número pessoal de WhatsApp do autor e atende
grupos e conversas privadas. Ele:

- transforma imagens, vídeos e GIFs em **figurinhas** (estáticas e animadas, 512×512, WebP);
- cria **figurinhas com som nativas** (recurso beta do WhatsApp, sem suporte na biblioteca usada);
- **baixa vídeos** de Pinterest, TikTok, Instagram Reels e X;
- mantém **rankings por grupo** (quem mais manda mensagem / quem mais usa o bot);
- tem fila de processamento, cotas por usuário, anti-flood e interface própria no terminal.

**Escala do código:** ~2.500 linhas de JavaScript em 12 módulos + 2 scripts utilitários.

**Uso real (dados de `ranking.json`):** 4 grupos acompanhados, 27 participantes,
~6.500 mensagens contadas e ~485 pedidos ao bot registrados.

---

## 2. Tecnologias usadas

| Área | Tecnologia | Uso no projeto |
|---|---|---|
| Linguagem / runtime | **Node.js 20+**, JavaScript (ES Modules), `async/await` | Todo o bot |
| Protocolo WhatsApp | **Baileys** (`@whiskeysockets/baileys` 7.0 rc) | Conexão via WebSocket com o WhatsApp Web, envio/recebimento, sincronização |
| Serialização | **Protocol Buffers** (protobuf) — leitor/escritor próprio | Montar e ler campos que a biblioteca descarta (figurinha com som, pacote de histórico) |
| Criptografia | `node:crypto` — **HKDF-SHA256, AES-256-CBC, HMAC-SHA256** | Abrir o pacote de histórico compartilhado do grupo |
| Compressão | `node:zlib` (inflate) | Pacote de histórico |
| Processamento de vídeo/áudio | **FFmpeg / FFprobe** (`libwebp_anim`, `ffv1`, Opus, filtros `hqdn3d`, `lanczos`, `aresample`) | Figurinhas animadas, áudio Ogg/Opus, conversão HEVC/VP9 → H.264 |
| Processamento de imagem | **sharp** (libvips) | Figurinha estática, ícone `.ico`, dot art do terminal |
| Download de mídia | **yt-dlp** + API pública **FxTwitter** (fallback) | `!baixar` |
| Formatos binários | **WebP (RIFF/VP8/VP8L/VP8X/EXIF)** manipulado byte a byte | Assinatura/metadados do pacote de figurinhas |
| Logs | **pino** (JSON estruturado) + `erros.log` próprio | Diagnóstico de conexão e erros técnicos |
| Interface | Terminal ANSI **truecolor**, braille dot art, temas claro/escuro | Painel estilo *neofetch* |
| Concorrência | `Promise.all`, filas com prioridade, *timeouts* | Encodes paralelos (1 núcleo por encode), filas de jobs |
| Persistência | Arquivos JSON com escrita em *debounce* | `ranking.json`, `estado.json`, `comandos.json` |
| Automação Windows | `.bat`, atalho `.lnk`, sinais `SIGINT`/`SIGHUP` | Instalação/início com 1 clique, desligamento gracioso |
| Desenvolvimento | **Desenvolvimento assistido por IA** (agente Claude Code) | Engenharia reversa, depuração por logs, otimização, documentação |

---

## 3. Arquitetura (módulos)

| Módulo | Responsabilidade |
|---|---|
| `src/index.js` | Conexão, roteamento de comandos, filas, cotas, compressão, downloads, edição de comandos, reconexão |
| `src/audioSticker.js` | Figurinha com som nativa: protobuf "na mão", detecção automática do envelope (campo 134) |
| `src/groupHistory.js` | Abre o `messageHistoryBundle` (HKDF + AES-CBC + HMAC + zlib + protobuf) |
| `src/ranking.js` | Contagem por grupo com deduplicação por id, leitura paginada do histórico, pódios |
| `src/stickerMeta.js` | Injeta bloco EXIF no WebP (converte WebP simples em VP8X) |
| `src/recents.js` | Remove figurinhas do bot das "recentes" do dono via *app state sync* (`appPatch`) |
| `src/presence.js` | Avisos automáticos só para grupos ativos (≥5 pedidos/24h, intervalo mínimo 30 min) |
| `src/errors.js` | Traduz erros técnicos (rede, 429, 404, codec…) em mensagens amigáveis via regex |
| `src/config.js` | Todos os limites ajustáveis (cotas, filas, tamanhos, ranking) |
| `src/ui.js` | Tela do terminal sem dados pessoais (pronta para print) |
| `src/novidades.js` / `src/voice.js` | Changelog voltado ao usuário e identidade das mensagens |

---

## 4. Problemas resolvidos

### 4.1 Bot parou de receber comandos (v3.0) — depuração de protocolo
- **Sintoma:** `!s`, `!sa` e `!baixar` pararam sem nenhum erro registrado.
- **Investigação:** análise do log estruturado do Baileys (`diagnostico/conexao.log`): faltava a
  linha "handled N offline messages" → a fila de recebimento estava travada.
- **Causa raiz:** o WhatsApp passou a entregar status (stories) como *stanzas* `<status>`,
  que a biblioteca não tratava; sem confirmação (ack), o servidor segurava todas as mensagens.
- **Solução:** handler `CB:status` que confirma e descarta essas stanzas (`buildAckStanza`).
  Também passou a atender comandos enviados durante a reconexão.

### 4.2 QR Code não aparecia / erro 405 (v2.8)
- O WhatsApp recusava a versão de protocolo embutida na biblioteca.
- **Solução:** busca automática da versão mais recente do WhatsApp Web a cada execução,
  identificação como Windows/Chrome e **backoff exponencial** entre tentativas (2 s → até 60 s).

### 4.3 Figurinha "pesada demais" / "não disponível" (v1.1 → v3.4)
- Limite real do WhatsApp: ~1 MB por figurinha. Vídeos longos estouravam ou ficavam borrados.
- **Solução — pipeline de compressão com otimização multicritério**
  (prioridade: nitidez → fluidez → duração → tamanho):
  - recorte 512×512 feito **uma vez** em arquivo intermediário sem perda (FFV1);
  - **amostra de 2 s** para estimar o tamanho final e pular direto para o nível que cabe;
  - **busca em níveis** (qualidade → fps 18/15/12/10 → encurtar → suavizar), com modelo de
    estimativa de tamanho por nível;
  - **encodes em paralelo**, um por núcleo, testando várias qualidades de uma vez;
  - `compression_level 4` do libwebp: **~25% menor** com a mesma imagem.
- **Resultados registrados no changelog:** compressão **~3× mais rápida** (v1.2),
  **até 2× mais rápida** na animada e **até 4×** na com som (v3.1); `!sa` de 15 s passou de
  **8 fps borrado para 10–12 fps nítido**, sempre ≤ 1 MB (v3.4).

### 4.4 Figurinha com som sem suporte na biblioteca (v1.3)
- O recurso era beta e não documentado; o Baileys **descartava** os campos desconhecidos.
- **Solução:** engenharia reversa do formato (envelope `FutureProofMessage` campo 134 →
  `StickerMessage` → `AudioMessage` campo 26), **codificador/decodificador protobuf próprio**
  (varint com `BigInt`), preservação dos bytes crus da mensagem e **detecção automática** do
  envelope ao receber figurinhas reais (com dumps de estrutura em `diagnostico/`).
- Áudio Ogg/Opus mono 48 kHz, até 15 s, com correção de dessincronia (`aresample=async`).

### 4.5 Histórico compartilhado do grupo ilegível (v2.2)
- O pacote "compartilhar mensagens recentes" chega cifrado e a biblioteca não o abre.
- **Solução:** implementação do fluxo completo: derivação de chaves **HKDF-SHA256**,
  verificação **HMAC-SHA256**, decifragem **AES-256-CBC**, descompressão zlib e parsing protobuf.

### 4.6 Fila travando e abuso de uso (v1.5, v1.6, v3.1)
- **Solução:** filas separadas (figurinhas: 3 simultâneas/20 esperando; downloads: 2/8),
  **prioridade em 3 níveis** (dono → normal → acima da cota), *watchdog* que libera a vaga de
  job travado após 5 min, **rate limit** (10 comandos/60 s) e **cotas por janela de tempo**
  (15 figurinhas/10 min, 5 com som/60 min). Usuário informado da posição na fila.

### 4.7 Downloads lentos e incompatíveis (v2.6, v3.2)
- TikTok entregava HEVC (exigia conversão e gerava arquivo ~3× maior).
- **Solução:** seleção de formato do yt-dlp priorizando **H.264/AAC até 1080p dentro de ~60 MB**,
  download em fragmentos paralelos, conversão só quando necessário e
  **cadeia de fallback** para o X (outra API do yt-dlp → FxTwitter).

### 4.8 Ranking segurando os pedidos (v2.9) e notificações no celular
- A contagem do histórico competia com as figurinhas → desacoplada do caminho crítico.
- Pedir histórico gerava "sincronizando" no celular → passou a ocorrer **só** após parear pelo QR
  ou por comando explícito do dono; no resto do tempo conta mensagens ao vivo.
- Leitura paginada (50 mensagens por lote, com espera entre lotes) e **deduplicação por id**.

### 4.9 Experiência e privacidade
- **Comando editado:** usa a última edição (espera 3 s, janela de 15 min), sem repetir o que já deu certo.
- **Normalização de comandos:** maiúsculas, acentos e espaços (`!Sá`, `! s`) funcionam igual.
- **Erros amigáveis:** regex classifica falhas técnicas em mensagens claras; detalhes vão para `erros.log`.
- **Privacidade:** a tela nunca mostra números, nomes ou textos; arquivos sensíveis no `.gitignore`.
- **Reinício silencioso** para manutenção (sem avisar os grupos).

---

## 5. Entregas (linha do tempo resumida)

| Versão | Entrega |
|---|---|
| 1.0 | Primeira versão: `!s`, `!sa`, `!baixar` |
| 1.1–1.4 | Compressão automática, normalização de comandos, figurinha com som de 15 s, fps original |
| 1.5–1.7 | Fila resiliente, `erros.log`, cotas por pessoa, teto de 1 MB garantido |
| 1.8 | Comando editado; reinício silencioso; versão na tela |
| 1.9–2.5 | Rankings `!mensagens`/`!ranking` por grupo, histórico completo, pacote do admin, menções @ |
| 2.6 | Download na melhor qualidade compatível (até 1080p) |
| 2.7 | Animação sem travar (≥15 fps), compressão melhor |
| 2.8 | Conexão auto-atualizável (fim do erro 405) |
| 2.9–3.0 | Ranking fora do caminho crítico; correção das stanzas `<status>` |
| 3.1–3.2 | Figurinhas mais nítidas e 2–4× mais rápidas; downloads paralelos em H.264 |
| 3.3–3.4 | `!sa` com animação durante todo o áudio; libwebp nível 4 (~25% menor) |

Também entregues: instalador de 1 clique (`INICIAR.bat`), gerador de ícone multi-resolução
(`scripts/gerar-icone.mjs`), prévia da interface sem conectar (`scripts/previa-tela.mjs`),
guia do usuário (`LEIA-ME.txt`) e changelog acessível pelo próprio bot (`!novidades`).

---

## 6. Tópicos de experiência para currículo

**Vaga:** Estágio em Inteligência Artificial com Foco em Desenvolvimento de Software — Positivo Tecnologia

### Projeto: Acervo — Bot de automação para WhatsApp (Node.js) · nov–dez/2026

- Desenvolvi do zero um bot em **Node.js** (~2.500 linhas, 12 módulos) que automatiza criação de
  figurinhas, download de mídia e métricas de grupo no WhatsApp, em uso real por **4 grupos e
  27 pessoas**, com **~6.500 mensagens** processadas e **~485 pedidos** atendidos.
- Publiquei **25 versões em 10 dias** em ciclo iterativo guiado por feedback dos usuários,
  com versionamento semântico, changelog e documentação técnica e de usuário.
- Utilizei **desenvolvimento assistido por IA (agente Claude Code)** em todo o ciclo —
  engenharia reversa, depuração por logs, otimização e documentação —, validando cada
  mudança em ambiente simulado antes de publicar.
- Projetei um **algoritmo de compressão adaptativa** de vídeo para WebP animado que equilibra
  4 critérios (nitidez, fluidez, duração e tamanho), usando **amostragem de 2 s para estimar o
  tamanho final** e **encodes paralelos por núcleo**: processamento **até 4× mais rápido**,
  arquivos **~25% menores** e fluidez de **8 → 10–12 fps** dentro do limite de 1 MB.
- Fiz **engenharia reversa de um recurso beta não documentado** (figurinha com áudio),
  implementando **codificador/decodificador Protocol Buffers próprio** para campos que a
  biblioteca descartava, com detecção automática do formato a partir de mensagens reais.
- Implementei a abertura de pacotes de histórico cifrados com **HKDF-SHA256, AES-256-CBC,
  HMAC-SHA256, zlib e protobuf**, integrando dados que a biblioteca oficial não suportava.
- **Diagnostiquei e corrigi uma falha crítica de protocolo** (bot parou de receber comandos
  sem nenhum erro) analisando **logs estruturados (pino)**: identifiquei mensagens `<status>`
  sem confirmação bloqueando a fila e restaurei 100% do serviço.
- Aumentei a **resiliência da conexão** com atualização automática da versão de protocolo e
  **backoff exponencial**, eliminando o erro 405 que impedia o login.
- Construí um **sistema de filas com prioridade, rate limiting, cotas por janela de tempo e
  watchdog** de jobs travados, garantindo atendimento justo e estável em hardware doméstico.
- Otimizei o **pipeline de download** (yt-dlp + FFmpeg) priorizando H.264/AAC até 1080p e
  fallback em cadeia entre APIs, tornando o vídeo do TikTok **~3× mais leve** e eliminando
  conversões desnecessárias.
- Apliquei **privacidade por design**: interface sem dados pessoais, dados sensíveis fora do
  versionamento e redução de notificações intrusivas no dispositivo do usuário.

### Versão curta (3 linhas, para currículo de 1 página)

- Desenvolvi bot de automação em **Node.js** para WhatsApp em uso real por 27 pessoas
  (25 versões em 10 dias), com **desenvolvimento assistido por IA** (Claude Code).
- Criei pipeline de compressão de vídeo adaptativo e paralelo (**FFmpeg/sharp**):
  **até 4× mais rápido** e **~25% menor**, sempre dentro do limite de 1 MB.
- Fiz engenharia reversa de protocolo (**Protocol Buffers, AES/HMAC/HKDF**) e corrigi falha
  crítica de recebimento via **análise de logs estruturados**.

### Competências evidenciadas

`Node.js` · `JavaScript (ESM)` · `Protocol Buffers` · `Criptografia aplicada` ·
`FFmpeg` · `Processamento de imagem e vídeo` · `Concorrência e filas` · `WebSockets` ·
`Engenharia reversa` · `Depuração por logs` · `Otimização de desempenho` ·
`Desenvolvimento assistido por IA` · `Documentação técnica` · `Iteração com usuários`

---

## 7. Observações para a candidatura

- **Seja honesto sobre o papel da IA:** o projeto não treina modelos de IA; o diferencial
  para a vaga é o **uso de agentes de IA como ferramenta de engenharia** e a capacidade de
  validar, depurar e assumir o resultado. Na entrevista, prepare um exemplo concreto
  (ex.: o diagnóstico das stanzas `<status>`) mostrando como você conduziu a IA e verificou a solução.
- Para fortalecer o lado "IA", um próximo passo natural seria integrar um modelo ao bot
  (ex.: legenda/descrição automática de imagens, classificação de conteúdo ou comandos em
  linguagem natural via API de LLM).
- Os números citados vêm do próprio projeto (`ranking.json`, changelog). Antes de enviar,
  confirme se quer divulgar o volume de usuários e evite citar nomes de grupos ou pessoas.
- O uso do Baileys é uma integração **não oficial** com o WhatsApp; se perguntarem, mencione
  que o projeto é pessoal e que você documentou esse risco no guia do usuário.
