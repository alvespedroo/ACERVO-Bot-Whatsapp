// pm2 (servidor Linux): mantém o bot ligado 24h e liga de novo se ele cair ou o servidor reiniciar.
//   iniciar:  pm2 start ecosystem.config.cjs && pm2 save
//   ver log:  pm2 logs acervo
//   parar:    pm2 stop acervo   (manda a despedida "vou dar uma pausa" nos grupos)
module.exports = {
  apps: [{
    name: 'acervo',
    script: 'src/index.js',
    cwd: __dirname,
    kill_timeout: 10000,   // dá tempo da despedida sair antes do pm2 forçar o fechamento
    restart_delay: 5000,   // se cair, espera 5 s antes de ligar de novo
    max_restarts: 20,
    time: false
  }]
};
