// La bola de cera — minijuego de espera del Pasaporte Cofrade (v2 · M1: refactor sin cambio de jugabilidad).
// Un nazareno mueve el cirio arriba y gotea cera; abajo, una mano con una bola
// de papel albal tiene que coger las gotas. Cada gota pinta la bola y la hace crecer.
//
// Reparto de ficheros:
//  - logica.js : simulación pura (sin DOM ni Math.random; reproducible en servidor). Reglas y CONFIG.
//  - arte.js   : capa visual (Arte.dibujar / Arte.efecto / Arte.paso), con su propio azar.
//  - bola.js   : este fichero. Entrada, bucle, sonido, DOM, eventos y API pública.
//
// Pruebas: con ?pruebas=1 en la URL se exponen window.Bola.avanzar, .actuar, .mano, .gotas y .sim.
// En producción NO existen (solo id, version, CONFIG, empezar, estado, resumen).
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const L = window.BolaLogica;
  const ID = 'bola', VERSION = 3.8;
  const PRUEBAS = false;   // versión publicada: nunca hay modo de pruebas (antitrampas R1)
  const CONFIG = L.CONFIG;
  const W = L.W, HL = L.H, PASO = L.PASO;

  function semillaNueva() {
    try { return crypto.getRandomValues(new Uint32Array(1))[0]; } catch { return (Math.floor(performance.now() * 1000) ^ 0x5bd1e995) >>> 0; }
  }

  // ---------- Almacenamiento local (día de Sevilla, no UTC) ----------
  function hoy() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch { return new Date().toISOString().slice(0, 10); }
  }
  function leerMejor() { try { const d = JSON.parse(localStorage.getItem('bola.mejor') || '{}'); return d.dia === hoy() ? d.puntos : 0; } catch { return 0; } }
  function guardarMejor(p) { try { localStorage.setItem('bola.mejor', JSON.stringify({ dia: hoy(), puntos: p })); } catch {} }

  // ---------- M6: hermandad elegida y bola de la semana (solo en este dispositivo; solo estética) ----------
  // Nada de esto entra en la simulación, la puntuación ni el sello: la hermandad viaja a la lógica como dato del
  // intento y la bola de la semana solo se guarda y se dibuja.
  const hermandadesActivas = () => Object.keys(L.HERMANDADES).map((k) => L.HERMANDADES[k]);
  function leerHermandad() {
    let id = null;
    try { id = localStorage.getItem('bola.hermandad'); } catch {}
    return Object.prototype.hasOwnProperty.call(L.HERMANDADES, id) ? id : L.HERMANDAD_DEFECTO;   // antitrampas R4
  }
  function guardarHermandad(id) { try { localStorage.setItem('bola.hermandad', id); } catch {} }
  let hermandadElegida = leerHermandad();

  // Días enteros entre dos fechas 'AAAA-MM-DD' (aritmética UTC sobre el texto: sin zona horaria)
  function diasEntre(a, b) {
    const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
    return Math.round(p(b) - p(a));
  }
  const DIAS_CICLO = 7, MAX_CAPAS = 80;
  // Formato guardado: { inicio:'AAAA-MM-DD' (Sevilla), capas:[{ tipo:'blanca'|'color', hermandad, color, n }], partidas }
  function leerSemana() {
    const vacia = { inicio: hoy(), capas: [], partidas: 0 };
    try {
      const d = JSON.parse(localStorage.getItem('bola.semana') || 'null');
      if (!d || !Array.isArray(d.capas) || typeof d.inicio !== 'string') return vacia;
      const dias = diasEntre(d.inicio, hoy());
      return dias >= 0 && dias < DIAS_CICLO ? d : vacia;      // pasados 7 días, empieza una bola nueva
    } catch { return vacia; }
  }
  function guardarSemana(d) { try { localStorage.setItem('bola.semana', JSON.stringify(d)); } catch {} }
  // Cada partida que llega al paso añade dos capas: una blanca y una del color de la hermandad, proporcionales
  // a las gotas cogidas de cada tipo.
  function anadirCapasSemana(s) {
    const d = leerSemana(), h = s.hermandadDatos;
    const blancas = s.cogidas - s.cogidasColor;
    if (blancas > 0) d.capas.push({ tipo: 'blanca', hermandad: h.id, color: '#f3e6c8', n: blancas });
    if (s.cogidasColor > 0) d.capas.push({ tipo: 'color', hermandad: h.id, color: h.color, n: s.cogidasColor });
    if (d.capas.length > MAX_CAPAS) d.capas.splice(0, d.capas.length - MAX_CAPAS);
    d.partidas++;
    guardarSemana(d);
  }

  // ---------- Sonido (WebAudio, sin ficheros) ----------
  let audio;
  function sonido(tipo) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();   // iPhone: tras bloquear pantalla o cambiar de app
      const t = audio.currentTime;
      const nota = (f1, f2, dur, vol, forma = 'sine', ini = 0) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = forma;
        o.frequency.setValueAtTime(f1, t + ini);
        o.frequency.exponentialRampToValueAtTime(f2, t + ini + dur);
        g.gain.setValueAtTime(0.0001, t + ini);
        g.gain.exponentialRampToValueAtTime(vol, t + ini + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + ini + dur);
        o.connect(g).connect(audio.destination);
        o.start(t + ini); o.stop(t + ini + dur + 0.02);
      };
      if (tipo === 'coge') nota(880, 520, 0.12, 0.12);
      else if (tipo === 'chorreon') { nota(620, 300, 0.2, 0.16); nota(1240, 900, 0.15, 0.05, 'sine', 0.03); }
      else if (tipo === 'suelo') nota(180, 60, 0.22, 0.14, 'triangle');
      else if (tipo === 'tramo') { nota(1320, 1310, 0.5, 0.06); nota(1760, 1750, 0.6, 0.05, 'sine', 0.12); }
      else if (tipo === 'llamador') { nota(150, 110, 0.14, 0.2, 'triangle'); nota(150, 110, 0.14, 0.2, 'triangle', 0.22); nota(1500, 1480, 0.4, 0.04, 'sine', 0.1); }
      // campanilla de la cera de color, propia de cada tipo: semicontera sutil, contera media, escolta más fuerte
      else if (tipo === 'semicontera') { nota(1568, 1560, 0.35, 0.04); }
      else if (tipo === 'contera') { nota(1760, 1750, 0.45, 0.07); nota(2093, 2085, 0.4, 0.04, 'sine', 0.09); }
      else if (tipo === 'escolta') { nota(1760, 1750, 0.55, 0.11); nota(2349, 2340, 0.5, 0.08, 'sine', 0.08); nota(2637, 2630, 0.5, 0.05, 'sine', 0.16); }
      else if (tipo === 'fin') { nota(392, 380, 0.5, 0.1, 'triangle'); nota(294, 290, 0.8, 0.1, 'triangle', 0.3); }
    } catch {}
  }

  // ---------- Eventos hacia la app (contrato provisional: docs/arquitectura-agentes.md §3.3) ----------
  // Mensaje { origen:'juego', juego, version, tipo, datos }. Sale por CustomEvent 'bola' en window y por
  // postMessage al padre SOLO con el origen de esta página (nunca '*'). Si el origen es opaco ('null'), no se envía.
  function emitir(tipo, datos) {
    const msg = { origen: 'juego', juego: ID, version: VERSION, tipo, datos };
    try { window.dispatchEvent(new CustomEvent('bola', { detail: msg })); } catch {}
    try {
      if (window.parent !== window && location.origin && location.origin !== 'null') window.parent.postMessage(msg, location.origin);
    } catch {}
  }

  // ---------- Estado de la interfaz ----------
  const cv = $('juego'), ctx = cv.getContext('2d');
  let escala = 1, ox = 0, oy = 0;
  let mejorHoy = 0;
  let sim = nuevaSim(semillaNueva(), false);   // pantalla de inicio: solo se mueve el cirio de adorno

  function nuevaSim(semilla, jugando, meta) {
    const s = L.crear({ semilla, config: CONFIG, jugando, intentoId: meta && meta.intentoId, hermandad: meta && meta.hermandad });
    s.alEvento = alEvento;
    return s;
  }

  // La lógica avisa; aquí se decide qué suena, qué se ve y qué se escribe.
  function alEvento(nombre, d) {
    if (nombre === 'coge') {
      $('puntos').textContent = sim.puntos;
      Arte.efecto('coge', d);
      if (d.racha > 0 && d.racha % 10 === 0) aviso(`¡${d.racha} seguidas!`);
      sonido(d.chorreon ? 'chorreon' : 'coge');
      if (d.esColor) sonido(d.tipo);   // campanilla propia según el tramo de color
    } else if (nombre === 'evento') {
      emitir('evento', d);             // para que el servidor lo contraste con registro.eventos
      if (d.fase === 'aviso') { aviso(d.aviso); sonido('llamador'); }
      else if (d.fase === 'fin' && d.aviso) aviso(d.aviso);
    } else if (nombre === 'objetivo') {
      emitir('objetivo', d);           // informativo: el servidor lo recalcula
    } else if (nombre === 'suelo') {
      Arte.efecto('suelo', d);
      sonido('suelo');
      pintarVidas();
      if (navigator.vibrate) try { navigator.vibrate(30); } catch {}
    } else if (nombre === 'fase') {
      Arte.efecto('tramo', d.info);          // el arte recibe tipo de cirio, color y túnica de la hermandad
      aviso(d.nombre);
      sonido(d.tipo === 'blanco' ? 'tramo' : 'llamador');
    } else if (nombre === 'fin') {
      terminar();
    }
  }

  let avisoT;
  function aviso(txt) {
    const a = $('aviso'); a.textContent = txt; a.classList.add('visible');
    clearTimeout(avisoT); avisoT = setTimeout(() => a.classList.remove('visible'), 1400);
  }

  function pintarVidas() {
    const v = $('vidas'); v.innerHTML = '';
    for (let i = 0; i < CONFIG.fallosMax; i++) {
      const e = document.createElement('i');
      if (i < sim.fallos) e.className = 'perdida';
      v.appendChild(e);
    }
  }

  // ---------- Dibujo: la lógica ya tiene el estado; el arte lo lee y lo pinta ----------
  // Mundo lógico fijo W x HL. Se escala solo el dibujo; lo que sobra se centra (ox, oy) y el arte rellena el fondo.
  function ajustar() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = cv.getBoundingClientRect();
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    escala = Math.min(r.width / W, r.height / HL);
    ox = (r.width / escala - W) / 2;
    oy = (r.height / escala - HL) / 2;
    ctx.setTransform(dpr * escala, 0, 0, dpr * escala, 0, 0);
  }
  window.addEventListener('resize', ajustar);

  function vista() {
    const s = sim;
    return {
      estado: s.estado, W, H: HL, ox, oy: Math.max(0, oy), rimY: s.geo.rimY, bolaY: s.geo.bolaY, sueloY: s.geo.sueloY,
      gravedad: CONFIG.gravedad, cirio: s.cirio, mano: s.mano, gotas: s.gotas, formando: s.formando, labio: s.labio(),
      tramo: s.infoTramo(), racha: s.racha, mult: s.multiplicador(),
      viento: s.viento || 0, evento: s.evento || null,   // para que arte dibuje el viento (solo lectura)
    };
  }
  function dibujar() { Arte.dibujar(ctx, vista()); }
  function paso() { sim.paso(); Arte.paso(PASO, vista()); }

  // ---------- Bucle ----------
  let ultimo = 0, acumulado = 0, rafId = null, ultimoDibujo = 0;
  let pausado = false;   // pausa del jugador (botón o Esc): la simulación no avanza
  const activo = () => sim.estado === 'jugando' && !pausado;
  function bucle(t) {
    rafId = requestAnimationFrame(bucle);
    if (pausado) {   // escena congelada detrás de la tarjeta; se repinta a ~10 fps y no se acumula tiempo
      if (t - ultimoDibujo >= 100) { dibujar(); ultimoDibujo = t; }
      ultimo = 0; acumulado = 0; return;
    }
    // inicio y fin: la tarjeta tapa la escena; basta con ~10 fps para ahorrar batería
    if (sim.estado !== 'jugando' && t - ultimoDibujo < 100) return;
    if (!ultimo) ultimo = t;
    acumulado += Math.min(0.1, (t - ultimo) / 1000); ultimo = t;
    while (acumulado >= PASO) { paso(); acumulado -= PASO; }
    dibujar(); ultimoDibujo = t;
  }
  document.addEventListener('visibilitychange', () => {
    // las pausas quedan en el registro (paso de simulación + reloj) para que el servidor las contraste
    if (sim.estado === 'jugando') sim.registrarPausa(Math.round(performance.now()));
    if (document.hidden) { cancelAnimationFrame(rafId); rafId = null; }
    else if (!rafId) { ultimo = 0; rafId = requestAnimationFrame(bucle); }
    // iPhone: al volver, reactivar el sonido (Safari lo suspende al bloquear o cambiar de app)
    if (!document.hidden && audio && audio.state === 'suspended') { try { audio.resume(); } catch {} }
  });
  // iPhone: cualquier toque vuelve a desbloquear el sonido si Safari lo había suspendido
  document.addEventListener('pointerdown', () => { if (audio && audio.state === 'suspended') { try { audio.resume(); } catch {} } }, true);
  // iPhone: deslizar desde el borde de la pantalla hace «atrás» en Safari y se perdía la partida.
  // Margen muerto de 20 px a cada lado mientras se juega (sin bloquear botones ni el selector).
  document.addEventListener('touchstart', (e) => {
    if (sim.estado !== 'jugando' || !e.touches || !e.touches.length) return;
    if (e.target && e.target.closest && e.target.closest('button, select, a, input')) return;
    const x = e.touches[0].clientX;
    if (x < 20 || x > window.innerWidth - 20) e.preventDefault();
  }, { passive: false });

  // ---------- Control: arrastrar el dedo (relativo) o teclado ----------
  let arrastre = null;
  const xLogica = (e) => (e.clientX - cv.getBoundingClientRect().left) / escala - ox;
  cv.addEventListener('pointerdown', (e) => {
    if (!activo()) return;
    cv.setPointerCapture(e.pointerId);
    arrastre = { id: e.pointerId, desfase: sim.mano.x - xLogica(e) };
  });
  cv.addEventListener('pointermove', (e) => {
    if (!activo()) return;
    if (arrastre && arrastre.id === e.pointerId) sim.fijarObjetivo(xLogica(e) + arrastre.desfase);
    else if (e.pointerType === 'mouse') sim.fijarObjetivo(xLogica(e));
  });
  const soltar = (e) => { if (arrastre && arrastre.id === e.pointerId) arrastre = null; };
  cv.addEventListener('pointerup', soltar);
  cv.addEventListener('pointercancel', soltar);
  const teclas = {};
  window.addEventListener('keydown', (e) => {
    teclas[e.key] = true;
    if (e.key === 'Escape' && sim.estado === 'jugando') { if (pausado) seguir(); else pausar(); }
  });
  window.addEventListener('keyup', (e) => { teclas[e.key] = false; });
  setInterval(() => {
    if (!activo()) return;
    if (teclas.ArrowLeft) sim.fijarObjetivo(sim.mano.x - 40);
    if (teclas.ArrowRight) sim.fijarObjetivo(sim.mano.x + 40);
  }, 16);

  // ---------- Partida ----------
  // empezar({ semilla, contexto }): la semilla (uint32) la da quien llama; si falta, se genera una y se anota.
  // contexto = { intentoId, hermandad } lo pone la app; el juego solo lo copia a los eventos.
  function empezar(opc) {
    opc = (opc && typeof opc === 'object' && !(opc instanceof Event)) ? opc : {};
    const semilla = opc.semilla != null ? (Number(opc.semilla) >>> 0) : semillaNueva();
    const ctxApp = opc.contexto || {};
    // la app manda si trae hermandad en el contexto; si no, la elegida en la tarjeta de inicio
    const herm = ctxApp.hermandad != null ? ctxApp.hermandad : (ctxApp.cofradiaId != null ? ctxApp.cofradiaId : hermandadElegida);
    sim = nuevaSim(semilla, true, { intentoId: ctxApp.intentoId, hermandad: herm });
    pausado = false; $('capaPausa').classList.remove('visible'); $('btnPausa').hidden = false;
    Arte.efecto('nueva', {});
    $('puntos').textContent = 0; pintarVidas();
    $('capaInicio').classList.remove('visible'); $('capaFin').classList.remove('visible'); $('capaSemana').classList.remove('visible');
    aviso(sim.infoTramo().nombre);   // «Cruz de guía»: unos segundos sin gotas
    sonido('llamador');
    emitir('inicio', { juego: ID, version: VERSION, intentoId: sim.intentoId, semilla, pasoHz: L.PASOHZ, W, H: HL, hermandad: sim.hermandad });
  }

  function resumen() { return Object.assign({ juego: ID, version: VERSION }, sim.resumen()); }

  // ---------- Pausa, empezar de nuevo y salir al inicio (2026-12-30) ----------
  // Las pausas quedan en el registro (como al cambiar de pestaña) para que el servidor las contraste.
  function pausar() {
    if (!activo()) return;
    pausado = true; arrastre = null; sim.registrarPausa(Math.round(performance.now()));
    $('btnPausa').hidden = true; $('capaPausa').classList.add('visible');
  }
  function seguir() {
    if (!pausado) return;
    pausado = false; sim.registrarPausa(Math.round(performance.now()));
    $('capaPausa').classList.remove('visible'); $('btnPausa').hidden = false;
  }
  function salir() {   // abandona la partida (no cuenta ni guarda nada) y vuelve a la tarjeta de inicio
    emitir('abandono', { intentoId: sim.intentoId });
    pausado = false; sim = nuevaSim(semillaNueva(), false);
    $('capaPausa').classList.remove('visible'); $('btnPausa').hidden = true;
    $('puntos').textContent = 0; pintarVidas();
    $('capaInicio').classList.add('visible');
  }
  $('btnPausa').onclick = pausar;
  $('btnSeguir').onclick = seguir;
  $('btnReiniciar').onclick = () => { emitir('abandono', { intentoId: sim.intentoId }); empezar(); };
  $('btnSalir').onclick = salir;

  function terminar() {
    $('btnPausa').hidden = true;
    sonido(sim.motivoFin === 'paso' ? 'llamador' : 'fin');
    Arte.efecto('fin', { motivo: sim.motivoFin });
    const nuevo = sim.puntos > mejorHoy;
    if (nuevo) { mejorHoy = sim.puntos; guardarMejor(sim.puntos); $('mejor').textContent = sim.puntos; }
    const cm = (sim.mano.r * 2 / 10.6).toFixed(1).replace('.', ',');
    $('finBola').textContent = (sim.motivoFin === 'paso' ? 'Llegó el paso · ' : '') +
      `${sim.cogidas} gotas (${sim.cogidasColor} de color) · bola de ${cm} cm · mejor racha ${sim.mejorRacha}`;
    $('finPuntos').textContent = sim.puntos;
    $('finMejor').textContent = nuevo ? '¡Mejor bola de hoy!' : `Mejor de hoy: ${mejorHoy}`;
    $('finSello').hidden = !sim.objetivoLogrado;               // el servidor lo recalcula; aquí solo se celebra
    if (sim.motivoFin === 'paso') anadirCapasSemana(sim);      // solo estética: no cambia puntos ni sello
    const cf = $('cvFin').getContext('2d');
    cf.clearRect(0, 0, 240, 240);
    Arte.dibujarBola(cf, 120, 120, 40 + (sim.mano.r - CONFIG.radioInicial) * 1.6);
    setTimeout(() => $('capaFin').classList.add('visible'), 500);
    emitir('fin', resumen());
  }

  // ---------- Bola de la semana: datos para el arte y pantalla ----------
  // Datos de capas para Arte.dibujarBolaSemana(ctx, datos). Radios en unidades de juego, con la misma ley de
  // crecimiento que la bola de la partida (r² crece con las gotas): rInterior/rExterior de cada capa, del núcleo
  // de albal hacia fuera.
  function datosSemana() {
    const d = leerSemana();
    let r2 = CONFIG.radioInicial * CONFIG.radioInicial;
    const capas = d.capas.map((c) => {
      const rInterior = Math.sqrt(r2);
      r2 += c.n * CONFIG.crecimiento;
      return { tipo: c.tipo, hermandad: c.hermandad, color: c.color, n: c.n, rInterior, rExterior: Math.sqrt(r2) };
    });
    const rTotal = Math.sqrt(r2);
    const dias = diasEntre(d.inicio, hoy());
    return { capas, nucleo: { r: CONFIG.radioInicial, color: '#b8bcc2' }, rTotal, cm: rTotal * 2 / 10.6,
      partidas: d.partidas, inicio: d.inicio, diasRestantes: Math.max(0, DIAS_CICLO - 1 - dias) };
  }
  // Dibujo PROVISIONAL (anillos concéntricos). Si arte.js trae dibujarBolaSemana, manda el arte.
  function dibujarSemanaProvisional(c, ds, tam) {
    const cx = tam / 2, k = (tam * 0.46) / ds.rTotal;
    c.clearRect(0, 0, tam, tam);
    for (let i = ds.capas.length - 1; i >= 0; i--) {
      const l = ds.capas[i];
      c.beginPath(); c.arc(cx, cx, l.rExterior * k, 0, Math.PI * 2);
      c.fillStyle = l.color; c.fill();
      c.strokeStyle = l.tipo === 'color' ? 'rgba(243,230,200,.7)' : 'rgba(40,20,10,.35)'; c.lineWidth = 1; c.stroke();
    }
    c.beginPath(); c.arc(cx, cx, ds.nucleo.r * k, 0, Math.PI * 2); c.fillStyle = ds.nucleo.color; c.fill();
    const g = c.createRadialGradient(cx - tam * .12, cx - tam * .14, 2, cx, cx, ds.rTotal * k);
    g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(10,0,20,.35)');
    c.beginPath(); c.arc(cx, cx, ds.rTotal * k, 0, Math.PI * 2); c.fillStyle = g; c.fill();
  }
  function verSemana() {
    const ds = datosSemana(), c = $('cvSemana').getContext('2d');
    if (typeof Arte.dibujarBolaSemana === 'function') { c.clearRect(0, 0, 240, 240); Arte.dibujarBolaSemana(c, ds); }
    else dibujarSemanaProvisional(c, ds, 240);
    $('semanaTexto').textContent = ds.partidas === 0
      ? 'Aún no tienes bola esta semana. Llega al paso y tu bola empezará a crecer.'
      : `${ds.partidas} ${ds.partidas === 1 ? 'partida' : 'partidas'} · bola de ${ds.cm.toFixed(1).replace('.', ',')} cm · ` +
        (ds.diasRestantes === 0 ? 'último día de la semana' : `quedan ${ds.diasRestantes} ${ds.diasRestantes === 1 ? 'día' : 'días'}`);
    $('capaFin').classList.remove('visible'); $('capaSemana').classList.add('visible');
  }
  $('btnSemana').onclick = verSemana;
  $('btnSemanaVolver').onclick = () => { $('capaSemana').classList.remove('visible'); $('capaFin').classList.add('visible'); };

  // Selector de hermandad (solo las activas de HERMANDADES; nombre popular)
  const sel = $('selHermandad');
  hermandadesActivas().forEach((h) => { const o = document.createElement('option'); o.value = h.id; o.textContent = h.nombre; sel.appendChild(o); });
  // Nunca bloqueado: aunque haya una sola hermandad, se puede abrir y elegir (y queda guardada).
  sel.value = hermandadElegida || sel.options[0].value; hermandadElegida = sel.value; guardarHermandad(sel.value);
  sel.onchange = () => { hermandadElegida = sel.value; guardarHermandad(sel.value); };

  $('btnEmpezar').onclick = () => empezar();
  $('btnOtra').onclick = () => empezar();
  mejorHoy = leerMejor(); $('mejor').textContent = mejorHoy;
  // Reglas de la tarjeta de inicio (solo texto; el marcado y el CSS son de director-arte)
  const reglas = document.querySelectorAll('#capaInicio .tarjeta p');
  if (reglas.length >= 3) {
    reglas[0].textContent = `Sale el cortejo de la ${L.HERMANDADES[L.HERMANDAD_DEFECTO].nombre}. Abre la cruz de guía (sin cera) y detrás van los nazarenos goteando sus cirios. Coge cada gota con tu bola de papel albal y hazla crecer.`;
    reglas[1].textContent = 'Arrastra el dedo para mover la mano. Al final del cortejo, los hermanos más antiguos llevan la cera de color: cada gota de color vale ×3.';
    reglas[2].textContent = 'Si caen 5 gotas al suelo, se acaba. Si aguantas hasta que llega el paso, completas el tramo.';
  }
  pintarVidas();
  ajustar(); rafId = requestAnimationFrame(bucle);

  // API pública (contrato provisional). Sin hooks de prueba en producción.
  const api = { id: ID, version: VERSION, CONFIG, empezar, resumen, get estado() { return sim.estado; } };
  // Versión publicada: sin hooks de prueba (antitrampas R1).
  window.Bola = api;
})();
