// La bola de cera — capa visual (v3, M4 gran salto gráfico + M5 juice e interfaz).
// Reglas de frontera (acordadas con director-arte):
//  - Arte.dibujar(ctx, estado) SOLO LEE `estado`; no lo modifica.
//  - Arte.efecto(nombre, datos) recibe avisos de la lógica: 'nueva', 'coge', 'suelo', 'tramo', 'fin'.
//  - Arte.paso(dt, estado) avanza solo lo visual (llama, giro, dedos, partículas, inclinación), a paso fijo.
//  - El azar visual sale de un generador PROPIO (no la semilla de la partida): lo visual no altera el juego.
// La lógica no lee nada de aquí salvo Arte.dibujarBola (tarjeta de fin).
// Rendimiento: fondo cacheado en un canvas aparte (un drawImage por fotograma), sin shadowBlur ni filter,
// partículas con tope (<= 60), gradientes solo para la luz y la bola.
// Sin escudos, titulares, pasos reconocibles ni monumentos: calle genérica y silueta anónima del paso.
(() => {
  'use strict';
  const PI2 = Math.PI * 2;

  // ---------- Azar visual propio (mulberry32, semilla fija) ----------
  function generador(semilla) {
    let s = semilla >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const azar = generador(0x2f6e2b1);
  const rnd = (a, b) => a + azar() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- Color ----------
  function rgbDe(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function tono(hex, k) { // k>0 aclara, k<0 oscurece
    const [r0, g0, b0] = rgbDe(hex);
    const f = (c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
    return `rgb(${f(r0)},${f(g0)},${f(b0)})`;
  }
  function conAlfa(hex, a) { const [r0, g0, b0] = rgbDe(hex); return `rgba(${r0},${g0},${b0},${a})`; }
  function oscuro(hex) { const [r0, g0, b0] = rgbDe(hex); return (r0 * 299 + g0 * 587 + b0 * 114) / 1000 < 90; }

  const ORO = '#f2d48a', AMBAR = '#ffb85a';

  // ---------- Estado puramente visual ----------
  const GIRO_MANO = 1.8;      // rad/s que la mano hace girar la bola (visual)
  const MAX_PART = 60;
  let llama = 0, giro = 0, dedos = 0, xPrev = null;
  let chispas = [], textos = [], manchas = [], anillos = [], pendSuelo = [];
  // racha de viento (visual): vVis = fuerza normalizada y suavizada (-1..1, signo = hacia dónde sopla); rayas de viento
  const VIENTO_PICO = 320; // px/s², pico de la lógica (CONFIG.eventos.tipos.viento.fuerza)
  let vVis = 0, rayas = [];
  let lado = -1, ladoObj = -1, incl = 0, tTramo = 0, fracVis = 0, onda = 9;
  let tSquash = 9, squashAmp = 0.12, shakeMano = 0, shake = 0, vineta = 0, rachaPulso = 9;
  let rNow = 16, rBase = null, luzDir = 0;
  let capas = [], infoPrev = null, pasoT = -1, pasoFin = false, terminado = false, apagado = 0;

  function addChispa(p) { if (chispas.length >= MAX_PART) chispas.shift(); chispas.push(p); }
  function addAnillo(a) { if (anillos.length >= 8) anillos.shift(); anillos.push(a); }

  // ---------- Textura de la bola (papel albal que se va cubriendo de cera) ----------
  const TEX = 256;
  const tex = document.createElement('canvas');
  tex.width = tex.height = TEX;
  let tx = tex.getContext('2d');
  // Textura de albal antigua, solo para el trofeo final y la bola de la semana (sin cambios, decisión de Manuel)
  const texAlbal = document.createElement('canvas');
  texAlbal.width = texAlbal.height = TEX;
  function prepararTexAlbal() { const tj = tx; tx = texAlbal.getContext('2d'); texturaAlbalAntigua(); tx = tj; }

  // (2026-12-30, D3 aprobado por Manuel) Cera granulada: miles de motitas redondas y mate (fotos 09 y 10).
  function eligeColor(cols, R) {
    let tot = 0; for (const m of cols) tot += m[1];
    let v = R() * tot; for (const m of cols) { v -= m[1]; if (v <= 0) return m[0]; } return cols[0][0];
  }
  function motas(ctx2, cx, cy, rad, cols, n, tam, R) {
    for (let i = 0; i < n; i++) {
      const rho = Math.sqrt(R()) * rad, a = R() * PI2, s = tam * (0.5 + R());
      ctx2.fillStyle = eligeColor(cols, R);
      ctx2.beginPath(); ctx2.arc(cx + Math.cos(a) * rho, cy + Math.sin(a) * rho, s, 0, PI2); ctx2.fill();
    }
  }
  // tonos de una cera: el color de la gota con granos más claros y más oscuros
  function variantesCera(hex) {
    return oscuro(hex)
      ? [[hex, 50], [tono(hex, 0.18), 24], [tono(hex, 0.34), 10], ['#8a8580', 8], [tono(hex, -0.3), 8]]
      : [[hex, 40], [tono(hex, 0.25), 25], [tono(hex, -0.1), 20], [tono(hex, -0.26), 8], ['#bdb7ae', 7]];
  }
  const CERA_INICIO = [['#f3f0ea', 40], ['#bdb7ae', 25], ['#7a7570', 12], ['#dadde2', 11], ['#e6dcc6', 12]];
  // Volumen mate (cera): luz cálida del cirio, sin brillo especular.
  function sombraMate(c, r, lx) {
    let g = c.createRadialGradient(lx * r * 0.4, -r * 0.45, 0, lx * r * 0.15, -r * 0.15, r * 1.45);
    g.addColorStop(0, 'rgba(255,232,200,.22)'); g.addColorStop(0.35, 'rgba(255,232,200,0)');
    g.addColorStop(0.72, 'rgba(45,25,15,.32)'); g.addColorStop(1, 'rgba(20,10,6,.68)');
    c.fillStyle = g; c.fillRect(-r, -r, r * 2, r * 2);
    g = c.createRadialGradient(0, r * 1.05, 0, 0, r * 1.05, r * 0.8);
    g.addColorStop(0, 'rgba(235,160,120,.16)'); g.addColorStop(1, 'rgba(235,160,120,0)');
    c.fillStyle = g; c.fillRect(-r, -r, r * 2, r * 2);
    c.strokeStyle = 'rgba(40,20,12,.5)'; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, r - 0.5, 0, PI2); c.stroke();
  }
  function texturaAlbal() { // núcleo de albal ya con la primera cera gris y blanca (foto 10)
    tx.globalCompositeOperation = 'source-over'; tx.globalAlpha = 1;
    tx.fillStyle = '#cdc8c0'; tx.fillRect(0, 0, TEX, TEX);
    tx.globalAlpha = 0.85;
    for (let i = 0; i < 5200; i++) {
      tx.fillStyle = eligeColor(CERA_INICIO, azar);
      tx.beginPath(); tx.arc(rnd(0, TEX), rnd(0, TEX), rnd(0.9, 2.6), 0, PI2); tx.fill();
    }
    tx.globalAlpha = 1;
    for (let i = 0; i < 12; i++) { // destellos del albal donde la cera es fina
      const x = rnd(10, TEX - 10), y = rnd(10, TEX - 10);
      tx.fillStyle = '#e6e9ee'; tx.strokeStyle = 'rgba(60,62,70,.6)'; tx.lineWidth = 0.6;
      tx.beginPath(); tx.moveTo(x - 3, y - 1); tx.lineTo(x, y - 3); tx.lineTo(x + 3, y); tx.lineTo(x, y + 2.5); tx.closePath(); tx.fill(); tx.stroke();
    }
  }
  function texturaAlbalAntigua() {
    tx.globalCompositeOperation = 'source-over';
    tx.fillStyle = '#b8bcc2';
    tx.fillRect(0, 0, TEX, TEX);
    for (let i = 0; i < 140; i++) { // facetas de papel arrugado
      const x = rnd(-20, TEX + 20), y = rnd(-20, TEX + 20), s = rnd(14, 46);
      const l = Math.round(rnd(140, 245));
      tx.fillStyle = `rgba(${l},${l + 2},${l + 6},${rnd(0.45, 0.85)})`;
      tx.beginPath();
      tx.moveTo(x, y);
      for (let k = 0; k < 3; k++) tx.lineTo(x + rnd(-s, s), y + rnd(-s, s));
      tx.closePath(); tx.fill();
    }
    for (let i = 0; i < 55; i++) { // pliegues
      tx.strokeStyle = azar() < 0.5 ? 'rgba(255,255,255,.55)' : 'rgba(60,64,72,.35)';
      tx.lineWidth = rnd(0.6, 1.6);
      tx.beginPath();
      let x = rnd(0, TEX), y = rnd(0, TEX);
      tx.moveTo(x, y);
      for (let k = 0; k < 3; k++) { x += rnd(-30, 30); y += rnd(-30, 30); tx.lineTo(x, y); }
      tx.stroke();
    }
  }

  // Pinta un pegote de cera en la textura. (px,py) en píxeles de textura,
  // (dx,dy) dirección del "abajo" del mundo vista desde la bola (por donde chorrea).
  // (2026-12-30) la gota cogida se queda como un racimo de granos de su color (sin manchas lisas ni brillo)
  function pintarCera(px, py, rad, color, dx, dy) {
    const pal = variantesCera(color), k = (n) => Math.min(1400, Math.round(n));
    tx.globalAlpha = 0.9;
    motas(tx, px, py, rad * 1.5, pal, k(rad * rad * 1.2), 1.4, azar);
    motas(tx, px, py, rad * 0.8, pal, k(rad * rad * 1.0), 1.6, azar);
    motas(tx, px + dx * rad * 1.1, py + dy * rad * 1.1, rad * 0.5, pal, k(rad * rad * 0.4), 1.3, azar); // un poco corrida hacia abajo
    tx.globalAlpha = 1;
  }

  // ---------- La bola ----------
  // Con g0 (giro): la bola de la mano. Sin g0: la bola trofeo de la tarjeta de fin (cortada, con sus capas).
  function dibujarBola(c, x, y, r, g0) {
    if (g0 === undefined) { trofeo(c, x, y); return; }
    c.save();
    c.translate(x, y);
    c.beginPath(); c.arc(0, 0, r, 0, PI2); c.clip();
    c.save(); c.rotate(g0); c.drawImage(tex, -r, -r, r * 2, r * 2); c.restore();
    sombraMate(c, r, luzDir);
    c.restore();
  }

  // Volumen común: luz ámbar del cirio, especular duro, sombra de borde y filo.
  function sombreadoEsfera(c, r, lx) {
    let g = c.createRadialGradient(lx * r * 0.45, -r * 0.5, r * 0.04, lx * r * 0.3, -r * 0.35, r * 1.0);
    g.addColorStop(0, 'rgba(255,226,170,.55)'); g.addColorStop(0.45, 'rgba(255,200,130,.14)'); g.addColorStop(1, 'rgba(255,200,130,0)');
    c.fillStyle = g; c.fillRect(-r, -r, r * 2, r * 2);
    g = c.createRadialGradient(-lx * r * 0.1, r * 0.1, r * 0.5, 0, 0, r);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(14,0,26,.6)');
    c.fillStyle = g; c.fillRect(-r, -r, r * 2, r * 2);
    c.fillStyle = 'rgba(255,255,255,.75)'; // especular duro
    c.beginPath(); c.ellipse(lx * r * 0.34, -r * 0.46, r * 0.17, r * 0.1, -0.5, 0, PI2); c.fill();
    c.fillStyle = 'rgba(255,255,255,.18)'; // banda especular
    c.beginPath(); c.ellipse(lx * r * 0.1, -r * 0.1, r * 0.7, r * 0.06, -0.25, 0, PI2); c.fill();
    c.strokeStyle = 'rgba(255,190,100,.55)'; c.lineWidth = Math.max(1.2, r * 0.05); // filo de luz del lado del cirio
    const a0 = lx >= 0 ? -1.9 : -Math.PI + 0.1, a1 = a0 + 1.5;
    c.beginPath(); c.arc(0, 0, r - c.lineWidth * 0.5, a0, a1); c.stroke();
  }

  // Trofeo final: SIN CAMBIOS por decisión de Manuel (2026-12-30). Usa la textura de albal antigua (texAlbal).
  function trofeo(c, cx, cy) {
    const R = 98, n = capas.length;
    c.save();
    c.fillStyle = 'rgba(0,0,0,.38)'; // sombra sobre el cojín
    c.beginPath(); c.ellipse(cx, cy + R * 0.97, R * 0.78, R * 0.11, 0, 0, PI2); c.fill();
    c.translate(cx, cy);
    c.beginPath(); c.arc(0, 0, R, 0, PI2); c.clip();
    if (!n) {
      c.drawImage(texAlbal, -R, -R, R * 2, R * 2);
    } else {
      // radios de dibujo: el núcleo de albal se ve (22 %) y las capas de color pesan más que su grosor real
      const rb = 0.22, pesos = [];
      let tot = 0, ant = rBase || 16;
      for (const L of capas) { const w = Math.max(0.5, L.r - ant) * (1 + 3 * L.f); pesos.push(w); tot += w; ant = L.r; }
      const rad = []; let acum = rb;
      for (const w of pesos) { acum += (1 - rb) * w / tot; rad.push(acum); }
      c.fillStyle = '#b8bcc2'; c.fillRect(-R, -R, R * 2, R * 2);
      for (let i = n - 1; i >= 0; i--) { // de fuera hacia dentro
        const L = capas[i];
        const r1 = R * rad[i];
        const r0 = i === 0 ? R * rb : R * rad[i - 1];
        const par = i % 2 ? -0.1 : 0.06;
        c.fillStyle = L.f >= 0.999 ? L.color : tono(L.blanca, par);
        c.beginPath(); c.arc(0, 0, r1, 0, PI2); c.fill();
        if (L.f > 0.001 && L.f < 0.999) { // la parte de color de la capa va por fuera
          c.fillStyle = L.color;
          c.beginPath(); c.arc(0, 0, r1, 0, PI2); c.fill();
          c.fillStyle = tono(L.blanca, par);
          c.beginPath(); c.arc(0, 0, r0 + (r1 - r0) * (1 - L.f), 0, PI2); c.fill();
          c.strokeStyle = 'rgba(243,230,200,.7)'; c.lineWidth = 1.2;
          c.beginPath(); c.arc(0, 0, r0 + (r1 - r0) * (1 - L.f), 0, PI2); c.stroke();
        }
        c.strokeStyle = oscuro(L.color) && L.f >= 0.999 ? 'rgba(243,230,200,.85)' : (L.f > 0 ? ORO : 'rgba(90,60,30,.6)');
        c.lineWidth = L.f > 0 ? 2.2 : 1.6;
        c.beginPath(); c.arc(0, 0, r1 - 0.8, 0, PI2); c.stroke();
      }
      c.save(); // núcleo de albal
      c.beginPath(); c.arc(0, 0, R * rb, 0, PI2); c.clip();
      c.drawImage(texAlbal, -R * rb, -R * rb, R * rb * 2, R * rb * 2);
      c.restore();
      c.strokeStyle = 'rgba(60,64,72,.8)'; c.lineWidth = 1.6;
      c.beginPath(); c.arc(0, 0, R * rb, 0, PI2); c.stroke();
    }
    sombreadoEsfera(c, R, -0.4);
    c.restore();
    c.save(); // marco de oro del trofeo
    c.translate(cx, cy);
    c.strokeStyle = '#d4a64a'; c.lineWidth = 3;
    c.beginPath(); c.arc(0, 0, R + 1, 0, PI2); c.stroke();
    c.strokeStyle = 'rgba(255,240,200,.7)'; c.lineWidth = 1;
    c.beginPath(); c.arc(0, 0, R - 2, 0, PI2); c.stroke();
    c.restore();
  }


  function pushCapa(info) {
    const ult = capas.length ? capas[capas.length - 1].r : (rBase || 0);
    if (rNow > ult + 0.05) capas.push({ r: rNow, f: info.fraccionColor || 0, color: info.color || '#17141c', blanca: info.ceraBlanca || '#f3e6c8' });
  }

  // ---------- Efectos: la lógica avisa, el arte decide cómo se ve ----------
  function efecto(nombre, d) {
    d = d || {};
    if (nombre === 'nueva') {
      chispas = []; textos = []; manchas = []; anillos = []; pendSuelo = [];
      giro = 0; dedos = 0; xPrev = null; incl = 0; fracVis = 0; onda = 9; tSquash = 9; shake = 0; shakeMano = 0; vineta = 0;
      vVis = 0; rayas = [];
      capas = []; infoPrev = null; rBase = null; pasoT = -1; pasoFin = false; terminado = false; apagado = 0; tTramo = 0;
      texturaAlbal();
    } else if (nombre === 'tramo') {
      if (infoPrev && infoPrev.tipo !== 'cruz') pushCapa(infoPrev);
      infoPrev = d; tTramo = 0; onda = 0;
      pasoT = (d.indice === d.total - 1) ? 0 : -1;
      addAnillo({ x: null, y: null, t: 0, dur: 0.6, r0: 6, grow: 40, color: d.tipo === 'blanco' ? ORO : '#f3e6c8', fill: false, ancla: 'bola', ancho: 3 });
    } else if (nombre === 'suelo') {
      // d: { x, r, color, esColor }
      const sat = [];
      for (let i = 0; i < 5; i++) sat.push({ dx: rnd(-2.6, 2.6), dy: rnd(-0.1, 0.5), s: rnd(0.14, 0.34) });
      manchas.push({ x: d.x, r: d.r * rnd(1.8, 2.4), color: d.color, t: 0, sem: azar(), sat });
      if (manchas.length > 12) manchas.shift();
      pendSuelo.push({ x: d.x, color: d.color });
      shake = 1; vineta = 1;
    } else if (nombre === 'coge') {
      // d: { dx, dy, dist, r, rNueva, manoX, bolaY, gotaR, color, chorreon, esColor, gana, mult, racha }
      const r = d.r, n = Math.max(d.dist, 0.001);
      const cx = (d.dx / n) * Math.min(d.dist, r * 0.92), cy = (d.dy / n) * Math.min(d.dist, r * 0.92);
      const c = Math.cos(-giro), s = Math.sin(-giro);
      const lx = cx * c - cy * s, ly = cx * s + cy * c;
      const k = (TEX / 2) / r;
      const ddx = Math.sin(giro), ddy = Math.cos(giro); // "abajo" del mundo en la textura
      pintarCera(TEX / 2 + lx * k, TEX / 2 + ly * k, d.gotaR * k * 1.7, d.color, ddx, ddy);
      const px = d.manoX + cx, py = d.bolaY + cy, osc = oscuro(d.color), grande = d.chorreon || d.esColor;
      tSquash = 0; squashAmp = d.chorreon ? 0.2 : (d.esColor ? 0.16 : 0.12);
      if (d.chorreon) shakeMano = 1;
      const nGotas = d.chorreon ? 9 : 6;
      for (let i = 0; i < nGotas; i++) { // salpicaduras con forma de gotita
        const a = -Math.PI / 2 + rnd(-1.2, 1.2), v = rnd(60, d.chorreon ? 170 : 130);
        addChispa({ tipo: 'g', x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vida: 0, v0: rnd(0.3, 0.55), r: rnd(1.8, d.chorreon ? 3.6 : 3), color: d.color, osc });
      }
      if (d.esColor) for (let i = 0; i < 8; i++) {
        const a = rnd(0, PI2), v = rnd(40, 120);
        addChispa({ tipo: 'o', x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30, vida: 0, v0: rnd(0.35, 0.7), r: rnd(1.2, 2.2), color: ORO });
      }
      addAnillo({ x: px, y: py, t: 0, dur: 0.22, r0: 5, grow: grande ? 30 : 22, color: d.esColor ? ORO : (osc ? '#f3e6c8' : d.color), fill: false, ancho: 3 });
      if (d.esColor) addAnillo({ x: px, y: py, t: 0, dur: 0.3, r0: 4, grow: 44, color: osc ? '#f3e6c8' : d.color, fill: true, ancho: 0 });
      if (d.racha > 0 && d.racha % 5 === 0) {
        rachaPulso = 0;
        addAnillo({ x: d.manoX, y: d.bolaY, t: 0, dur: 0.6, r0: d.rNueva + 4, grow: 20, color: '#d4a64a', fill: false, ancho: 4 });
        if (d.racha % 10 === 0) for (let i = 0; i < 14; i++)
          addChispa({ tipo: 'o', x: d.manoX + rnd(-d.rNueva, d.rNueva), y: d.bolaY + rnd(-6, d.rNueva), vx: rnd(-40, 40), vy: rnd(-150, -60), vida: 0, v0: rnd(0.5, 0.9), r: rnd(1.4, 2.6), color: ORO });
      }
      textos.push({ x: d.manoX, y: d.bolaY - d.rNueva - 16, txt: `+${d.gana}` + (d.mult > 1 ? ` ×${d.mult}` : ''), t: 0, big: grande, color: d.esColor ? '#fff2c4' : ORO });
      if (textos.length > 6) textos.shift();
    } else if (nombre === 'fin') {
      if (infoPrev && infoPrev.tipo !== 'cruz') pushCapa(infoPrev);
      terminado = true; apagado = 0; pasoFin = d.motivo === 'paso';
      chispas = []; textos = []; anillos = []; pendSuelo = [];
    }
  }

  // ---------- Animación visual a paso fijo ----------
  function paso(dt, e) {
    llama += dt;
    const jugando = e.estado === 'jugando';
    rNow = e.mano.r;
    if (rBase === null && jugando) rBase = rNow;
    if (e.estado === 'inicio') {
      giro += GIRO_MANO * dt; dedos += dt * GIRO_MANO * 2.2;
    } else if (jugando) {
      const ant = xPrev === null ? e.mano.x : xPrev;
      dedos += dt * GIRO_MANO * 2.2;
      giro += GIRO_MANO * dt + (e.mano.x - ant) / e.mano.r * 0.5;
    }
    xPrev = e.mano.x;
    // nazareno: lado del cuerpo y cirio que se inclina hacia el niño al formarse la gota (solo dibujo)
    // (2026-12-30) el cuerpo se pone del lado de la pantalla donde cabe (con histéresis); el cirio se inclina hacia la calle
    const Wv = e.W || 375;
    // (integración v2) histéresis más corta: con ±30 el cuerpo se salía de la pantalla con el cirio cerca del centro
    if (e.cirio.x < Wv / 2 - 10) ladoObj = 1; else if (e.cirio.x > Wv / 2 + 10) ladoObj = -1;
    lado += (ladoObj - lado) * Math.min(1, dt * 5);
    let obj = 0;
    if (jugando && e.formando && e.formando.dur > 0) {
      const k = Math.min(1, e.formando.t / e.formando.dur);
      obj = (e.cirio.giro >= 0 ? 1 : -1) * 0.055 * k * k;
    }
    incl += (obj - incl) * Math.min(1, dt * (obj === 0 ? 9 : 14));
    const fo = jugando && e.tramo.tipo !== 'cruz' ? (e.tramo.fraccionColor || 0) : 0;
    fracVis += (fo - fracVis) * Math.min(1, dt * 7);
    tTramo += dt; onda += dt; tSquash += dt; rachaPulso += dt;
    shakeMano = Math.max(0, shakeMano - dt * 6);
    shake = Math.max(0, shake - dt * 4);
    vineta = Math.max(0, vineta - dt * 6);
    if (terminado) apagado += dt;
    if (pasoT >= 0) pasoT += dt;
    luzDir = clamp((e.cirio.x - e.mano.x) / 150, -1, 1);
    // viento: sigue a la fuerza de la lógica con un poco de inercia; rayas finas que cruzan en su dirección (tope 12)
    const vObj = jugando ? clamp((e.viento || 0) / VIENTO_PICO, -1, 1) : 0;
    vVis += (vObj - vVis) * Math.min(1, dt * 6);
    const av = Math.abs(vVis), Wr = e.W || 375;
    if (av > 0.06 && rayas.length < 12 && azar() < av * dt * 22) {
      rayas.push({ x: vVis > 0 ? -60 - rnd(0, 40) : Wr + 60 + rnd(0, 40), y: rnd(95, e.bolaY - 70), L: rnd(40, 90), ond: rnd(0, PI2), v: rnd(0.8, 1.3) });
    }
    for (let i = rayas.length - 1; i >= 0; i--) {
      const q = rayas[i];
      q.x += vVis * 620 * q.v * dt; q.ond += dt * 5;
      if (q.x < -200 || q.x > Wr + 200 || av < 0.02) rayas.splice(i, 1);
    }
    if (!jugando) return;

    for (const q of pendSuelo) { // salpicadura al llegar al suelo
      const osc = oscuro(q.color);
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + rnd(-1.3, 1.3), v = rnd(40, 110);
        addChispa({ tipo: 'g', x: q.x, y: e.sueloY, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vida: 0, v0: rnd(0.3, 0.5), r: rnd(1.6, 3), color: q.color, osc });
      }
    }
    pendSuelo = [];
    for (let i = chispas.length - 1; i >= 0; i--) {
      const p = chispas[i];
      p.vy += e.gravedad * (p.tipo === 'o' ? 0.3 : 0.8) * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vida += dt;
      if (p.vida >= p.v0) chispas.splice(i, 1);
    }
    for (let i = textos.length - 1; i >= 0; i--) { textos[i].t += dt; if (textos[i].t > 0.9) textos.splice(i, 1); }
    for (let i = anillos.length - 1; i >= 0; i--) { anillos[i].t += dt; if (anillos[i].t > anillos[i].dur) anillos.splice(i, 1); }
    for (const m of manchas) m.t += dt;
    manchas = manchas.filter((m) => m.t < 9);
  }

  // =====================================================================
  //  FONDO CACHEADO: calle sevillana de noche (genérica, sin monumentos)
  // =====================================================================
  const BK = 1.5, PX = 240, PY = 160;
  const CALLE = 490;        // bordillo de la acera de enfrente
  let bg = null, bgClave = '', llamasLejanas = [];

  function rr(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function persona(b, x, base, h, col) {
    const w = h * 0.36;
    b.fillStyle = col;
    b.beginPath(); b.moveTo(x - w, base); b.quadraticCurveTo(x - w * 1.05, base - h * 0.62, x - w * 0.45, base - h * 0.72);
    b.lineTo(x + w * 0.45, base - h * 0.72); b.quadraticCurveTo(x + w * 1.05, base - h * 0.62, x + w, base); b.closePath(); b.fill();
    b.beginPath(); b.arc(x, base - h * 0.85, h * 0.14, 0, PI2); b.fill();
  }
  function silla(b, x, base, col) {
    b.strokeStyle = col; b.lineWidth = 1.5; b.lineCap = 'round';
    b.beginPath(); b.moveTo(x - 7, base - 20); b.lineTo(x - 7, base - 7); b.lineTo(x + 7, base - 7); b.lineTo(x + 8, base); b.moveTo(x - 7, base - 7); b.lineTo(x - 8, base);
    b.moveTo(x - 7, base - 16); b.lineTo(x - 2, base - 16); b.stroke();
  }
  function naranjo(b, r, x, base, alto, rad) {
    b.strokeStyle = '#1a0f14'; b.lineWidth = 6; b.lineCap = 'round';
    b.beginPath(); b.moveTo(x, base); b.lineTo(x, base - alto * 0.6); b.stroke();
    const cols = ['#16301f', '#1c3b27', '#12281a', '#21452d'];
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * PI2 + r() * 0.5, d = rad * (0.25 + 0.5 * r());
      b.fillStyle = cols[(r() * 4) | 0];
      b.beginPath(); b.arc(x + Math.cos(a) * d * 1.15, base - alto + Math.sin(a) * d * 0.85, rad * (0.36 + 0.22 * r()), 0, PI2); b.fill();
    }
    for (let i = 0; i < 34; i++) { // azahar
      const a = r() * PI2, d = rad * 1.05 * Math.sqrt(r());
      b.fillStyle = `rgba(243,230,200,${0.55 + 0.4 * r()})`;
      b.beginPath(); b.arc(x + Math.cos(a) * d * 1.1, base - alto + Math.sin(a) * d * 0.85, 0.9 + r() * 0.7, 0, PI2); b.fill();
    }
    for (let i = 0; i < 5; i++) { // alguna naranja
      const a = r() * PI2, d = rad * 0.8 * Math.sqrt(r());
      b.fillStyle = '#b8601f';
      b.beginPath(); b.arc(x + Math.cos(a) * d, base - alto + Math.sin(a) * d * 0.8, 2.3, 0, PI2); b.fill();
    }
  }

  function nazarenoLejano(b, T, x, base, h, a) {
    const bw = h * 0.3;
    b.globalAlpha = a;
    b.strokeStyle = '#e9dcc0'; b.lineWidth = 1.5; b.lineCap = 'round'; // cirio
    b.beginPath(); b.moveTo(x + bw * 0.9, base - h * 0.42); b.lineTo(x + bw * 0.9, base - h * 1.05); b.stroke();
    b.fillStyle = T.capa; // capa
    b.beginPath(); b.moveTo(x - bw * 0.55, base - h * 0.7); b.lineTo(x + bw * 0.55, base - h * 0.7);
    b.lineTo(x + bw * 1.15, base); b.lineTo(x - bw * 1.1, base); b.closePath(); b.fill();
    b.fillStyle = T.tunica; // túnica
    b.beginPath(); b.moveTo(x - bw * 0.5, base - h * 0.7); b.lineTo(x + bw * 0.5, base - h * 0.7);
    b.lineTo(x + bw * 0.95, base); b.lineTo(x - bw * 0.7, base); b.closePath(); b.fill();
    b.strokeStyle = T.cingulo; b.lineWidth = 1.3; // cíngulo
    b.beginPath(); b.moveTo(x - bw * 0.62, base - h * 0.4); b.lineTo(x + bw * 0.7, base - h * 0.4); b.moveTo(x + bw * 0.5, base - h * 0.4); b.lineTo(x + bw * 0.55, base - h * 0.2); b.stroke();
    b.fillStyle = T.tunica; // capirote
    b.beginPath(); b.moveTo(x - bw * 0.3, base - h * 0.7); b.lineTo(x, base - h); b.lineTo(x + bw * 0.3, base - h * 0.7); b.closePath(); b.fill();
    b.globalAlpha = 1;
    llamasLejanas.push({ x: x + bw * 0.9, y: base - h * 1.08 });
  }

  function construirFondo(e) {
    const T = e.tramo, W = e.W, H = e.H;
    const clave = [T.hermandad, T.tunica, T.capa, T.cingulo].join('|');
    if (bg && clave === bgClave) return;
    bgClave = clave; llamasLejanas = [];
    if (!bg) { bg = document.createElement('canvas'); bg.width = Math.round((W + 2 * PX) * BK); bg.height = Math.round((H + 2 * PY) * BK); }
    const b = bg.getContext('2d');
    b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, bg.width, bg.height);
    b.setTransform(BK, 0, 0, BK, PX * BK, PY * BK);
    const r = generador(0x51a3c7);
    const X0 = -PX, X1 = W + PX, Y0 = -PY, Y1 = H + PY;
    const ancho = X1 - X0;

    // cielo
    let g = b.createLinearGradient(0, Y0, 0, CALLE);
    g.addColorStop(0, '#0c0613'); g.addColorStop(0.4, '#1c0e27'); g.addColorStop(0.8, '#2c1538'); g.addColorStop(1, '#24122e');
    b.fillStyle = g; b.fillRect(X0, Y0, ancho, CALLE - Y0 + 2);

    // fachadas lejanas (fila trasera, más bajas de tono)
    for (let x = X0 - 20; x < X1; ) {
      const w = 50 + r() * 44, top = 105 + r() * 90;
      b.fillStyle = '#190c22'; b.fillRect(x, top, w + 1, CALLE - top);
      b.fillStyle = '#220f2c'; b.fillRect(x, top - 4, w + 1, 5);
      for (let wy = top + 18; wy < CALLE - 70; wy += 44) for (let wx = x + 10; wx < x + w - 10; wx += 22) {
        b.fillStyle = '#10071a'; b.fillRect(wx, wy, 8, 18);
      }
      x += w;
    }

    // fachadas delanteras con balcones (genéricos, sin colgaduras)
    const cols = ['#372444', '#2f1d3b', '#3d2b49', '#2b1a36', '#352140'];
    const luces = [];
    let idx = 0;
    for (let x = X0 - 30; x < X1; idx++) {
      const w = 62 + r() * 38, top = 160 + r() * 80, col = cols[idx % cols.length], base = CALLE - 4;
      b.fillStyle = col; b.fillRect(x, top, w + 1, base - top);
      let sg = b.createLinearGradient(x, 0, x + w, 0);
      sg.addColorStop(0, 'rgba(255,255,255,.05)'); sg.addColorStop(0.5, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(0,0,0,.28)');
      b.fillStyle = sg; b.fillRect(x, top, w + 1, base - top);
      b.fillStyle = tono(col, 0.14); b.fillRect(x - 2, top - 6, w + 5, 7);       // cornisa
      b.fillStyle = 'rgba(0,0,0,.35)'; b.fillRect(x - 2, top + 1, w + 5, 3);
      const nv = Math.max(1, Math.floor(w / 30)), sp = w / nv;
      let piso = 0;
      for (let wy = top + 22; wy + 30 < base - 38; wy += 62, piso++) {
        for (let i = 0; i < nv; i++) {
          const cx = x + sp * (i + 0.5), encendida = r() < 0.16;
          b.fillStyle = tono(col, -0.3); b.fillRect(cx - 8, wy - 2, 16, 32);       // marco
          b.fillStyle = '#12081a'; b.fillRect(cx - 6, wy, 12, 28);                   // hueco
          if (encendida) luces.push({ x: cx, y: wy + 14 });
          if (piso < 2 && r() < 0.7) { // balcón de barrotes
            b.fillStyle = tono(col, 0.24); b.fillRect(cx - 13, wy + 28, 26, 3);
            b.strokeStyle = tono(col, 0.2); b.lineWidth = 1;
            b.beginPath(); b.moveTo(cx - 13, wy + 15); b.lineTo(cx + 13, wy + 15);
            for (let k = -12; k <= 12; k += 3.2) { b.moveTo(cx + k, wy + 15); b.lineTo(cx + k, wy + 28); }
            b.stroke();
          } else if (r() < 0.4) { // persiana a medias
            b.strokeStyle = tono(col, -0.15); b.lineWidth = 1;
            b.beginPath(); for (let k = 2; k < 14; k += 3) { b.moveTo(cx - 6, wy + k); b.lineTo(cx + 6, wy + k); } b.stroke();
          }
        }
      }
      x += w;
    }

    // zócalo de azulejos al pie de las fachadas
    const zy = CALLE - 4 - 32;
    for (let i = 0, x = X0; x < X1; x += 8, i++) for (let j = 0; j < 4; j++) {
      const ty = zy + j * 8, k = (i + j) % 2;
      b.fillStyle = k ? '#26365c' : '#2d3f69'; b.fillRect(x, ty, 8, 8);
      b.fillStyle = 'rgba(255,255,255,.12)'; b.beginPath(); b.moveTo(x + 4, ty + 1.5); b.lineTo(x + 6.5, ty + 4); b.lineTo(x + 4, ty + 6.5); b.lineTo(x + 1.5, ty + 4); b.closePath(); b.fill();
      if (i % 4 === 0 && j % 2 === 0) { b.fillStyle = 'rgba(160,138,60,.6)'; b.fillRect(x + 2, ty + 2, 4, 4); }
    }
    b.fillStyle = 'rgba(176,150,70,.75)'; b.fillRect(X0, zy - 1.5, ancho, 2);       // dado dorado
    for (let x = X0 + 18; x < X1; x += 70 + r() * 60) { // portones
      b.fillStyle = '#150a1b'; b.beginPath(); b.moveTo(x, CALLE - 4); b.lineTo(x, CALLE - 52); b.arc(x + 10, CALLE - 52, 10, Math.PI, 0); b.lineTo(x + 20, CALLE - 4); b.closePath(); b.fill();
    }

    // acera de enfrente: bordillo, bulla y sillas
    b.fillStyle = '#2a1a33'; b.fillRect(X0, CALLE - 4, ancho, 6);
    b.fillStyle = 'rgba(255,255,255,.1)'; b.fillRect(X0, CALLE - 4, ancho, 1);
    const sombras = ['#0e0714', '#130a1a', '#0b0511', '#160c1e'];
    for (let x = X0 + 6; x < X1; x += 11 + r() * 16) {
      if (r() < 0.22) { silla(b, x, CALLE - 3, '#0e0714'); continue; }
      const alto = 17 + r() * 8;
      persona(b, x, CALLE - 3, r() < 0.2 ? alto * 0.7 : alto, sombras[(r() * 4) | 0]);
    }

    // naranjos con azahar
    for (const nx of [38, 332, -120, 480]) naranjo(b, r, nx, CALLE - 3, 150, 34);

    // calle: adoquines con perspectiva
    b.fillStyle = '#1e1226'; b.fillRect(X0, CALLE + 2, ancho, Y1 - CALLE);
    const vpX = W / 2, vpY = 380, ys = [CALLE + 2, 502, 514, 529, 548, 572, 602, 640, 690, 760];
    const pal = ['#271a30', '#2d1e36', '#22162b', '#2a1b33'];
    for (let i = 0; i < ys.length - 1; i++) {
      const ya = ys[i], yb = ys[i + 1];
      const sa = (ya - vpY) / 220, sb = (yb - vpY) / 220, dw = 30;
      const off = (i % 2) * 0.5;
      const u0 = Math.floor((X0 - vpX) / (dw * sb)) - 2, u1 = Math.ceil((X1 - vpX) / (dw * sb)) + 2;
      for (let u = u0; u <= u1; u++) {
        const xa0 = vpX + (u + off) * dw * sa, xa1 = vpX + (u + off + 0.93) * dw * sa;
        const xb0 = vpX + (u + off) * dw * sb, xb1 = vpX + (u + off + 0.93) * dw * sb;
        if (xb1 < X0 - 5 && xa1 < X0 - 5) continue;
        if (xb0 > X1 + 5 && xa0 > X1 + 5) continue;
        b.fillStyle = pal[(r() * 4) | 0];
        b.beginPath(); b.moveTo(xa0, ya + 0.8); b.lineTo(xa1, ya + 0.8); b.lineTo(xb1, yb - 0.6); b.lineTo(xb0, yb - 0.6); b.closePath(); b.fill();
      }
    }
    b.fillStyle = 'rgba(255,255,255,.04)'; b.fillRect(X0, CALLE + 2, ancho, 2);

    // cortejo lejano: nazarenos con los colores de la hermandad, en dos filas
    for (let x = X0 + 4; x < X1; x += 31) nazarenoLejano(b, T, x + (r() - 0.5) * 4, 512, 31, 0.85);
    for (let x = X0 + 20; x < X1; x += 38) nazarenoLejano(b, T, x + (r() - 0.5) * 4, 528, 39, 0.92);

    // velo de noche: baja el detalle para que la banda de caída quede limpia
    b.fillStyle = 'rgba(10,4,16,.40)'; b.fillRect(X0, Y0, ancho, Y1 - Y0);
    g = b.createLinearGradient(0, 100, 0, 470);
    g.addColorStop(0, 'rgba(10,4,16,0)'); g.addColorStop(0.5, 'rgba(10,4,16,.14)'); g.addColorStop(1, 'rgba(10,4,16,0)');
    b.fillStyle = g; b.fillRect(X0, 100, ancho, 370);

    // ventanas con luz y farolillos (después del velo, para que brillen)
    for (const l of luces) {
      g = b.createRadialGradient(l.x, l.y, 2, l.x, l.y, 34);
      g.addColorStop(0, 'rgba(255,184,90,.30)'); g.addColorStop(1, 'rgba(255,184,90,0)');
      b.fillStyle = g; b.fillRect(l.x - 34, l.y - 34, 68, 68);
      b.fillStyle = 'rgba(255,184,90,.55)'; b.fillRect(l.x - 6, l.y - 14, 12, 28);
      b.fillStyle = 'rgba(40,20,10,.5)'; b.fillRect(l.x - 0.5, l.y - 14, 1, 28); b.fillRect(l.x - 6, l.y - 1, 12, 1);
    }
    for (let i = 0; i < 16; i++) {
      b.fillStyle = `rgba(255,184,90,${0.25 + r() * 0.3})`;
      b.beginPath(); b.arc(X0 + r() * ancho, 110 + r() * 100, 1.1, 0, PI2); b.fill();
    }
  }

  // Silueta anónima del paso (costaleros ocultos, sin imágenes): llega por la derecha y se queda al fondo
  function dibujarPaso(c, x, fl) {
    const base = 508;
    let g = c.createRadialGradient(x, base - 60, 10, x, base - 60, 130);
    g.addColorStop(0, 'rgba(255,170,70,.26)'); g.addColorStop(1, 'rgba(255,170,70,0)');
    c.fillStyle = g; c.fillRect(x - 130, base - 190, 260, 200);
    // paso de misterio anónimo: canastilla baja con hachones y faroles en las esquinas, sin imágenes ni palio
    c.fillStyle = '#0b0610';
    c.beginPath(); // monte bajo e irregular en el centro (sin figuras)
    c.moveTo(x - 52, base - 60); c.lineTo(x - 40, base - 74); c.lineTo(x - 18, base - 70); c.lineTo(x - 4, base - 86);
    c.lineTo(x + 16, base - 76); c.lineTo(x + 36, base - 82); c.lineTo(x + 54, base - 60); c.closePath(); c.fill();
    c.fillRect(x - 88, base - 62, 176, 28);                   // canastilla
    c.fillStyle = '#130a1a'; c.fillRect(x - 96, base - 34, 192, 30); // faldón
    c.strokeStyle = '#1f1229'; c.lineWidth = 1;
    c.beginPath(); for (let k = -92; k <= 92; k += 5) { c.moveTo(x + k, base - 34); c.lineTo(x + k, base - 6); } c.stroke();
    c.fillStyle = 'rgba(255,184,90,.55)'; c.fillRect(x - 96, base - 35, 192, 1.5);
    c.fillStyle = 'rgba(201,203,209,.35)'; c.fillRect(x - 88, base - 62, 176, 1.5); // filo de plata
    for (const px of [-82, -28, 28, 82]) { // hachones
      c.fillStyle = '#0b0610'; c.fillRect(px + x - 2.5, base - 86, 5, 24);
      const f = 3 + Math.sin(llama * 9 + px) * 0.7;
      c.fillStyle = 'rgba(255,200,110,.2)'; c.beginPath(); c.arc(x + px, base - 90, 9 * fl, 0, PI2); c.fill();
      c.fillStyle = 'rgba(255,214,140,.95)'; c.beginPath(); c.ellipse(x + px, base - 91, f * 0.8, f * 1.5, 0, 0, PI2); c.fill();
    }
    for (const px of [-94, 94]) { // faroles de esquina
      c.fillStyle = 'rgba(255,205,120,.8)'; c.fillRect(x + px - 4, base - 54, 8, 12);
      c.strokeStyle = '#c9cbd1'; c.lineWidth = 1; c.strokeRect(x + px - 4, base - 54, 8, 12);
    }
  }

  function incienso(c) {
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (let k = 0; k < 3; k++) {
      const ph = (llama * 0.055 + k * 0.33) % 1;
      const x0 = 60 + k * 120 + Math.sin(k * 3.1) * 20, y0 = 470 - ph * 340;
      const al = Math.sin(ph * Math.PI) * 0.09;
      const p = new Path2D();
      for (let j = 0; j < 13; j++) {
        // (2026-12-30) racha de viento: el humo se tumba hacia donde sopla, más cuanto más arriba
        const x = x0 + Math.sin(j * 0.6 + llama * 0.45 + k * 2) * (8 + j * 1.6) * (1 - Math.abs(vVis) * 0.5) + vVis * j * j * 2.2, y = y0 - j * 15 * (1 - Math.abs(vVis) * 0.3);
        if (j === 0) p.moveTo(x, y); else p.lineTo(x, y);
      }
      c.strokeStyle = `rgba(235,225,255,${al * 0.45})`; c.lineWidth = 16; c.stroke(p);
      c.strokeStyle = `rgba(235,225,255,${al * 0.7})`; c.lineWidth = 8; c.stroke(p);
      c.strokeStyle = `rgba(235,225,255,${al})`; c.lineWidth = 2.5; c.stroke(p);
    }
  }

  // =====================================================================
  //  DIBUJO (solo lee `e`)
  // =====================================================================
  // e: { estado, W, H, ox, oy, rimY, bolaY, sueloY, gravedad, cirio:{x,vx,giro}, mano:{x,r}, gotas, formando, labio:{x,y},
  //      tramo:{fase,tipo,indice,total,nombre,cera,ceraBlanca,color,fraccionColor,tunica,capa,cingulo,hermandad}, racha, mult }
  function dibujar(c, e) {
    const { W, H, ox } = e, oy = e.oy || 0;
    const anchoTotal = W + ox * 2, altoTotal = H + oy * 2;
    c.clearRect(-ox - 1, -oy - 1, anchoTotal + 2, altoTotal + 2);
    construirFondo(e);
    c.save();
    const sx = shake > 0 ? Math.sin(llama * 95) * 3 * shake : 0, sy = shake > 0 ? Math.cos(llama * 80) * 2 * shake : 0;
    c.translate(ox + sx, oy + sy);

    // fondo cacheado
    c.fillStyle = '#0c0613'; c.fillRect(-ox - 10, -oy - 10, anchoTotal + 20, altoTotal + 20);
    c.drawImage(bg, -PX, -PY, W + 2 * PX, H + 2 * PY);

    // onda de luz que cruza la calle al cambiar de tramo
    if (onda < 0.9) {
      const k = onda / 0.9, xc = -ox + k * (anchoTotal + 160) - 80;
      const g = c.createLinearGradient(xc - 90, 0, xc + 90, 0);
      g.addColorStop(0, 'rgba(255,184,90,0)'); g.addColorStop(0.5, `rgba(255,200,120,${0.2 * (1 - k)})`); g.addColorStop(1, 'rgba(255,184,90,0)');
      c.fillStyle = g; c.fillRect(xc - 90, 90, 180, 410);
    }

    // llamas del cortejo lejano (se apagan una a una al terminar)
    const nl = llamasLejanas.length;
    for (let i = 0; i < nl; i++) {
      if (terminado && apagado > (i / nl) * 1.5 + 0.1) continue;
      const q = llamasLejanas[i], f = 0.8 + 0.3 * Math.sin(llama * 8 + i * 2.3);
      c.fillStyle = 'rgba(255,184,90,.16)'; c.beginPath(); c.arc(q.x, q.y, 5 * f, 0, PI2); c.fill();
      c.fillStyle = 'rgba(255,225,150,.95)'; c.beginPath(); c.arc(q.x, q.y, 1.4 * f, 0, PI2); c.fill();
    }
    if (pasoT >= 0 || pasoFin) {
      const p = pasoFin ? 1 : clamp(pasoT / 15, 0, 1);
      const ease = 1 - (1 - p) * (1 - p);
      dibujarPaso(c, (W + 170) - ease * (W + 170 - (W * 0.5 + 10)), 1);
    }
    incienso(c);
    // rayas de viento: finas, semitransparentes, por detrás del nazareno, las gotas y las manos
    if (rayas.length) {
      c.lineCap = 'round'; c.lineWidth = 1.3;
      const av = Math.abs(vVis), dir = vVis >= 0 ? 1 : -1;
      for (const q of rayas) {
        const x1 = q.x - dir * q.L * (0.6 + av), ym = q.y + Math.sin(q.ond) * 3;
        const g2 = c.createLinearGradient(x1, 0, q.x, 0);
        g2.addColorStop(0, 'rgba(240,230,255,0)'); g2.addColorStop(1, `rgba(240,230,255,${0.12 + 0.22 * av})`);
        c.strokeStyle = g2;
        c.beginPath(); c.moveTo(x1, q.y); c.quadraticCurveTo((x1 + q.x) / 2, ym - 4, q.x, ym); c.stroke();
      }
    }

    // luz del cirio: cálida, más ancha, con parpadeo
    const fl0 = 1 + Math.sin(llama * 17) * 0.04 + Math.sin(llama * 7.3) * 0.05;
    const dip = onda < 0.4 ? Math.sin(onda / 0.4 * Math.PI) * 0.7 : 0;
    const fl = fl0 * (1 - dip);
    let g = c.createRadialGradient(e.cirio.x, e.rimY - 14, 5, e.cirio.x, e.rimY - 14, 280 * fl0);
    g.addColorStop(0, 'rgba(255,190,90,.38)'); g.addColorStop(0.5, 'rgba(255,170,80,.12)'); g.addColorStop(1, 'rgba(255,190,90,0)');
    c.fillStyle = g; c.fillRect(-ox, -oy, anchoTotal, altoTotal);

    // reflejo ámbar en el suelo bajo el cirio y manchas de cera
    const sy0 = e.sueloY;
    c.save(); c.translate(e.cirio.x, sy0 - 4); c.scale(1, 0.2);
    g = c.createRadialGradient(0, 0, 4, 0, 0, 150);
    g.addColorStop(0, 'rgba(255,184,90,.2)'); g.addColorStop(1, 'rgba(255,184,90,0)');
    c.fillStyle = g; c.fillRect(-150, -150, 300, 300); c.restore();
    for (const m of manchas) dibujarMancha(c, m, sy0);

    dibujarNazareno(c, e, fl);

    for (const gt of e.gotas) {
      if (gt.esColor) dibujarEstela(c, gt);
      dibujarGota(c, gt.x, gt.y, gt.r, gt.color, Math.atan2(gt.vx, gt.vy) * 0.6, gt.esColor);
    }
    if (e.formando && e.estado === 'jugando') { // gota formándose en el labio
      const p = e.labio, k = Math.min(1, e.formando.t / e.formando.dur);
      const r = e.formando.r * (0.3 + 0.7 * k);
      dibujarGota(c, p.x, p.y + r * (0.4 + k), r, e.formando.color || e.tramo.cera, 0, e.formando.esColor);
    }

    dibujarManoYBola(c, e);

    // partículas, anillos y textos
    for (const a of anillos) {
      const k = a.t / a.dur, al = 1 - k;
      const ax = a.x === null ? e.mano.x : a.x, ay = a.y === null ? e.bolaY : a.y;
      const rad = a.r0 + a.grow * (1 - (1 - k) * (1 - k));
      if (a.fill) { c.fillStyle = conAlfa(a.color.length === 7 ? a.color : '#f2d48a', 0.4 * al); c.beginPath(); c.arc(ax, ay, rad, 0, PI2); c.fill(); }
      else { c.strokeStyle = a.color.length === 7 ? conAlfa(a.color, 0.9 * al) : a.color; c.globalAlpha = a.color.length === 7 ? 1 : al; c.lineWidth = Math.max(1, a.ancho * al); c.beginPath(); c.arc(ax, ay, rad, 0, PI2); c.stroke(); c.globalAlpha = 1; }
    }
    for (const p of chispas) {
      const al = 1 - p.vida / p.v0;
      c.globalAlpha = al;
      if (p.tipo === 'g') {
        c.save(); c.translate(p.x, p.y); c.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2);
        c.fillStyle = p.osc ? '#1b1722' : p.color;
        c.beginPath(); c.ellipse(0, 0, p.r * 0.75, p.r * 1.4, 0, 0, PI2); c.fill();
        if (p.osc) { c.strokeStyle = 'rgba(243,230,200,.9)'; c.lineWidth = 1; c.stroke(); }
        c.restore();
      } else { c.fillStyle = p.color; c.beginPath(); c.arc(p.x, p.y, p.r, 0, PI2); c.fill(); }
    }
    c.globalAlpha = 1;
    c.textAlign = 'center'; c.lineJoin = 'round';
    for (const t of textos) {
      const k = t.t / 0.9, pop = t.t < 0.15 ? 0.7 + 0.45 * (t.t / 0.15) : 1.15 - 0.15 * Math.min(1, (t.t - 0.15) / 0.15);
      c.save(); c.translate(t.x, t.y - t.t * 36); c.scale(pop, pop); c.globalAlpha = 1 - k * k;
      c.font = `bold ${t.big ? 24 : 20}px Georgia, serif`;
      c.lineWidth = 4; c.strokeStyle = 'rgba(20,6,28,.9)'; c.strokeText(t.txt, 0, 0);
      c.fillStyle = t.color; c.fillText(t.txt, 0, 0); c.restore();
    }
    c.globalAlpha = 1;

    // viñeta de fallo (rojo-morada, breve)
    if (vineta > 0) {
      g = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75);
      g.addColorStop(0, 'rgba(120,20,80,0)'); g.addColorStop(1, `rgba(120,20,80,${0.3 * vineta})`);
      c.fillStyle = g; c.fillRect(-ox, -oy, anchoTotal, altoTotal);
    }
    insigniaRacha(c, e);
    c.restore();
  }

  function insigniaRacha(c, e) {
    if (e.estado !== 'jugando' || e.racha < 3) return;
    const w = 126, h = 36, p = Math.max(0, 1 - rachaPulso / 0.4), s = 1 + 0.14 * p;
    c.save(); c.translate(10 + w / 2, 10 + h / 2); c.scale(s, s); c.translate(-w / 2, -h / 2);
    rr(c, 0, 0, w, h, 11); c.fillStyle = 'rgba(26,15,36,.9)'; c.fill();
    c.lineWidth = 1.6; c.strokeStyle = p > 0 ? ORO : '#d4a64a'; c.stroke();
    c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.font = 'bold 14px Georgia, serif'; c.fillStyle = '#f6eedd';
    c.fillText(`Racha ${e.racha}`, 9, 17);
    c.textAlign = 'right'; c.font = 'bold 17px Georgia, serif'; c.fillStyle = ORO; c.fillText(`×${e.mult}`, w - 9, 18);
    c.fillStyle = 'rgba(255,255,255,.14)'; rr(c, 9, 24, w - 18, 5, 2.5); c.fill();
    const f = e.mult >= 5 ? 1 : (e.racha % 5) / 5;
    if (f > 0) { c.fillStyle = '#d4a64a'; rr(c, 9, 24, Math.max(5, (w - 18) * f), 5, 2.5); c.fill(); }
    c.restore();
  }

  function dibujarMancha(c, m, sy) {
    const dur = 9, fade = Math.min(1, (dur - m.t) / 2);
    const humedo = Math.max(0, 1 - m.t / 1.2); // brillo húmedo que se endurece
    const osc = oscuro(m.color);
    c.globalAlpha = fade * 0.95;
    c.fillStyle = osc ? '#1b1722' : m.color;
    c.beginPath(); c.ellipse(m.x, sy + 3, m.r * 1.6, m.r * 0.45, 0, 0, PI2); c.fill();
    c.beginPath(); c.ellipse(m.x + m.r * (m.sem - 0.5) * 3, sy + 4, m.r * 0.5, m.r * 0.2, 0, 0, PI2); c.fill();
    for (const s of m.sat) { c.beginPath(); c.ellipse(m.x + s.dx * m.r, sy + 3 + s.dy * m.r * 0.3, m.r * s.s, m.r * s.s * 0.4, 0, 0, PI2); c.fill(); }
    c.strokeStyle = osc ? 'rgba(243,230,200,.6)' : 'rgba(110,70,30,.45)'; c.lineWidth = 1;
    c.beginPath(); c.ellipse(m.x, sy + 3, m.r * 1.6, m.r * 0.45, 0, 0, PI2); c.stroke();
    if (humedo > 0) { c.fillStyle = `rgba(255,255,255,${0.5 * humedo})`; c.beginPath(); c.ellipse(m.x - m.r * 0.4, sy + 1.5, m.r * 0.6, m.r * 0.1, 0, 0, PI2); c.fill(); }
    c.globalAlpha = 1;
  }

  // ---------- Gotas ----------
  function trazoGota(c, r) {
    c.beginPath(); c.moveTo(0, -r * 2.1);
    c.bezierCurveTo(r * 0.5, -r * 1.1, r, -r * 0.4, r, 0);
    c.arc(0, 0, r, 0, Math.PI);
    c.bezierCurveTo(-r, -r * 0.4, -r * 0.5, -r * 1.1, 0, -r * 2.1);
    c.closePath();
  }
  function estrella(c, x, y, s, a) {
    c.fillStyle = `rgba(255,244,200,${a})`;
    c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s * 0.22, y - s * 0.22); c.lineTo(x + s, y); c.lineTo(x + s * 0.22, y + s * 0.22);
    c.lineTo(x, y + s); c.lineTo(x - s * 0.22, y + s * 0.22); c.lineTo(x - s, y); c.lineTo(x - s * 0.22, y - s * 0.22); c.closePath(); c.fill();
  }
  function dibujarEstela(c, gt) {
    const sp = Math.hypot(gt.vx, gt.vy) || 1, L = 44;
    const ex = gt.x - gt.vx / sp * L, ey = gt.y - gt.vy / sp * L;
    const g = c.createLinearGradient(gt.x, gt.y, ex, ey);
    g.addColorStop(0, 'rgba(242,212,138,.55)'); g.addColorStop(1, 'rgba(242,212,138,0)');
    c.strokeStyle = g; c.lineWidth = gt.r * 1.3; c.lineCap = 'round';
    c.beginPath(); c.moveTo(gt.x, gt.y); c.lineTo(ex, ey); c.stroke();
  }
  function dibujarGota(c, x, y, r, color, inclina, esC) {
    const osc = oscuro(color);
    c.save(); c.translate(x, y);
    if (esC) { // halo dorado de la cera de color
      const g = c.createRadialGradient(0, -r * 0.3, r * 0.4, 0, -r * 0.3, r * 3.6);
      g.addColorStop(0, 'rgba(242,212,138,.45)'); g.addColorStop(1, 'rgba(242,212,138,0)');
      c.fillStyle = g; c.fillRect(-r * 4, -r * 4.4, r * 8, r * 8);
      const a = llama * 3;
      estrella(c, Math.cos(a) * r * 2.1, -r * 0.4 + Math.sin(a) * r * 1.6, r * 0.9, 0.55 + 0.4 * Math.sin(llama * 9));
      estrella(c, Math.cos(a + 3.2) * r * 1.8, -r * 0.4 + Math.sin(a + 3.2) * r * 1.5, r * 0.65, 0.5 + 0.4 * Math.cos(llama * 7));
    }
    c.rotate(-inclina);
    trazoGota(c, r); c.fillStyle = osc ? '#1b1722' : color; c.fill();
    c.save(); c.translate(-r * 0.08, r * 0.2); c.scale(0.64, 0.64); trazoGota(c, r);   // interior translúcido
    c.fillStyle = osc ? 'rgba(150,136,172,.32)' : 'rgba(255,252,240,.38)'; c.fill(); c.restore();
    c.fillStyle = osc ? 'rgba(0,0,0,.4)' : 'rgba(120,80,30,.2)';
    c.beginPath(); c.ellipse(r * 0.3, r * 0.55, r * 0.5, r * 0.34, 0.3, 0, PI2); c.fill();
    trazoGota(c, r); c.lineJoin = 'round';
    if (esC) { c.strokeStyle = ORO; c.lineWidth = 1.9; }
    else if (osc) { c.strokeStyle = 'rgba(243,230,200,.9)'; c.lineWidth = 1.6; }
    else { c.strokeStyle = 'rgba(130,85,30,.7)'; c.lineWidth = 1; }
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,.78)'; c.beginPath(); c.ellipse(-r * 0.4, -r * 0.2, r * 0.15, r * 0.34, -0.3, 0, PI2); c.fill();
    c.fillStyle = 'rgba(255,255,255,.5)'; c.beginPath(); c.arc(-r * 0.12, r * 0.48, r * 0.09, 0, PI2); c.fill();
    c.restore();
  }

  // =====================================================================
  //  NAZARENO DEL CACHORRO (D1 validado por Manuel 2026-12-30) Y CIRIOS (D4 validado)
  //  Portado del laboratorio juegos/_lab/arte-examen.html. Cuerpo y cruz de guía se dibujan una vez
  //  en canvas cacheados (con la luz ya horneada); por fotograma solo van cirio, mangas, manos y llama.
  //  Nazarenos siempre sin guantes (regla de Manuel). Una sola pose: echando cera (Manuel).
  // =====================================================================
  const TAU = PI2, KC = 2;          // KC: resolución de los cachés
  // (integración v2) nazarenos más pequeños: el de v1 (200 px/m) se comía la pantalla
  const SN = 165, GYN = 490;        // escala (px por metro) y suelo del nazareno que gotea: pies en el bordillo
  const BETA = 0.52;                // inclinación del cirio al echar cera (rad desde la vertical): sube desde el pecho hacia la calle
  const LC = 260;                   // largo dibujado del cirio (px); la boca está donde la lógica forma la gota
  function geo(o) { return { X: (x) => o.cx + x * o.s, Y: (y) => o.gy - y * o.s, S: (v) => v * o.s }; }
  function pluma(ctx, g) {
    return {
      m: (x, y) => ctx.moveTo(g.X(x), g.Y(y)),
      l: (x, y) => ctx.lineTo(g.X(x), g.Y(y)),
      q: (a, b, x, y) => ctx.quadraticCurveTo(g.X(a), g.Y(b), g.X(x), g.Y(y)),
      c: (a, b, c2, d, x, y) => ctx.bezierCurveTo(g.X(a), g.Y(b), g.X(c2), g.Y(d), g.X(x), g.Y(y))
    };
  }
  function gradH(ctx, x0, x1, L, st) {
    const g = L < 0 ? ctx.createLinearGradient(x0, 0, x1, 0) : ctx.createLinearGradient(x1, 0, x0, 0);
    g.addColorStop(0, st[0]); g.addColorStop(0.18, st[1]); g.addColorStop(0.55, st[2]); g.addColorStop(1, st[3]);
    return g;
  }
  const MARFIL = ['#d9c8a4', '#fff4dc', '#e4d4b2', '#9a8562'];
  const NEGRO = ['#2e2522', '#4d3f38', '#1e191d', '#09080a'];
  function iluminar(x, w, h, lx, ly, r0, r1, sombra, calido) {
    x.save(); x.globalCompositeOperation = 'source-atop';
    let g = x.createRadialGradient(lx, ly, r0, lx, ly, r1);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, sombra);
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    g = x.createRadialGradient(lx, ly, 0, lx, ly, r1 * 0.75);
    g.addColorStop(0, calido); g.addColorStop(1, 'rgba(255,170,80,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.restore();
  }
  function lienzoCache(w, h) {
    const cv = document.createElement('canvas'); cv.width = Math.round(w * KC); cv.height = Math.round(h * KC);
    const x = cv.getContext('2d'); x.setTransform(KC, 0, 0, KC, 0, 0); return { cv, x };
  }
  function dobladillo(p, x0, x1, y, n, a) {
    const dx = (x1 - x0) / n;
    for (let i = 1; i <= n; i++) { const xm = x0 + (i - 0.5) * dx, xe = x0 + i * dx; p.q(xm, y - (i % 2 ? a : -a * 0.5), xe, y); }
  }
  function pliegue(ctx, g, xt, yt, xb, yb, w, L, osc, claro) {
    const p = pluma(ctx, g);
    ctx.beginPath(); p.m(xt, yt); p.q((xt + xb) / 2 - w * 0.3, (yt + yb) / 2, xb - w / 2, yb);
    p.l(xb + w / 2, yb); p.q((xt + xb) / 2 + w * 0.3, (yt + yb) / 2, xt, yt); ctx.closePath();
    let gr = ctx.createLinearGradient(0, g.Y(yt), 0, g.Y(yb));
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, osc); ctx.fillStyle = gr; ctx.fill();
    const o = -L * w * 0.95;
    ctx.beginPath(); p.m(xt + o * 0.3, yt); p.q((xt + xb) / 2 + o - w * 0.2, (yt + yb) / 2, xb + o - w * 0.35, yb);
    p.l(xb + o + w * 0.35, yb); p.q((xt + xb) / 2 + o + w * 0.2, (yt + yb) / 2, xt + o * 0.3, yt); ctx.closePath();
    gr = ctx.createLinearGradient(0, g.Y(yt), 0, g.Y(yb));
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, claro); ctx.fillStyle = gr; ctx.fill();
  }
  function puntoQ(p0, p1, p2, t) { const u = 1 - t; return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]; }
  function cordon(ctx, g, p0, p1, p2, grosor) {
    const p = pluma(ctx, g);
    ctx.lineCap = 'round';
    ctx.beginPath(); p.m(...p0); p.q(...p1, ...p2);
    ctx.strokeStyle = '#4f4840'; ctx.lineWidth = g.S(grosor * 1.35); ctx.stroke();
    ctx.strokeStyle = '#ebe5d8'; ctx.lineWidth = g.S(grosor); ctx.stroke();
    ctx.lineWidth = Math.max(0.7, g.S(grosor * 0.28)); ctx.strokeStyle = 'rgba(110,98,84,0.75)';
    for (let t = 0.03; t < 1; t += 0.06) {
      const a = puntoQ(p0, p1, p2, t);
      ctx.beginPath(); ctx.moveTo(g.X(a[0] - grosor * 0.35), g.Y(a[1] + grosor * 0.4));
      ctx.lineTo(g.X(a[0] + grosor * 0.35), g.Y(a[1] - grosor * 0.4)); ctx.stroke();
    }
  }
  function borla(ctx, g, x, y) {
    ctx.fillStyle = '#e8e1d2'; ctx.strokeStyle = 'rgba(70,60,50,0.8)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(g.X(x), g.Y(y), g.S(0.016), g.S(0.014), 0, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.X(x - 0.012), g.Y(y - 0.012)); ctx.lineTo(g.X(x - 0.022), g.Y(y - 0.09));
    ctx.quadraticCurveTo(g.X(x), g.Y(y - 0.1), g.X(x + 0.022), g.Y(y - 0.09)); ctx.lineTo(g.X(x + 0.012), g.Y(y - 0.012)); ctx.closePath();
    const gr = ctx.createLinearGradient(g.X(x - 0.022), 0, g.X(x + 0.022), 0);
    gr.addColorStop(0, '#fbf6ea'); gr.addColorStop(0.6, '#d9d1c0'); gr.addColorStop(1, '#8e8574');
    ctx.fillStyle = gr; ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(100,90,75,0.6)'; ctx.lineWidth = 0.6;
    for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(g.X(x + k * 0.004), g.Y(y - 0.02)); ctx.lineTo(g.X(x + k * 0.008), g.Y(y - 0.092)); ctx.stroke(); }
  }
  function nazarenoCuerpo(ctx, o) {
    const g = geo(o), p = pluma(ctx, g), L = o.L;
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath(); ctx.ellipse(g.X(0.06 * -L), g.Y(0.005), g.S(0.52), g.S(0.06), 0, 0, TAU); ctx.fill();
    for (const sx of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(g.X(sx * 0.085), g.Y(0.012), g.S(0.06), g.S(0.034), 0, Math.PI, TAU); ctx.closePath();
      ctx.fillStyle = '#0c0b0d'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,215,175,0.28)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(g.X(sx * 0.085), g.Y(0.012), g.S(0.05), g.S(0.026), 0, Math.PI * 1.15, Math.PI * 1.5); ctx.stroke();
    }
    ctx.beginPath(); p.m(-0.25, 0.22); p.l(0.25, 0.22); p.l(0.235, 0.045); dobladillo(p, 0.235, -0.235, 0.04, 6, 0.012); ctx.closePath();
    ctx.fillStyle = gradH(ctx, g.X(-0.25), g.X(0.25), L, NEGRO); ctx.fill();
    const capaForma = () => { ctx.beginPath(); p.m(-0.12, 1.47); p.q(-0.245, 1.478, -0.275, 1.37);
      p.c(-0.31, 1.0, -0.40, 0.5, -0.45, 0.14); dobladillo(p, -0.45, 0.45, 0.13, 6, 0.022);
      p.c(0.40, 0.5, 0.31, 1.0, 0.275, 1.37); p.q(0.245, 1.478, 0.12, 1.47); ctx.closePath(); };
    capaForma();
    ctx.fillStyle = gradH(ctx, g.X(-0.45), g.X(0.45), L, MARFIL); ctx.fill();
    ctx.save(); ctx.clip();
    for (const f of [[-0.23, 1.3, -0.37, 0.12, 0.1], [-0.17, 1.15, -0.25, 0.12, 0.07], [0.23, 1.3, 0.37, 0.12, 0.1], [0.17, 1.15, 0.25, 0.12, 0.07]])
      pliegue(ctx, g, f[0], f[1], f[2], f[3], f[4], L, 'rgba(95,72,45,0.26)', 'rgba(255,250,236,0.2)');
    ctx.fillStyle = 'rgba(70,50,30,0.3)';
    ctx.beginPath(); ctx.ellipse(g.X(0), g.Y(1.36), g.S(0.3), g.S(0.09), 0, 0, TAU); ctx.fill();
    ctx.restore();
    capaForma(); ctx.strokeStyle = 'rgba(80,60,40,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    const cuna = () => { ctx.beginPath(); p.m(-0.10, 1.47); p.c(-0.12, 1.3, -0.14, 1.1, -0.14, 1.0);
      p.c(-0.15, 0.7, -0.19, 0.35, -0.21, 0.07); dobladillo(p, -0.21, 0.21, 0.05, 6, 0.012);
      p.c(0.19, 0.35, 0.15, 0.7, 0.14, 1.0); p.c(0.14, 1.1, 0.12, 1.3, 0.10, 1.47); ctx.closePath(); };
    cuna(); ctx.fillStyle = gradH(ctx, g.X(-0.21), g.X(0.21), L, NEGRO); ctx.fill();
    ctx.save(); ctx.clip();
    for (const f of [[-0.06, 0.95, -0.12, 0.05, 0.03], [0.05, 0.95, 0.10, 0.05, 0.03], [0, 0.9, 0.005, 0.05, 0.025]])
      pliegue(ctx, g, f[0], f[1], f[2], f[3], f[4], L, 'rgba(0,0,0,0.55)', 'rgba(255,215,180,0.07)');
    ctx.restore();
    for (const sx of [-1, 1]) {
      ctx.beginPath(); p.m(sx * 0.10, 1.47); p.c(sx * 0.12, 1.3, sx * 0.14, 1.1, sx * 0.14, 1.0); p.c(sx * 0.15, 0.7, sx * 0.19, 0.35, sx * 0.21, 0.07);
      ctx.strokeStyle = sx === L ? '#fff6e2' : '#cbb994'; ctx.lineWidth = g.S(0.012); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    }
    cordon(ctx, g, [-0.14, 1.03], [0, 1.0], [0.14, 1.03], 0.016);
    cordon(ctx, g, [0.075, 1.012], [0.06, 0.8], [0.055, 0.6], 0.013);
    cordon(ctx, g, [0.085, 1.012], [0.11, 0.78], [0.105, 0.55], 0.013);
    ctx.fillStyle = '#efe9dc'; ctx.strokeStyle = 'rgba(70,60,50,0.8)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(g.X(0.08), g.Y(1.012), g.S(0.022), g.S(0.018), 0, 0, TAU); ctx.fill(); ctx.stroke();
    borla(ctx, g, 0.055, 0.6); borla(ctx, g, 0.105, 0.55);
  }
  function cruzOchoPuntas(ctx, cx, cy, R, ld) {
    const w = R * 0.5, n = R * 0.34;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
      const t = (nn) => { const b = 0.55 + 0.45 * (nn[0] * ld[0] + nn[1] * ld[1]);
        const c0 = [168, 160, 150], c1 = [252, 249, 241]; return `rgb(${c0.map((v, i) => Math.round(v + (c1[i] - v) * b)).join(',')})`; };
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-w, R); ctx.lineTo(0, R - n); ctx.closePath(); ctx.fillStyle = t([-ca, -sa]); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, R - n); ctx.lineTo(w, R); ctx.closePath(); ctx.fillStyle = t([ca, sa]); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-w, R); ctx.lineTo(0, R - n); ctx.lineTo(w, R); ctx.closePath();
      ctx.strokeStyle = 'rgba(40,30,25,0.55)'; ctx.lineWidth = 0.7; ctx.stroke();
      ctx.restore();
    }
  }
  function antifaz(ctx, o) {
    const g = geo(o), p = pluma(ctx, g), L = o.L;
    ctx.save();
    const forma = () => { ctx.beginPath(); p.m(0, 2.36); p.l(0.112, 1.74); p.q(0.125, 1.62, 0.128, 1.57);
      p.c(0.15, 1.5, 0.225, 1.48, 0.228, 1.38); p.c(0.232, 1.27, 0.215, 1.17, 0.17, 1.115); p.q(0.09, 1.06, 0, 1.06);
      p.q(-0.09, 1.06, -0.17, 1.115); p.c(-0.215, 1.17, -0.232, 1.27, -0.228, 1.38); p.c(-0.225, 1.48, -0.15, 1.5, -0.128, 1.57);
      p.q(-0.125, 1.62, -0.112, 1.74); ctx.closePath(); };
    forma(); ctx.fillStyle = gradH(ctx, g.X(-0.23), g.X(0.23), L, NEGRO); ctx.fill();
    ctx.save(); ctx.clip();
    const gc = ctx.createLinearGradient(0, g.Y(2.36), 0, g.Y(1.6));
    gc.addColorStop(0, 'rgba(255,220,185,0.05)'); gc.addColorStop(1, 'rgba(255,220,185,0)');
    ctx.fillStyle = gc; ctx.fillRect(g.X(-0.13), g.Y(2.36), g.S(0.26), g.S(0.76));
    ctx.lineCap = 'round';
    for (const sx of [-1, 1]) {
      ctx.beginPath(); p.m(sx * 0.11, 1.57); p.q(sx * 0.17, 1.47, sx * 0.215, 1.40);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = g.S(0.012); ctx.stroke();
      ctx.beginPath(); p.m(sx * 0.105, 1.555); p.q(sx * 0.16, 1.455, sx * 0.205, 1.39);
      ctx.strokeStyle = sx === L ? 'rgba(255,215,180,0.16)' : 'rgba(255,215,180,0.06)'; ctx.lineWidth = g.S(0.006); ctx.stroke();
      ctx.beginPath(); p.m(sx * 0.12, 1.42); p.q(sx * 0.16, 1.28, sx * 0.13, 1.1);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = g.S(0.02); ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath(); p.m(0, 2.355); p.l(L * 0.111, 1.745); p.q(L * 0.125, 1.62, L * 0.128, 1.57);
    ctx.strokeStyle = 'rgba(255,220,185,0.3)'; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.beginPath(); p.m(-0.17, 1.115); p.q(-0.09, 1.06, 0, 1.06); p.q(0.09, 1.06, 0.17, 1.115);
    ctx.strokeStyle = 'rgba(255,215,180,0.14)'; ctx.lineWidth = 1; ctx.stroke();
    for (const sx of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(g.X(sx * 0.037), g.Y(1.635), g.S(0.021), g.S(0.012), 0, 0, TAU);
      ctx.fillStyle = '#000'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(g.X(sx * 0.037), g.Y(1.635), g.S(0.021), g.S(0.012), 0, Math.PI * 1.1, Math.PI * 1.9);
      ctx.strokeStyle = 'rgba(255,215,180,0.3)'; ctx.lineWidth = 0.9; ctx.stroke();
    }
    cruzOchoPuntas(ctx, g.X(0), g.Y(1.29), g.S(0.085), L < 0 ? [-0.7, -0.7] : [0.7, -0.7]);
    ctx.restore();
  }
  function manga(ctx, e, w, rE, rW, k, luz) {
    const dx = w.x - e.x, dy = w.y - e.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
    const A = { x: e.x + nx * rE, y: e.y + ny * rE }, B = { x: w.x + nx * rW, y: w.y + ny * rW };
    const C = { x: w.x - nx * rW, y: w.y - ny * rW }, D = { x: e.x - nx * rE, y: e.y - ny * rE };
    const dA = Math.hypot(A.x - luz.x, A.y - luz.y), dD = Math.hypot(D.x - luz.x, D.y - luz.y);
    const lit = dA < dD ? A : D, dark = dA < dD ? D : A;
    ctx.beginPath(); ctx.moveTo(A.x, A.y);
    ctx.quadraticCurveTo((A.x + B.x) / 2 + nx * rW * 0.2, (A.y + B.y) / 2 + ny * rW * 0.2, B.x, B.y);
    ctx.lineTo(C.x, C.y);
    ctx.quadraticCurveTo((C.x + D.x) / 2 - nx * rW * 0.2, (C.y + D.y) / 2 - ny * rW * 0.2, D.x, D.y);
    ctx.closePath();
    const gr = ctx.createLinearGradient(lit.x, lit.y, dark.x, dark.y);
    gr.addColorStop(0, '#5a493f'); gr.addColorStop(0.28, '#272023'); gr.addColorStop(1, '#09080a');
    ctx.fillStyle = gr; ctx.fill();
    ctx.save(); ctx.translate(w.x, w.y); ctx.rotate(Math.atan2(dy, dx));
    ctx.beginPath(); ctx.ellipse(0, 0, Math.max(1, rW * k), rW, 0, 0, TAU);
    ctx.fillStyle = '#050405'; ctx.fill(); ctx.strokeStyle = 'rgba(130,108,95,0.65)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }
  function muneca(p, ang, hw, side, s) {
    const d = -(hw + 0.065 * s) * side;
    return { x: p.x + Math.cos(ang) * d, y: p.y + Math.sin(ang) * d };
  }
  // Puño desnudo sobre un asta: dorso de canto, cuatro dedos por delante que se meten tras el asta.
  // side=+1: dorso hacia -x local; -1: hacia +x. ang: giro del asta.
  function puno(ctx, p, ang, hw, side, s) {
    const m = (v) => v * s;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang); ctx.scale(side, 1);
    ctx.lineJoin = 'round';
    const alt = [0.025, 0.025, 0.024, 0.021], tot = m(0.095);
    const yTop = -tot / 2, xK = -hw - m(0.004), xE = hw - m(0.002);
    ctx.beginPath();
    ctx.moveTo(-hw - m(0.06), yTop + m(0.016));
    ctx.quadraticCurveTo(-hw - m(0.03), yTop - m(0.004), xK + m(0.002), yTop + m(0.002));
    ctx.lineTo(xK + m(0.002), yTop + tot - m(0.004));
    ctx.quadraticCurveTo(-hw - m(0.03), yTop + tot + m(0.002), -hw - m(0.056), yTop + tot - m(0.018));
    ctx.closePath();
    let g = ctx.createLinearGradient(-hw - m(0.06), 0, xK, 0);
    g.addColorStop(0, '#9a5f45'); g.addColorStop(0.6, '#d29878'); g.addColorStop(1, '#e8b793');
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(80,40,28,0.6)'; ctx.lineWidth = 0.7; ctx.stroke();
    let y = yTop;
    for (let i = 0; i < 4; i++) {
      const h = m(alt[i]);
      ctx.beginPath();
      ctx.moveTo(xK + h * 0.45, y + h * 0.04);
      ctx.lineTo(xE - h * 0.2, y + h * 0.1);
      ctx.quadraticCurveTo(xE + h * 0.05, y + h * 0.5, xE - h * 0.2, y + h * 0.92);
      ctx.lineTo(xK + h * 0.45, y + h * 0.98);
      ctx.arc(xK + h * 0.45, y + h * 0.51, h * 0.47, Math.PI / 2, Math.PI * 1.5);
      ctx.closePath();
      g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#f2c5a3'); g.addColorStop(0.4, '#dca281'); g.addColorStop(1, '#93583f');
      ctx.fillStyle = g; ctx.fill();
      ctx.save(); ctx.clip();
      g = ctx.createLinearGradient(xK, 0, xE, 0);
      g.addColorStop(0, 'rgba(255,230,205,0.25)'); g.addColorStop(0.45, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(60,28,18,0.55)');
      ctx.fillStyle = g; ctx.fillRect(xK - h, y, xE - xK + 2 * h, h);
      ctx.restore();
      ctx.strokeStyle = 'rgba(80,38,25,0.65)'; ctx.lineWidth = 0.7; ctx.stroke();
      ctx.fillStyle = 'rgba(255,232,210,0.55)';
      ctx.beginPath(); ctx.ellipse(xK + h * 0.5, y + h * 0.36, h * 0.3, h * 0.18, 0, 0, TAU); ctx.fill();
      y += h;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-hw, yTop + tot, 2 * hw, m(0.008));
    ctx.restore();
  }
  // Cirio de D4 en px: base en (x,y), crece hacia -y. negro: fracción desde abajo en cera del color (0 blanco, 1 escolta).
  function cirioD4(ctx, o) {
    const { x, y, len, d, negro = 0, R, n = 3, kTop = 0.22, kBot = 0.3 } = o;
    const r = d / 2, ryT = r * kTop, ryB = r * kBot, ry = (yy) => r * (kBot + (kTop - kBot) * (-yy / len));
    const POS = [0, 0.28, 0.5, 0.82, 1];
    const BL = ['#86745b', '#fbf3e2', '#ebdfc4', '#a9967a', '#6f604c'];
    const NG = ['#0d0c0d', '#4d4541', '#2a2527', '#19161a', '#070607'];
    const cil = (st) => { const gr = ctx.createLinearGradient(-r, 0, r, 0); st.forEach((c, i) => gr.addColorStop(POS[i], c)); return gr; };
    ctx.save(); ctx.translate(x, y);
    const cuerpo = (y1, st) => {
      ctx.beginPath(); ctx.moveTo(-r, y1); ctx.lineTo(-r, 0); ctx.ellipse(0, 0, r, ryB, 0, Math.PI, 0, true);
      ctx.lineTo(r, y1); ctx.ellipse(0, y1, r, ry(y1), 0, 0, Math.PI, false); ctx.closePath();
      ctx.fillStyle = cil(st); ctx.fill();
    };
    const esc = negro >= 0.98;
    cuerpo(-len, esc ? NG : BL);
    ctx.save(); ctx.clip();
    const gl = ctx.createLinearGradient(0, -len, 0, -len + len * 0.14);
    gl.addColorStop(0, esc ? 'rgba(255,170,100,0.14)' : 'rgba(255,196,120,0.42)'); gl.addColorStop(1, 'rgba(255,190,120,0)');
    ctx.fillStyle = gl; ctx.fillRect(-r, -len - ryT, d, len * 0.16);
    ctx.restore();
    if (negro > 0.02 && !esc) {
      const yb = -len * negro; cuerpo(yb, NG);
      ctx.beginPath(); ctx.ellipse(0, yb, r, ry(yb), 0, 0, Math.PI, false);
      ctx.strokeStyle = 'rgba(255,245,225,0.4)'; ctx.lineWidth = 0.8; ctx.stroke();
    }
    if (negro > 0.02) {
      const yb = esc ? -len : -len * negro;
      const gr = ctx.createLinearGradient(0, yb, 0, 0);
      gr.addColorStop(0, 'rgba(255,200,150,0.55)'); gr.addColorStop(1, 'rgba(255,200,150,0.12)');
      ctx.strokeStyle = gr; ctx.lineWidth = Math.max(0.8, d * 0.06);
      ctx.beginPath(); ctx.moveTo(-r + d * 0.05, yb + 1); ctx.lineTo(-r + d * 0.05, -1); ctx.stroke();
      ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(r - d * 0.05, yb + 1); ctx.lineTo(r - d * 0.05, -1); ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.beginPath(); ctx.ellipse(0, -len, r, ryT, 0, 0, TAU); ctx.fillStyle = esc ? '#3b3436' : '#f4ead4'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, -len + ryT * 0.12, r * 0.74, ryT * 0.62, 0, 0, TAU);
    const gp = ctx.createRadialGradient(-r * 0.2, -len, 0, 0, -len, r * 0.8);
    if (esc) { gp.addColorStop(0, '#5a4e4a'); gp.addColorStop(1, '#151113'); } else { gp.addColorStop(0, '#fff8e6'); gp.addColorStop(1, '#d9c28f'); }
    ctx.fillStyle = gp; ctx.fill();
    const colGota = esc ? NG : BL;
    for (let i = 0; i < n; i++) {
      const xx = i === 0 ? r * 0.82 * (R() < 0.5 ? -1 : 1) : (R() * 1.4 - 0.7) * r;
      const gl2 = len * (0.04 + R() * 0.13), gw = d * (0.15 + R() * 0.06);
      const y0 = -len + ryT * Math.sqrt(Math.max(0, 1 - (xx / r) ** 2)) - 1, y1 = y0 + gl2;
      ctx.beginPath(); ctx.moveTo(xx - gw * 0.7, y0);
      ctx.bezierCurveTo(xx - gw * 0.55, y0 + gl2 * 0.4, xx - gw * 0.35, y1 - gw * 1.2, xx - gw * 0.5, y1 - gw * 0.3);
      ctx.arc(xx, y1 - gw * 0.3, gw * 0.55, Math.PI, 0, true);
      ctx.bezierCurveTo(xx + gw * 0.35, y1 - gw * 1.2, xx + gw * 0.55, y0 + gl2 * 0.4, xx + gw * 0.7, y0); ctx.closePath();
      ctx.fillStyle = cil(colGota); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.6; ctx.stroke();
      ctx.strokeStyle = esc ? 'rgba(255,220,190,0.22)' : 'rgba(255,252,240,0.6)'; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(xx - gw * 0.3, y0 + 2); ctx.lineTo(xx - gw * 0.2, y1 - gw * 0.4); ctx.stroke();
    }
    ctx.restore();
  }
  function llamaD4(ctx, x, y, h) {
    const w = h * 0.34;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    let g = ctx.createRadialGradient(x, y - h * 0.45, 0, x, y - h * 0.45, h * 2.8);
    g.addColorStop(0, 'rgba(255,190,100,0.42)'); g.addColorStop(0.35, 'rgba(255,150,60,0.13)'); g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - h * 0.45, h * 2.8, 0, TAU); ctx.fill();
    ctx.restore();
    const forma = (k) => { ctx.beginPath(); ctx.moveTo(x, y - h * k);
      ctx.bezierCurveTo(x + w * 0.35 * k, y - h * 0.62 * k, x + w * 0.62 * k, y - h * 0.25 * k, x + w * 0.5 * k, y - h * 0.04 * k);
      ctx.quadraticCurveTo(x, y + h * 0.12 * k, x - w * 0.5 * k, y - h * 0.04 * k);
      ctx.bezierCurveTo(x - w * 0.62 * k, y - h * 0.25 * k, x - w * 0.35 * k, y - h * 0.62 * k, x, y - h * k); ctx.closePath(); };
    forma(1);
    g = ctx.createRadialGradient(x, y - h * 0.22, 0, x, y - h * 0.3, h * 0.8);
    g.addColorStop(0, '#fffdf3'); g.addColorStop(0.35, '#ffeeb0'); g.addColorStop(0.7, '#ffb347'); g.addColorStop(1, 'rgba(225,105,30,0.85)');
    ctx.fillStyle = g; ctx.fill();
    forma(0.55); ctx.fillStyle = 'rgba(255,255,250,0.75)'; ctx.fill();
    ctx.fillStyle = 'rgba(80,110,255,0.55)'; ctx.beginPath(); ctx.ellipse(x, y - h * 0.02, w * 0.32, h * 0.07, 0, 0, TAU); ctx.fill();
  }
  function cruzGuiaD1(ctx, o, x0) {
    const g = geo(o), X = g.X, Y = g.Y, S = g.S;
    const yB = 0.10, yT = 2.80, yBar = 2.08, half = 0.75, w = 0.085, hw = w / 2;
    const ld = [-0.7, -0.7];
    const plataL = (ax, ay, bx, by) => { const gr = ctx.createLinearGradient(ax, ay, bx, by);
      gr.addColorStop(0, '#fff4df'); gr.addColorStop(0.45, '#c7c3bd'); gr.addColorStop(1, '#55514f'); return gr; };
    const plataR = (cx, cy, r) => { const gr = ctx.createRadialGradient(cx + ld[0] * r * 0.4, cy + ld[1] * r * 0.4, r * 0.05, cx, cy, r);
      gr.addColorStop(0, '#fff7e8'); gr.addColorStop(0.5, '#c6c2bc'); gr.addColorStop(1, '#4f4b49'); return gr; };
    const cx = X(x0), cy = Y(yBar);
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * TAU; if (Math.abs(Math.sin(2 * a)) < 0.4) continue;
      const len = S(i % 2 ? 0.21 : 0.32), bw = S(0.013);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(S(0.07), -bw); ctx.lineTo(len, 0); ctx.lineTo(S(0.07), bw); ctx.closePath();
      ctx.fillStyle = plataL(0, -bw, 0, bw); ctx.fill();
      ctx.strokeStyle = 'rgba(40,35,35,0.5)'; ctx.lineWidth = 0.5; ctx.stroke();
      ctx.restore();
    }
    const madera = (x, y, wd, ht, vertical) => {
      const gr = vertical ? ctx.createLinearGradient(x, 0, x + wd, 0) : ctx.createLinearGradient(0, y, 0, y + ht);
      gr.addColorStop(0, '#4c362a'); gr.addColorStop(0.3, '#2a1c16'); gr.addColorStop(1, '#0d0806');
      ctx.fillStyle = gr; ctx.fillRect(x, y, wd, ht);
    };
    const filete = (ax, ay, bx, by, wd) => {
      const len = Math.hypot(bx - ax, by - ay); ctx.save(); ctx.translate(ax, ay); ctx.rotate(Math.atan2(by - ay, bx - ax));
      ctx.fillStyle = plataL(0, -wd / 2, 0, wd / 2); ctx.fillRect(0, -wd / 2, len, wd);
      for (let t = 2; t < len - 2; t += 4.2) {
        ctx.fillStyle = 'rgba(35,30,30,0.55)'; ctx.fillRect(t, -wd * 0.05, 1.1, wd * 0.5);
        ctx.fillStyle = 'rgba(255,250,235,0.75)'; ctx.fillRect(t - 1.2, -wd * 0.42, 1, wd * 0.34);
      }
      ctx.restore();
    };
    const rombo = (px, py, sz) => { ctx.beginPath(); ctx.moveTo(px, py - sz); ctx.lineTo(px + sz * 0.7, py); ctx.lineTo(px, py + sz); ctx.lineTo(px - sz * 0.7, py); ctx.closePath();
      ctx.fillStyle = plataR(px, py, sz); ctx.fill(); ctx.strokeStyle = 'rgba(30,25,25,0.6)'; ctx.lineWidth = 0.5; ctx.stroke(); };
    const fw = S(0.016);
    madera(X(x0 - hw), Y(yT - 0.10), S(w), Y(yB + 0.10) - Y(yT - 0.10), true);
    filete(X(x0 - hw) + fw / 2, Y(yB + 0.10), X(x0 - hw) + fw / 2, Y(yT - 0.10), fw);
    filete(X(x0 + hw) - fw / 2, Y(yB + 0.10), X(x0 + hw) - fw / 2, Y(yT - 0.10), fw);
    madera(X(x0 - half + 0.10), Y(yBar + hw), S(2 * half - 0.20), S(w), false);
    filete(X(x0 - half + 0.10), Y(yBar + hw) + fw / 2, X(x0 + half - 0.10), Y(yBar + hw) + fw / 2, fw);
    filete(X(x0 - half + 0.10), Y(yBar - hw) - fw / 2, X(x0 + half - 0.10), Y(yBar - hw) - fw / 2, fw);
    for (let yy = yB + 0.32; yy < yBar - 0.15; yy += 0.34) rombo(X(x0), Y(yy), S(0.018));
    for (const xx of [-0.48, -0.26, 0.26, 0.48]) rombo(X(x0 + xx), Y(yBar), S(0.016));
    const cantonera = (px, py, ang) => {
      ctx.save(); ctx.translate(px, py); ctx.rotate(ang);
      const hwp = S(hw + 0.006);
      ctx.beginPath(); ctx.moveTo(-S(0.05), -hwp); ctx.quadraticCurveTo(S(0.0), -hwp, S(0.02), -hwp - S(0.006));
      ctx.lineTo(S(0.02), hwp + S(0.006)); ctx.quadraticCurveTo(S(0.0), hwp, -S(0.05), hwp); ctx.closePath();
      const l2 = [ld[0] * Math.cos(-ang) - ld[1] * Math.sin(-ang), ld[0] * Math.sin(-ang) + ld[1] * Math.cos(-ang)];
      ctx.fillStyle = plataL(l2[0] * hwp, l2[1] * hwp, -l2[0] * hwp, -l2[1] * hwp); ctx.fill();
      ctx.strokeStyle = 'rgba(30,25,25,0.65)'; ctx.lineWidth = 0.7; ctx.stroke();
      const lob = (ux, uy, r) => { const gx = ux + l2[0] * r * 0.4, gy = uy + l2[1] * r * 0.4;
        const gr = ctx.createRadialGradient(gx, gy, r * 0.05, ux, uy, r); gr.addColorStop(0, '#fff7e8'); gr.addColorStop(0.5, '#c6c2bc'); gr.addColorStop(1, '#4f4b49');
        ctx.beginPath(); ctx.arc(ux, uy, r, 0, TAU); ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = 'rgba(30,25,25,0.6)'; ctx.lineWidth = 0.6; ctx.stroke(); };
      lob(S(0.045), -hwp - S(0.012), S(0.026)); lob(S(0.045), hwp + S(0.012), S(0.026));
      ctx.beginPath(); ctx.moveTo(S(0.1), -S(0.016)); ctx.lineTo(S(0.15), 0); ctx.lineTo(S(0.1), S(0.016)); ctx.closePath();
      ctx.fillStyle = plataL(0, -S(0.016), 0, S(0.016)); ctx.fill(); ctx.strokeStyle = 'rgba(30,25,25,0.6)'; ctx.stroke();
      lob(S(0.07), 0, S(0.04));
      ctx.beginPath(); ctx.arc(S(0.07), 0, S(0.025), 0, TAU); ctx.strokeStyle = 'rgba(40,35,35,0.55)'; ctx.lineWidth = 0.8; ctx.stroke();
      ctx.restore();
    };
    cantonera(X(x0), Y(yT - 0.10), -Math.PI / 2);
    cantonera(X(x0 - half + 0.10), Y(yBar), Math.PI);
    cantonera(X(x0 + half - 0.10), Y(yBar), 0);
    ctx.beginPath(); ctx.moveTo(X(x0 - hw), Y(yB + 0.10)); ctx.lineTo(X(x0 + hw), Y(yB + 0.10));
    ctx.quadraticCurveTo(X(x0 + hw * 0.5), Y(yB + 0.03), X(x0 + hw * 0.2), Y(yB)); ctx.lineTo(X(x0 - hw * 0.2), Y(yB));
    ctx.quadraticCurveTo(X(x0 - hw * 0.5), Y(yB + 0.03), X(x0 - hw), Y(yB + 0.10)); ctx.closePath();
    ctx.fillStyle = plataL(X(x0 - hw), 0, X(x0 + hw), 0); ctx.fill(); ctx.strokeStyle = 'rgba(30,25,25,0.6)'; ctx.lineWidth = 0.7; ctx.stroke();
    rr(ctx, X(x0 - hw - 0.005), Y(yB + 0.112), S(w + 0.01), S(0.014), S(0.006));
    ctx.fillStyle = plataL(X(x0 - hw), 0, X(x0 + hw), 0); ctx.fill(); ctx.stroke();
    const iy = 2.40, iw = 0.22, ih = 0.078;
    rr(ctx, X(x0 - iw / 2), Y(iy + ih / 2), S(iw), S(ih), S(0.012));
    ctx.fillStyle = plataL(0, Y(iy + ih / 2), 0, Y(iy - ih / 2)); ctx.fill(); ctx.strokeStyle = 'rgba(30,25,25,0.7)'; ctx.lineWidth = 0.8; ctx.stroke();
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.arc(X(x0 + sx * (iw / 2 + 0.012)), Y(iy), S(0.022), 0, TAU); ctx.fillStyle = plataR(X(x0 + sx * (iw / 2 + 0.012)), Y(iy), S(0.022)); ctx.fill(); ctx.stroke(); }
    ctx.fillStyle = '#2a2224'; ctx.font = `bold ${Math.max(8, Math.round(S(0.056)))}px Georgia, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('INRI', X(x0), Y(iy) + 0.5);
    ctx.beginPath(); ctx.arc(cx, cy, S(0.062), 0, TAU); ctx.fillStyle = plataR(cx, cy, S(0.062)); ctx.fill();
    ctx.strokeStyle = 'rgba(30,25,25,0.7)'; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, S(0.042), 0, TAU); ctx.strokeStyle = 'rgba(40,35,35,0.55)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, S(0.02), 0, TAU); ctx.fillStyle = plataR(cx, cy, S(0.02)); ctx.fill(); ctx.stroke();
  }

  // --- cachés ---
  const cacheCuerpo = {};
  // Cuerpo del nazareno que gotea, sin brazos, con la luz de su cirio horneada. ls: lado del cuerpo respecto al cirio.
  function cuerpoCacheado(ls) {
    if (cacheCuerpo[ls]) return cacheCuerpo[ls];
    const Wc = 240, Hc = 500, { cv, x } = lienzoCache(Wc, Hc);
    const o = { cx: Wc / 2, gy: GYN, s: SN, L: -ls };
    nazarenoCuerpo(x, o); antifaz(x, o);
    const dx = Math.sin(BETA) * LC + 4;
    iluminar(x, Wc, Hc, Wc / 2 - ls * dx, 70, 40, 560, 'rgba(8,5,12,0.5)', 'rgba(255,170,80,0.2)');
    cacheCuerpo[ls] = cv; return cv;
  }
  let cacheCruz = null;
  const CRUZ_S = 155, CRUZ_W = 375, CRUZ_H = 500, CRUZ_X0 = -0.15;
  // Nazareno del Cachorro con la cruz de guía (D1), entero, con su luz horneada. El asta queda en x = CRUZ_W/2.
  function cruzCacheada() {
    if (cacheCruz) return cacheCruz;
    const { cv, x } = lienzoCache(CRUZ_W, CRUZ_H);
    const o = { cx: CRUZ_W / 2 - CRUZ_X0 * CRUZ_S, gy: GYN, s: CRUZ_S, L: -1 };
    const g = geo(o), luz = { x: -60, y: 140 };
    nazarenoCuerpo(x, o); antifaz(x, o); cruzGuiaD1(x, o, CRUZ_X0);
    const hw = g.S(0.0425), sx = g.X(CRUZ_X0);
    const pA = { x: sx, y: g.Y(1.34) }, pB = { x: sx, y: g.Y(1.07) };
    manga(x, { x: g.X(-0.24), y: g.Y(1.13) }, muneca(pA, 0, hw, 1, o.s), g.S(0.03), g.S(0.05), 0.25, luz);
    manga(x, { x: g.X(0.24), y: g.Y(1.0) }, muneca(pB, 0, hw, -1, o.s), g.S(0.035), g.S(0.052), 0.22, luz);
    puno(x, pA, 0, hw, 1, o.s); puno(x, pB, 0, hw, -1, o.s);
    iluminar(x, CRUZ_W, CRUZ_H, luz.x, luz.y, 60, 620, 'rgba(14,8,14,0.45)', 'rgba(255,185,110,0.16)');
    cacheCruz = cv; return cv;
  }

  // ---------- Nazareno (fase de cruz de guía y nazareno que gotea) ----------
  function dibujarNazareno(c, e, fl) {
    const T = e.tramo, ry = e.rimY, cir = e.cirio, W = e.W;
    if (T.tipo === 'cruz' && e.estado === 'jugando') { // cruz de guía: sin faroles ni fiscal (Manuel)
      const ax = clamp(cir.x, 125, W - 125);
      c.drawImage(cruzCacheada(), ax - CRUZ_W / 2, 0, CRUZ_W, CRUZ_H);
      return;
    }
    // Una sola pose: echando cera. El cirio pivota en su boca (donde la lógica forma la gota) y baja hacia el cuerpo.
    const ls = lado >= 0 ? 1 : -1;
    const beta = BETA + Math.abs(incl) * 2;
    const a = -lado * beta, L = LC, d = 20, hw = d / 2;
    const bx = cir.x + lado * (Math.sin(BETA) * L + 4);
    c.drawImage(cuerpoCacheado(ls), bx - 120, 0, 240, 500);
    const sa = Math.sin(a), ca = Math.cos(a);
    const P = (t) => ({ x: cir.x - sa * t, y: ry + ca * t });
    c.save(); c.translate(cir.x, ry); c.rotate(a);
    cirioD4(c, { x: 0, y: L, len: L, d, negro: clamp(fracVis, 0, 1), R: generador(77), n: 3 });
    c.restore();
    const g = geo({ cx: bx, gy: GYN, s: SN }), luz = { x: cir.x, y: ry };
    const pS = P(195), pB = P(246);
    // (integración v2) brazos que salen del pecho, por la abertura de la capa (antes eran tubos sueltos):
    // la mano de la base con el brazo de fuera, la de apoyo (por debajo, palma arriba) con el del lado de la calle
    manga(c, { x: bx + ls * 0.07 * SN, y: g.Y(1.22) }, muneca(pB, a, hw, -ls, SN), 0.05 * SN, 0.05 * SN, 0.25, luz);
    manga(c, { x: bx - ls * 0.1 * SN, y: g.Y(1.3) }, muneca(pS, a, hw, ls, SN), 0.05 * SN, 0.05 * SN, 0.25, luz);
    puno(c, pB, a, hw, -ls, SN);
    puno(c, pS, a, hw, ls, SN);
    // pábilo y llama (siempre vertical)
    c.strokeStyle = '#1a1414'; c.lineWidth = 1.6; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cir.x, ry); c.lineTo(cir.x + Math.sin(llama * 3) * 0.6, ry - 6); c.stroke();
    // la llama se tumba hacia donde sopla el viento (cizalla), y tiembla más en los golpes
    const av = Math.abs(vVis), tiembla = av > 0.05 ? Math.sin(llama * 23) * 0.12 * av : 0;
    c.save(); c.translate(cir.x - cir.vx * 0.01, ry - 3); c.transform(1, 0, -(vVis * 1.1 + tiembla), 1, 0, 0);
    llamaD4(c, 0, 0, 28 * fl * (1 - 0.18 * av));
    c.restore();
  }

  // ---------- Mano y bola ----------
  // (2026-12-30, D3 aprobado por Manuel: «mucho mejor») Dos manos de niño en cuenco, por debajo de la bola.
  // Dedo orgánico: tubo curvo que se estrecha; una=±1 dibuja la uña en ese canto.
  function dedoOrg(ctx, P0, C, P1, w0, w1, una) {
    const N = 12, Lp = [], Rp = [], cen = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t;
      const x = u * u * P0[0] + 2 * u * t * C[0] + t * t * P1[0], y = u * u * P0[1] + 2 * u * t * C[1] + t * t * P1[1];
      const dx = 2 * u * (C[0] - P0[0]) + 2 * t * (P1[0] - C[0]), dy = 2 * u * (C[1] - P0[1]) + 2 * t * (P1[1] - C[1]);
      const l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, w = (w0 + (w1 - w0) * t) / 2;
      Lp.push([x + nx * w, y + ny * w]); Rp.push([x - nx * w, y - ny * w]); cen.push({ x, y, nx, ny, dx: dx / l, dy: dy / l, w });
    }
    const e = cen[N], path = new Path2D();
    path.moveTo(Lp[0][0], Lp[0][1]); for (const q of Lp) path.lineTo(q[0], q[1]);
    path.arc(e.x, e.y, e.w, Math.atan2(e.ny, e.nx), Math.atan2(-e.ny, -e.nx), true);
    for (let i = N; i >= 0; i--) path.lineTo(Rp[i][0], Rp[i][1]);
    path.closePath();
    ctx.fillStyle = '#e3aa86'; ctx.fill(path);
    ctx.save(); ctx.clip(path); ctx.lineCap = 'round';
    const lado2 = (k, col, lw) => { ctx.beginPath(); cen.forEach((c2, i) => { const x = c2.x + c2.nx * c2.w * k, y = c2.y + c2.ny * c2.w * k; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke(); };
    const sgn = (cen[N >> 1].nx * -0.7 + cen[N >> 1].ny * -0.7) > 0 ? 1 : -1;
    lado2(sgn * 0.45, 'rgba(255,228,204,0.55)', w0 * 0.35);
    lado2(-sgn * 0.95, 'rgba(120,58,38,0.5)', w0 * 0.35);
    if (una) {
      const c2 = cen[N - 2];
      ctx.translate(c2.x + c2.nx * c2.w * 0.3 * una, c2.y + c2.ny * c2.w * 0.3 * una); ctx.rotate(Math.atan2(c2.dy, c2.dx));
      ctx.beginPath(); ctx.ellipse(0, 0, c2.w * 0.55, c2.w * 0.38, 0, 0, PI2); ctx.fillStyle = '#f3d6c8'; ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(105,50,34,0.32)'; ctx.lineWidth = 0.8; ctx.stroke(path);
  }
  // fase 'detras': antebrazos con manga, dedos y palmas (bajo la bola); 'delante': pulgares que abrazan los lados.
  // Coordenadas locales de una mano izquierda; la derecha es su espejo. hs: escala de la mano (no crece con la bola).
  function manosCuenco(c, x, yb, r, hs, yFondo, fase, W) {
    const Rb = r / hs, off = Math.max(0, Rb - 30) * 0.5, y1 = (yFondo - yb) / hs + 6;
    const ext = hs * (78 + off); // lo que sobresale una mano (palma y pulgar) hacia fuera desde el centro de la bola
    for (const sx of [1, -1]) {
      // en los bordes, la mano de ese lado se recoge bajo la bola lo justo para verse entera (la bola no se mueve)
      const recoge = sx > 0 ? Math.max(0, ext + 4 - x) : -Math.max(0, x + ext + 4 - W);
      c.save(); c.translate(x + recoge, yb); c.scale(sx * hs, hs); c.translate(-off, 0);
      if (fase === 'detras') {
        c.beginPath(); c.moveTo(-34, 74); c.lineTo(-64, 67); c.lineTo(-112, y1); c.lineTo(-58, y1); c.closePath();
        let g = c.createLinearGradient(-110, 0, -34, 0); g.addColorStop(0, '#a56a4e'); g.addColorStop(0.5, '#dca07e'); g.addColorStop(1, '#b97c5e');
        c.fillStyle = g; c.fill();
        c.beginPath(); c.moveTo(-40, 104); c.quadraticCurveTo(-62, 92, -82, 98); c.lineTo(-130, y1); c.lineTo(-48, y1); c.closePath();
        g = c.createLinearGradient(-130, 0, -40, 0); g.addColorStop(0, '#1b2434'); g.addColorStop(0.55, '#33435e'); g.addColorStop(1, '#202b3e');
        c.fillStyle = g; c.fill();
        c.strokeStyle = 'rgba(255,200,130,.25)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(-40, 104); c.quadraticCurveTo(-62, 92, -82, 98); c.stroke();
        for (const [x0, y0, w, L] of [[-52, -6, 15, 32], [-41, -11, 16, 36], [-29, -12, 15, 34], [-18, -10, 13, 27]])
          dedoOrg(c, [x0, y0 + 6], [x0 - 7, y0 - L * 0.55], [x0 + 9, y0 - L * 0.8], w, w * 0.88, 0);
        c.beginPath(); c.moveTo(-5, 6); c.bezierCurveTo(-3, 40, -14, 62, -34, 74); c.lineTo(-64, 67);
        c.bezierCurveTo(-75, 46, -72, 14, -59, -5); c.bezierCurveTo(-45, -16, -21, -14, -5, 6); c.closePath();
        g = c.createRadialGradient(-46, 16, 4, -38, 30, 60); g.addColorStop(0, '#f6d0b2'); g.addColorStop(0.6, '#dea380'); g.addColorStop(1, '#a96d50');
        c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(110,55,38,0.3)'; c.lineWidth = 1; c.stroke();
        c.strokeStyle = 'rgba(135,72,52,0.22)';
        c.beginPath(); c.moveTo(-56, 6); c.quadraticCurveTo(-58, 40, -44, 64); c.stroke();
        c.beginPath(); c.moveTo(-54, 2); c.quadraticCurveTo(-32, 6, -12, 2); c.stroke();
      } else {
        const base = [-62, 22], tx0 = -Rb * 0.9 + off, ty0 = -Rb * 0.55;
        let dx = tx0 - base[0], dy = ty0 - base[1]; const dist = Math.hypot(dx, dy), Lm = 46;
        if (dist > Lm) { dx *= Lm / dist; dy *= Lm / dist; }
        dedoOrg(c, base, [base[0] + dx * 0.5 - 12, base[1] + dy * 0.5 - 4], [base[0] + dx, base[1] + dy], 20, 15, sx > 0 ? -1 : 1);
      }
      c.restore();
    }
  }
  function dibujarManoYBola(c, e) {
    const sh = shakeMano > 0 ? Math.sin(llama * 90) * 2 * shakeMano : 0;
    const x = e.mano.x + sh, y = e.bolaY, r = e.mano.r, yFondo = e.H + (e.oy || 0) + 5;
    const hs = 0.72, yb = y + r * 0.75;   // la bola (hitbox de la lógica) descansa en el lecho de las palmas
    manosCuenco(c, x, yb, r, hs, yFondo, 'detras', e.W);
    c.fillStyle = 'rgba(60,25,15,.35)';
    c.beginPath(); c.ellipse(x + 2, yb + 1, r * 0.75, r * 0.22, 0, 0, PI2); c.fill();
    const k = clamp(tSquash / 0.12, 0, 1), sq = k < 1 ? Math.sin(k * Math.PI) * squashAmp : 0;
    c.save(); c.translate(x, y + r); c.scale(1 + sq * 0.9, 1 - sq * 0.75); c.translate(-x, -(y + r));
    dibujarBola(c, x, y, r, giro);
    c.restore();
    manosCuenco(c, x, yb, r, hs, yFondo, 'delante', e.W);
  }

  // Bola de la semana en sección (canvas 240x240 limpio): núcleo de albal arrugado y capas de fuera a dentro.
  // datos = { capas:[{tipo,hermandad,color,n,rInterior,rExterior}], nucleo:{r,color}, rTotal, cm, partidas, inicio, diasRestantes }
  // Bola de la semana: SIN CAMBIOS por decisión de Manuel (2026-12-30). Usa la textura de albal antigua (texAlbal).
  function dibujarBolaSemana(c, datos) {
    const cx = 120, cy = 104, R = 90, capasD = (datos && datos.capas) || [];
    c.save();
    c.fillStyle = 'rgba(0,0,0,.35)';
    c.beginPath(); c.ellipse(cx, cy + R * 0.97, R * 0.78, R * 0.1, 0, 0, PI2); c.fill();
    c.translate(cx, cy);
    c.beginPath(); c.arc(0, 0, R, 0, PI2); c.clip();
    if (!capasD.length) {
      c.drawImage(texAlbal, -R, -R, R * 2, R * 2);
    } else {
      const rn = datos.nucleo ? datos.nucleo.r : 16, rt = Math.max(datos.rTotal, rn + 1);
      const core = clamp(rn / rt, 0.2, 0.34);                  // el albal siempre se ve
      const minG = 0.045;                                       // grosor mínimo visible de cada capa
      const pesos = capasD.map((l) => Math.max((l.rExterior - l.rInterior) / rt, minG) * (l.tipo === 'color' ? 1.35 : 1));
      const tot = pesos.reduce((s, v) => s + v, 0);
      const rad = []; let acum = core;
      for (const w of pesos) { acum += (1 - core) * w / tot; rad.push(acum); }
      c.fillStyle = '#b8bcc2'; c.fillRect(-R, -R, R * 2, R * 2);
      for (let i = capasD.length - 1; i >= 0; i--) {
        const l = capasD[i], r1 = R * rad[i], r0 = R * (i ? rad[i - 1] : core);
        const osc = oscuro(l.color), color = l.tipo === 'color';
        let g = c.createRadialGradient(0, 0, r0, 0, 0, r1);   // cera translúcida: más clara por dentro
        g.addColorStop(0, osc ? tono(l.color, 0.12) : tono(l.color, 0.1)); g.addColorStop(1, osc ? tono(l.color, -0.1) : tono(l.color, -0.12));
        c.fillStyle = g; c.beginPath(); c.arc(0, 0, r1, 0, PI2); c.fill();
        c.strokeStyle = 'rgba(40,20,10,.55)'; c.lineWidth = 1.2;       // borde fino
        c.beginPath(); c.arc(0, 0, r1 - 0.6, 0, PI2); c.stroke();
        c.strokeStyle = osc ? 'rgba(243,230,200,.95)' : 'rgba(255,255,255,.7)'; c.lineWidth = color ? 2 : 1.1; // cresta de luz
        c.beginPath(); c.arc(0, 0, r1 - 2.2, 0, PI2); c.stroke();
        if (color) { c.strokeStyle = 'rgba(242,212,138,.9)'; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, r1 - 0.2, 0, PI2); c.stroke(); }
      }
      c.save(); c.beginPath(); c.arc(0, 0, R * core, 0, PI2); c.clip();
      c.drawImage(texAlbal, -R * core, -R * core, R * core * 2, R * core * 2); c.restore();
      c.strokeStyle = 'rgba(60,64,72,.9)'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, R * core, 0, PI2); c.stroke();
    }
    sombreadoEsfera(c, R, -0.4);
    c.restore();
    c.save(); c.translate(cx, cy);
    c.strokeStyle = '#d4a64a'; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, R + 1, 0, PI2); c.stroke();
    c.strokeStyle = 'rgba(255,240,200,.7)'; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, R - 2, 0, PI2); c.stroke();
    c.restore();
    if (!capasD.length) { // estado vacío
      c.save(); rr(c, 14, 202, 212, 34, 10); c.fillStyle = 'rgba(26,15,36,.9)'; c.fill();
      c.strokeStyle = '#d4a64a'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#f6eedd'; c.font = '13px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
      c.fillText('Llega al paso para añadir', 120, 217); c.fillText('tu primera capa', 120, 231);
      c.restore();
    }
  }

  // Arranque: textura y regueros iniciales (pantalla de inicio)
  texturaAlbal(); prepararTexAlbal();

  window.Arte = { dibujar, efecto, paso, dibujarBola, dibujarBolaSemana };
})();
