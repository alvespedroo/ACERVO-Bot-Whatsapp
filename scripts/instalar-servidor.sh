#!/usr/bin/env bash
# Prepara um servidor Ubuntu (Oracle Cloud Always Free, ARM ou AMD) pra rodar o acervo.
# Rodar de dentro da pasta do bot:  bash scripts/instalar-servidor.sh
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> fuso horário de Brasília (horas do ranking e dos logs)"
sudo timedatectl set-timezone America/Sao_Paulo

echo "==> pacotes do sistema (ffmpeg, python3)"
sudo apt-get update -y
sudo apt-get install -y ffmpeg python3 curl ca-certificates

echo "==> Node.js (versão LTS)"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

echo "==> yt-dlp (versão oficial, sempre a mais nova)"
case "$(uname -m)" in
  aarch64|arm64) YT=yt-dlp_linux_aarch64 ;;
  x86_64)        YT=yt-dlp_linux ;;
  *)             YT=yt-dlp ;;
esac
sudo curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YT" -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp
# sites mudam toda hora: atualiza o yt-dlp sozinho toda segunda às 5h
echo "0 5 * * 1 root /usr/local/bin/yt-dlp -U >/dev/null 2>&1" | sudo tee /etc/cron.d/yt-dlp-atualizar >/dev/null

echo "==> memória extra (swap) se a máquina tiver pouca RAM"
if [ "$(free -m | awk '/Mem:/{print $2}')" -lt 3000 ] && [ -z "$(swapon --show)" ]; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> dependências do bot"
npm install --omit=dev --no-fund --no-audit

echo "==> pm2 (mantém o bot ligado e liga sozinho quando o servidor reinicia)"
sudo npm install -g pm2
sudo env PATH="$PATH" "$(command -v pm2)" startup systemd -u "$USER" --hp "$HOME" >/dev/null

chmod +x scripts/*.sh
echo
echo "pronto ✓  node $(node -v) · $(ffmpeg -version | head -1 | cut -d' ' -f1-3) · yt-dlp $(yt-dlp --version)"
echo "próximo passo:  pm2 start ecosystem.config.cjs && pm2 save"
