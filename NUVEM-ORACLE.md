# Bot na nuvem (Oracle Cloud grátis) — passo a passo

> ⚠ **Dezembro de 2026:** a Oracle não aceita mais pessoa física (CPF) no Brasil no plano grátis.
> Os passos 3 em diante servem de base para outra VPS com Ubuntu (o usuário e a chave podem mudar).

Depois disso o acervo fica ligado 24h num computador da Oracle, sem precisar do seu PC.
Os comandos que começam com **No seu PC** vão no PowerShell. Os que começam com **No servidor**
vão na janela do servidor (passo 4 em diante).

---

## Antes de tudo: o cartão e o dinheiro

- O plano **Always Free** não cobra nada **enquanto você não fizer upgrade**. Nunca clique em
  "Upgrade to Pay As You Go" nem crie nada que não tenha a etiqueta **Always Free-eligible**.
- No cadastro, a Oracle faz uma **cobrança de teste de cerca de US$ 1** (uns R$ 6 com IOF) e
  devolve logo depois. Precisa ter **esse valor disponível** no cartão na hora.
- Use um **cartão de crédito virtual** com **compras internacionais ligadas** (Nubank, Inter, C6…).
  Cartão pré-pago costuma ser recusado.

## 1. Criar a conta

1. Abra https://www.oracle.com/br/cloud/free/ e clique em **Comece gratuitamente**.
2. Preencha os dados. Em **Home Region** escolha **Brazil East (Sao Paulo)**.
   ⚠ Essa escolha é para sempre e a máquina grátis só pode ser criada nessa região.
3. Valide o cartão e espere o e-mail dizendo que a conta está pronta (pode levar alguns minutos).

## 2. Criar a máquina

1. No painel: menu ☰ › **Compute** › **Instances** › **Create instance**.
2. **Name**: `acervo`.
3. **Image**: clique em *Change image* › **Canonical Ubuntu** › **24.04**.
4. **Shape**: clique em *Change shape* › **Ampere** › **VM.Standard.A1.Flex**, com
   **1 OCPU** e **6 GB** de memória. Sobra para o bot e fica dentro do grátis.
   - Se aparecer **"Out of capacity"**: troque o *Availability domain* e tente de novo, ou tente
     mais tarde. Outra opção: shape **AMD › VM.Standard.E2.1.Micro** (também grátis, mais fraca,
     mas aguenta. O script de instalação cria memória extra para ela).
5. **Add SSH keys**: marque **Generate a key pair for me** e clique em **Save private key**.
   Salve o arquivo em `%USERPROFILE%\.ssh\oracle.key` (crie a pasta `.ssh` se não existir).
6. Clique em **Create**. Quando ficar verde (**Running**), copie o **Public IP address**.
   Nos comandos abaixo, troque `IP` por esse número.

## 3. Preparar a chave no seu PC

**No seu PC** (o Windows exige que só você possa ler a chave):

```powershell
icacls "$env:USERPROFILE\.ssh\oracle.key" /inheritance:r /grant:r "$($env:USERNAME):R"
```

## 4. Levar o bot para lá

1. **Feche o bot no seu PC** (Ctrl+C na janela do acervo).
   ⚠ **Nunca deixe os dois ligados ao mesmo tempo**: é a mesma sessão do WhatsApp, e dois
   ligados derrubam um ao outro.
2. **No seu PC**, empacote o bot (sem as pastas pesadas e temporárias):

```powershell
tar -czf "$env:USERPROFILE\acervo.tgz" -C "$env:USERPROFILE" --exclude=StickerBot/node_modules --exclude=StickerBot/temporarios --exclude=StickerBot/diagnostico --exclude=StickerBot/Acervo.lnk --exclude=StickerBot/erros.log StickerBot
```

3. **No seu PC**, mande para o servidor (na primeira vez ele pergunta *"Are you sure…"*: digite `yes`):

```powershell
scp -i "$env:USERPROFILE\.ssh\oracle.key" "$env:USERPROFILE\acervo.tgz" ubuntu@IP:~
```

4. **No seu PC**, entre no servidor:

```powershell
ssh -i "$env:USERPROFILE\.ssh\oracle.key" ubuntu@IP
```

A partir daqui a janela é do servidor (aparece `ubuntu@acervo:~$`).

## 5. Instalar e ligar

**No servidor** (a instalação leva uns 5 minutos):

```bash
tar -xzf acervo.tgz && cd StickerBot && bash scripts/instalar-servidor.sh
```

No final aparece `pronto ✓`. Então ligue o bot:

```bash
pm2 start ecosystem.config.cjs && pm2 save
pm2 logs acervo
```

Como a pasta `sessao` foi junto, **não precisa ler QR**: em alguns segundos aparece `conectado`.
Se aparecer um QR no log, leia com o celular (WhatsApp › Dispositivos conectados).
Para sair do log aperte **Ctrl+C**. O bot continua ligado. Para sair do servidor, digite `exit`.

Pronto: pode desligar o PC. 🎉

---

## Comandos do dia a dia (no servidor)

| Para… | Comando |
|---|---|
| ver se está ligado | `pm2 status` |
| ver o log ao vivo | `pm2 logs acervo` |
| desligar (com a despedida nos grupos) | `pm2 stop acervo` |
| ligar de novo (com o "voltei") | `pm2 start acervo` |
| reiniciar sem avisar ninguém | `bash ~/StickerBot/scripts/reiniciar-silencioso.sh` |

O bot liga sozinho se cair ou se o servidor reiniciar.

## Quando o bot for atualizado

O Claude muda o código no seu PC. Depois, **no seu PC**:

```powershell
scp -i "$env:USERPROFILE\.ssh\oracle.key" -r "$env:USERPROFILE\StickerBot\src" "$env:USERPROFILE\StickerBot\package.json" ubuntu@IP:~/StickerBot/
```

e **no servidor**:

```bash
cd ~/StickerBot && npm install --omit=dev && bash scripts/reiniciar-silencioso.sh
```

⚠ Agora o ranking, as figurinhas salvas e a sessão de verdade ficam **no servidor**. Os do PC
ficaram parados no dia da mudança. Não ligue o bot no PC de novo sem trazer esses arquivos de volta.

## Cópia de segurança (vale fazer de vez em quando)

**No seu PC**, traz ranking, comandos e figurinhas salvas do servidor:

```powershell
scp -i "$env:USERPROFILE\.ssh\oracle.key" -r ubuntu@IP:~/StickerBot/ranking.json ubuntu@IP:~/StickerBot/comandos.json ubuntu@IP:~/StickerBot/midia "$env:USERPROFILE\StickerBot\"
```

## Se der problema

- **Cartão recusado**: confira se as compras internacionais estão ligadas e se tem uns R$ 10
  disponíveis no cartão. Tente outro banco digital.
- **"Out of capacity"** ao criar a máquina: veja o passo 2.4.
- **A Oracle desligou a máquina**: a Oracle pode recolher máquinas grátis que ficam muito
  paradas (pouco uso de processador, rede e memória por 7 dias). Se acontecer, ligue de novo
  no painel (Instances › acervo › **Start**). Se ela tiver sido apagada, crie outra e refaça o
  passo 4 usando a cópia de segurança.
- **`!baixar` falhando mais que no PC**: sites como Instagram e TikTok bloqueiam mais
  os downloads que saem de servidores. O yt-dlp se atualiza sozinho toda semana, o que ajuda.
  Um `cookies.txt` na pasta do bot (como no PC) também ajuda.
