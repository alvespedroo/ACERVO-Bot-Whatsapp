#!/usr/bin/env bash
# Servidor: reinicia o bot sem a despedida nem o "voltei" nos grupos (depois de uma atualização).
set -euo pipefail
cd "$(dirname "$0")/.."
touch .reinicio-silencioso
pm2 restart acervo
