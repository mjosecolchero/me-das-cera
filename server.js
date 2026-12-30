// Servidor estático mínimo para «¿Me das cera?».
// En local escucha en 127.0.0.1:3000; en Railway usa el PORT que da la plataforma y escucha en 0.0.0.0.
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, 'public');
const PUERTO = Number(process.env.PORT) || 3000;
const HOST = process.env.PORT ? '0.0.0.0' : '127.0.0.1';
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const CABECERAS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-cache',
  // CSP (antitrampas R5): solo recursos propios; CSS en línea permitido porque index.html lo usa.
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
};

http.createServer((req, res) => {
  // antitrampas I1: una URL mal formada (p. ej. %E0%A4%A o %00) no debe tumbar el proceso.
  try {
    let ruta = decodeURIComponent((req.url || '/').split('?')[0]);
    if (ruta.includes('\0')) { res.writeHead(400); return res.end(); }
    if (ruta.endsWith('/')) ruta += 'index.html';
    const fichero = path.join(RAIZ, path.normalize(ruta));
    if (!fichero.startsWith(RAIZ)) { res.writeHead(403); return res.end(); }
    fs.readFile(fichero, (err, datos) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('No encontrado'); }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(fichero)] || 'application/octet-stream', ...CABECERAS });
      res.end(datos);
    });
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
}).listen(PUERTO, HOST, () => console.log(`¿Me das cera? en http://${HOST}:${PUERTO}/`));
