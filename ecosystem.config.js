// PRC Download Youtube - interfaz web (puerto 3333).
//
// Este fichero no existia: la app se arranco a mano con `pm2 start server.js`,
// asi que su unica definicion vivia dentro del dump de pm2. Con esto el arranque
// es reproducible y deja de depender de que nadie borre el dump.
//
// Arrancar desde PowerShell (si da 'connect EPERM //./pipe/rpc.sock', el daemon
// corre elevado y hace falta una consola elevada):
//   pm2 delete prc-download-youtube
//   pm2 start "D:\PRC Download Youtube\ecosystem.config.js"
//   pm2 save
//
// El `pm2 save` es imprescindible: sin el, el proximo inicio de sesion resucita
// la definicion vieja.

const path = require('path');

module.exports = {
  apps: [
    {
      // Regla 7 de la convencion: el nombre pm2 es el de la carpeta en
      // kebab-case. Antes era "youtube-pro-suite", que no se podia mapear a
      // ninguna carpeta del disco.
      name: 'prc-download-youtube',
      script: 'server.js',
      // El servidor vive en Interface\, no en la raiz del proyecto. Se deriva
      // de __dirname y no se escribe la ruta fija, asi un renombrado futuro de
      // la carpeta no obliga a editar este fichero.
      cwd: path.join(__dirname, 'Interface'),
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
