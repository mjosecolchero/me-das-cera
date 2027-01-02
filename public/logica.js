// La bola de cera — LÓGICA PURA (v3 · M2 cortejo de una hermandad + M3 cera de color).
// Sin DOM, sin Date, sin Math.random: se ejecuta igual en el navegador y en el servidor (Node: require('./logica.js')).
// Determinismo numérico: aquí solo + - * / , Math.sqrt, Math.min/max/abs/floor/round. Nada de Math.hypot, sin/cos
// nativos ni **: el seno/coseno que necesita el labio del cirio (|ángulo| <= 0,55) son polinomios de Taylor propios.
// Dos flujos de azar independientes (ambos derivados de la semilla):
//  - azarCirio: movimiento del cirio (destino, pausa, lado)
//  - azarGotas: reparto de gotas (chorreón, color, separación). No depende de la mano.
// Lo visual tiene su propio azar en arte.js.
//
// PARTIDA = el paso de una hermandad (tramo de Cristo). Duración FIJA por versión y hermandad:
//   cruz de guía (sin gotas) -> N-3 tramos blancos -> semicontera -> contera -> escolta -> llega el paso (fin).
// Todo se cuenta en pasos enteros de simulación (60 por segundo), sin relojes.
(function (root) {
  'use strict';

  const CONFIG = {
    fallosMax: 5,
    gravedad: 900,          // px/s² (unidades lógicas)
    radioInicial: 20,       // bola de albal recién hecha (v3.1: 16 -> 20, alivia los primeros tramos)
    radioMax: 52,           // v3.1: 58 -> 52
    crecimiento: 20,        // r² que suma cada gota normal (v3.1: 26 -> 20)
    probChorreon: 0.1,
    // ---- M2: cortejo (segundos de simulación; se convierten a pasos enteros al crear) ----
    segIntro: 6,            // cruz de guía: sin gotas, cartel y llamador
    segTramo: 15,           // duración de cada tramo (7 tramos = 105 s; total con intro = 111 s)
    segCierre: 2.5,         // últimos segundos sin gotas nuevas: las del aire caen antes de que llegue el paso
    nivelPorTramo: 1.1,   // dificultad escalonada: nivel = indice de tramo * esto (v1 saturaba en nivel ~6,8)
                          // 2027-01-02: 0,8 -> 1,1 al pasar de 10 a 7 tramos; Manuel pidió «un poco más de dificultad».
                          // Bot de reacción 0,6 s (300 partidas): llega al paso 57 % (antes 64 %), sello 24 % (antes 35 %).
    respiroTramo: 1.2,      // s mínimos hasta la primera gota de cada tramo nuevo
    // ---- M3: cera de color (licencia de juego; configurable) ----
    fraccionColor: { semicontera: 0.25, contera: 0.6, escolta: 1 },
    multColor: 3,           // la gota de color vale x3
    // ---- M7: objetivo del sello especial (lo recalcula el servidor reproduciendo la partida) ----
    // Se logra si: motivoFin='paso' Y fallos <= fallosMax Y cogidasColor*100 >= gotasColorGeneradas*pctColor
    // (sobre las GENERADAS, con enteros: sin decimales) Y rFinal >= rMin (r 42,4 = 8 cm) Y hay gotas de color generadas.
    objetivo: { fallosMax: 2, pctColor: 70, rMin: 42.4 },
    // ---- v3.4: eventos aleatorios de la calle (plan fijado al crear, con su propio flujo de azar) ----
    // Solo en tramos blancos (desde `primerTramo`), como mucho uno por tramo y siempre terminan antes de que acabe
    // el tramo: nunca se solapan ni tocan la cruz de guía. Para añadir un evento: una entrada en `tipos` y su id en
    // `activos`; los efectos son multiplicadores (cirio, intervalo, forma, gravedad) y/o `viento` (px/s², con signo).
    eventos: {
      activos: ['aligerar', 'viento'],
      probSegundo: 0.1,     // prob. de un 2.º evento (1 o 2 por partida); ajustes: 0,5 -> 0,2 -> 0,1
      primerTramo: 1,       // el tramo 0 (el primero) queda libre
      avisoSeg: 1,          // el cartel sale este tiempo antes de que empiece el efecto
      inicioMin: 3, inicioMax: 5,   // s desde el inicio del tramo hasta que empieza el efecto
      tipos: {
        aligerar: { aviso: '¡El diputado pide aligerar!', avisoFin: 'Vuelve el paso', seg: 8,   /* 8 s: decisión de Manuel (2026-12-30) */
                    cirio: 1.35, intervalo: 0.85, intervaloMin: 0.45, forma: 0.9, gravedad: 1.1 },
        viento:   { aviso: '¡Racha de viento!', avisoFin: null, seg: 10, fuerza: 320,   /* 10 s: decisión de Manuel (2026-12-30) */   // fuerza = PICO en px/s² (v3.5; 250 -> 320 más difícil, 2026-12-30)
                    // ráfagas: [fracción del evento, factor 0..1] con tramos lineales; empieza suave, dos golpes fuertes y
                    // un tercero que dura hasta el final: se corta de golpe en lo más fuerte (Manuel, 2026-12-30)
                    rafagas: [[0, 0.1], [0.2, 0.3], [0.32, 1], [0.42, 0.2], [0.62, 0.25], [0.72, 1], [0.8, 0.3], [0.88, 0.35], [0.95, 1], [1, 1]] },   // fuerza en px/s²
      },
    },
  };

  const W = 360, H = 600;   // mundo lógico FIJO: la caída no depende de la pantalla
  const PASOHZ = 60, PASO = 1 / PASOHZ;
  const CERA_BLANCA = '#f3e6c8';

  // Hermandades (datos; ampliables por Manuel). `tramos` = nº de tramos del cortejo de Cristo; los 3 últimos
  // son semicontera, contera y escolta y el resto, blancos. Decisión de Manuel (2027-01-02): como hay muchas
  // hermandades, todas van con 7 (Tramo 1-4 + Semicontera, Contera, Escolta). Sin escudos ni imágenes titulares.
  const HERMANDADES = {
    cachorro: {
      id: 'cachorro', nombre: 'Hermandad del Cachorro', tramos: 7,   // 4 blancos + semicontera, contera y escolta (Manuel, 2027-01-02: igual para todas)
      tunica: '#17141c', capa: '#f1ece2', cingulo: '#f1ece2', color: '#17141c',   // blanco y negro (validado por Manuel)
    },
    // POR CONFIRMAR CON MANUEL (no activas; descomentar solo con colores y nº de tramos validados):
    // macarena: { id: 'macarena', nombre: 'Hermandad de la Macarena', tramos: 7, tunica: ?, capa: ?, cingulo: ?, color: ? },
    // granpoder: { id: 'granpoder', nombre: 'Hermandad del Gran Poder', tramos: 7, tunica: ?, capa: ?, cingulo: ?, color: ? },
  };
  const HERMANDAD_DEFECTO = 'cachorro';

  function mulberry32(a) {
    a = a >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // sin y cos por Taylor (válidos para |a| <= ~0,6); solo + - * /
  const seno = (a) => { const a2 = a * a; return a * (1 - a2 / 6 * (1 - a2 / 20 * (1 - a2 / 42))); };
  const coseno = (a) => { const a2 = a * a; return 1 - a2 / 2 * (1 - a2 / 12 * (1 - a2 / 30)); };

  // Tipo de cada tramo según su posición: blancos..., semicontera, contera, escolta
  function tipoDeTramo(i, n) {
    if (i === n - 1) return 'escolta';
    if (i === n - 2) return 'contera';
    if (i === n - 3) return 'semicontera';
    return 'blanco';
  }
  function nombreDeFase(tipo, i, n) {
    if (tipo === 'cruz') return 'Cruz de guía';
    if (tipo === 'blanco') return `Tramo ${i + 1}`;
    // Solo texto del cartel (no afecta a puntuación ni simulación). Decisión de Manuel: «Tramo 1», «Tramo 2»… y luego «Semicontera», «Contera», «Escolta».
    return tipo === 'semicontera' ? 'Semicontera' : tipo === 'contera' ? 'Contera' : 'Escolta';
  }

  // crear({ semilla, config, jugando, intentoId, hermandad }) -> simulación.
  // jugando=false: pantalla de inicio (solo se mueve el cirio de adorno).
  // sim.paso() avanza 1/60 s. sim.alEvento(nombre, datos) lo asigna quien la use (UI); la lógica no sabe de UI.
  // Eventos: 'coge', 'suelo', 'fase' ({fase:'cruz'|'tramo', indice, tipo, nombre, total}), 'fin' ({motivo}).
  function crear(opc) {
    opc = opc || {};
    const cfg = opc.config || CONFIG;
    const semilla = (opc.semilla >>> 0);
    // antitrampas R4: solo hermandades propias de la lista (evita 'toString', '__proto__'…).
    const herm = Object.prototype.hasOwnProperty.call(HERMANDADES, opc.hermandad) ? HERMANDADES[opc.hermandad] : HERMANDADES[HERMANDAD_DEFECTO];
    const N = herm.tramos;
    const pasosIntro = Math.round(cfg.segIntro * PASOHZ);
    const pasosTramo = Math.round(cfg.segTramo * PASOHZ);
    const pasosTotal = pasosIntro + N * pasosTramo;
    const pasosCierre = Math.round(cfg.segCierre * PASOHZ);
    const azarCirio = mulberry32(semilla);
    const azarGotas = mulberry32((semilla ^ 0x9e3779b9) >>> 0);
    const azarEventos = mulberry32((semilla ^ 0x85ebca6b) >>> 0);   // v3.4: eventos, independiente de cirio, gotas y mano
    const rndC = (a, b) => a + azarCirio() * (b - a);
    const rndG = (a, b) => a + azarGotas() * (b - a);

    const s = {
      W, H, pasoHz: PASOHZ, semilla, version: 3.8,
      evento: null, viento: 0,    // evento activo {tipo, aviso, pasoInicio, pasoFin, viento} y viento (px/s², con signo) para el arte
      intentoId: opc.intentoId == null ? null : opc.intentoId,
      hermandad: herm.id, hermandadDatos: herm,
      estado: opc.jugando ? 'jugando' : 'inicio',
      puntos: 0, fallos: 0, cogidas: 0, racha: 0, mejorRacha: 0, soltadas: 0, tiempo: 0, pasos: 0,
      fase: 'cruz', tramoIdx: -1, tramo: 0,        // tramoIdx -1 = cruz de guía; tramo = max(0, tramoIdx)
      tramoTotal: N, pasosTotal,
      cogidasColor: 0, gotasColorGeneradas: 0,
      motivoFin: null, objetivoLogrado: false,
      cirio: { x: W / 2, vx: 0, objetivo: W / 2, pausa: 0, lado: 1, giro: 0.25 },
      mano: { x: W / 2, objetivo: W / 2, r: cfg.radioInicial },
      formando: null, espera: 0.9, gotas: [],
      alEvento: null,
      // registro.mano: [[paso, x]] con paso entero de simulación (0-based: la entrada anotada con `paso`
      // se aplica al INICIO de ese paso, antes de simularlo) y x entero en [0, W]. Se anota el primero y luego
      // solo si cambia >= 2 px. registro.pausas: [[paso, msReloj]]. registro.hitos: [[paso, tramoIdx, puntos, fallos]]
      // (uno por cambio de fase; informativo). Formato ampliable: columnas nuevas al final de cada fila.
      registro: { mano: [[0, W / 2]], pausas: [], hitos: [], eventos: [] },
    };
    let ultimoX = W / 2;

    // ---- v3.4: plan de eventos (todo se decide aquí, al crear, con azarEventos; no depende de la mano) ----
    // plan: [{tipo, tramo, pasoAviso, pasoInicio, pasoFin, viento}] ordenado. registro.eventos: [[tipo, pasoInicio, pasoFin, viento]].
    const ecfg = cfg.eventos;
    const plan = [];
    if (ecfg && ecfg.activos && ecfg.activos.length) {
      const ultimoBlanco = N - 4;                    // último tramo blanco
      const desde = ecfg.primerTramo;
      if (ultimoBlanco >= desde) {
        const rndE = (a, b) => a + azarEventos() * (b - a);
        const cuantos = azarEventos() < ecfg.probSegundo ? 2 : 1;
        const tramos = [desde + Math.floor(azarEventos() * (ultimoBlanco - desde + 1))];
        if (cuantos === 2) {
          const libres = [];
          for (let t = desde; t <= ultimoBlanco; t++) if (Math.abs(t - tramos[0]) >= 2) libres.push(t);
          if (libres.length) tramos.push(libres[Math.floor(azarEventos() * libres.length)]);
        }
        tramos.sort((a, b) => a - b);
        let k = Math.floor(azarEventos() * ecfg.activos.length);
        for (let j = 0; j < tramos.length; j++) {
          const tipo = ecfg.activos[(k + j) % ecfg.activos.length];   // el 2.º es distinto del 1.º si hay más de un tipo
          const def = ecfg.tipos[tipo];
          const pasoInicio = pasosIntro + tramos[j] * pasosTramo + Math.round(rndE(ecfg.inicioMin, ecfg.inicioMax) * PASOHZ);
          const dir = azarEventos() < 0.5 ? -1 : 1;     // siempre se consume, lo use el evento o no
          plan.push({
            tipo, tramo: tramos[j], def, pasoInicio,
            pasoAviso: pasoInicio - Math.round(ecfg.avisoSeg * PASOHZ),
            pasoFin: pasoInicio + Math.round(def.seg * PASOHZ),
            viento: def.fuerza ? dir * def.fuerza : 0,
          });
        }
      }
    }
    let planIdx = 0;
    const mEv = () => (s.evento ? s.evento.def : null);
    // Factor de ráfaga (0..1) por interpolación lineal de los puntos [fracción, factor]; solo + - * /
    function factorRafaga(pts, f) {
      if (!pts) return 1;
      for (let i = 1; i < pts.length; i++) {
        if (f <= pts[i][0]) {
          const a = pts[i - 1], b = pts[i], d = b[0] - a[0];
          return d > 0 ? a[1] + (b[1] - a[1]) * ((f - a[0]) / d) : b[1];
        }
      }
      return pts[pts.length - 1][1];
    }

    const emitir = (n, d) => { if (s.alEvento) s.alEvento(n, d); };
    const rimY = () => 70;
    const bolaY = () => H - 135;
    const sueloY = () => H - 22;
    const nivel = () => s.tramo * cfg.nivelPorTramo;     // escalonado por tramo, no por reloj
    const intervalo = () => {
      const b = Math.max(0.42, 1.3 - nivel() * 0.13), d = mEv();
      return d && d.intervalo ? Math.max(d.intervaloMin, b * d.intervalo) : b;
    };
    const velCirio = () => { const d = mEv(); return Math.min(260, 70 + nivel() * 28) * (d && d.cirio ? d.cirio : 1); };
    const tiempoForma = () => { const d = mEv(); return Math.max(0.28, 0.6 - nivel() * 0.045) * (d && d.forma ? d.forma : 1); };
    const multiplicador = () => Math.min(5, 1 + Math.floor(s.racha / 5));
    const tipoActual = () => (s.tramoIdx < 0 ? 'cruz' : tipoDeTramo(s.tramoIdx, N));
    const fraccionActual = () => { const f = cfg.fraccionColor[tipoActual()]; return f || 0; };

    // Lo que necesita el arte para dibujar el cirio y al nazareno (sin decidir nada).
    function infoTramo() {
      const tipo = tipoActual();
      return {
        fase: s.fase, tipo, indice: s.tramoIdx, total: N, nombre: nombreDeFase(tipo, s.tramoIdx, N),
        cera: tipo === 'escolta' ? herm.color : CERA_BLANCA,   // cuerpo del cirio (el arte nuevo lo dibuja según `tipo`)
        ceraBlanca: CERA_BLANCA, color: herm.color, fraccionColor: fraccionActual(),
        tunica: herm.tunica, capa: herm.capa, cingulo: herm.cingulo, hermandad: herm.id, hermandadNombre: herm.nombre,
      };
    }

    // Punto del borde superior por donde gotea (el labio más bajo del cirio inclinado)
    function labio() {
      const k = s.cirio.giro >= 0 ? 1 : -1, a = s.cirio.giro;
      return { x: s.cirio.x + 11 * k * coseno(a), y: rimY() + 11 * k * seno(a) + 2 };
    }

    // Única vía para mover el objetivo de la mano (dedo, ratón, teclado, bot, servidor).
    function fijarObjetivo(x) {
      if (s.estado !== 'jugando') return;
      const q = Math.round(clamp(x, 0, W));
      if (Math.abs(q - ultimoX) < 2) return;
      ultimoX = q; s.mano.objetivo = q;
      s.registro.mano.push([s.pasos, q]);
    }

    function registrarPausa(msReloj) { s.registro.pausas.push([s.pasos, msReloj]); }

    function moverCirio(dt) {
      const c = s.cirio;
      const vel = s.estado === 'jugando' ? velCirio() : 45;
      if (c.pausa > 0) c.pausa -= dt;
      else if (Math.abs(c.objetivo - c.x) < 5) {
        c.objetivo = rndC(40, W - 40);
        c.pausa = rndC(0, Math.max(0.1, 0.7 - nivel() * 0.08));
        if (azarCirio() < 0.35) c.lado *= -1;
      }
      const deseada = c.pausa > 0 ? 0 : clamp((c.objetivo - c.x) * 3, -vel, vel);
      c.vx += (deseada - c.vx) * Math.min(1, dt * 5);
      c.x = clamp(c.x + c.vx * dt, 30, W - 30);
      const giro = clamp(c.lado * 0.26 - c.vx * 0.0011, -0.55, 0.55);
      c.giro += (giro - c.giro) * Math.min(1, dt * 4);
    }

    function coger(g, dx, dy, dist) {
      s.cogidas++; s.racha++; s.mejorRacha = Math.max(s.mejorRacha, s.racha);
      if (g.esColor) s.cogidasColor++;
      const mult = multiplicador();
      const gana = (g.chorreon ? 30 : 10) * mult * (g.esColor ? cfg.multColor : 1);
      s.puntos += gana;
      const rAntes = s.mano.r, q = g.r / 5;
      s.mano.r = Math.min(cfg.radioMax, Math.sqrt(s.mano.r * s.mano.r + cfg.crecimiento * (q * q)));
      emitir('coge', { dx, dy, dist, r: rAntes, rNueva: s.mano.r, manoX: s.mano.x, bolaY: bolaY(), gotaR: g.r, color: g.color, chorreon: g.chorreon, esColor: g.esColor, tipo: tipoActual(), gana, mult, racha: s.racha });
    }

    // Objetivo M7: solo con el paso completo (duración fija) y calculado aquí, nunca por lo que diga el cliente.
    function objetivoCumplido() {
      const o = cfg.objetivo;
      return s.motivoFin === 'paso' && s.fallos <= o.fallosMax && s.gotasColorGeneradas > 0 &&
        s.cogidasColor * 100 >= s.gotasColorGeneradas * o.pctColor && s.mano.r >= o.rMin;
    }

    function terminar(motivo) {
      s.estado = 'fin'; s.formando = null; s.motivoFin = motivo;
      s.objetivoLogrado = objetivoCumplido();
      // informativo: el servidor lo recalcula
      if (s.objetivoLogrado) emitir('objetivo', { nivel: s.tramoIdx, puntos: s.puntos, t: s.pasos, logrado: true });
      emitir('fin', { motivo });
    }

    function alSuelo(g) {
      s.fallos++; s.racha = 0;
      emitir('suelo', { x: g.x, r: g.r, color: g.color, esColor: g.esColor });
      if (s.fallos >= cfg.fallosMax) terminar('fallos');
    }

    // Cambio de fase por pasos enteros: cruz de guía -> tramos (blancos, semicontera, contera, escolta)
    function actualizarFase(p0) {
      const idx = p0 < pasosIntro ? -1 : Math.floor((p0 - pasosIntro) / pasosTramo);
      if (idx === s.tramoIdx) return;
      s.tramoIdx = idx; s.tramo = Math.max(0, idx);
      s.fase = idx < 0 ? 'cruz' : 'tramo';
      if (idx >= 0 && s.espera < cfg.respiroTramo) s.espera = cfg.respiroTramo;
      s.registro.hitos.push([s.pasos, idx, s.puntos, s.fallos]);
      const i = infoTramo();
      emitir('fase', { fase: i.fase, indice: idx, tipo: i.tipo, nombre: i.nombre, total: N, info: i });
    }

    // Eventos: aviso -> efecto -> fin. Se disparan por paso entero; no hay relojes.
    function gestionarEventos(p0) {
      const e = s.evento;
      if (e && p0 === e.pasoFin) {
        s.evento = null; s.viento = 0;
        emitir('evento', { tipo: e.tipo, fase: 'fin', pasoAviso: e.pasoAviso, pasoInicio: e.pasoInicio, pasoFin: e.pasoFin, aviso: e.def.avisoFin || null });
      }
      const q = plan[planIdx];
      if (q && p0 === q.pasoAviso) {
        emitir('evento', { tipo: q.tipo, fase: 'aviso', pasoAviso: q.pasoAviso, pasoInicio: q.pasoInicio, pasoFin: q.pasoFin, aviso: q.def.aviso, viento: q.viento });
      }
      if (q && p0 === q.pasoInicio) {
        planIdx++;
        s.evento = { tipo: q.tipo, aviso: q.def.aviso, pasoAviso: q.pasoAviso, pasoInicio: q.pasoInicio, pasoFin: q.pasoFin, viento: q.viento, def: q.def };
        s.registro.eventos.push([q.tipo, q.pasoInicio, q.pasoFin, q.viento]);
        emitir('evento', { tipo: q.tipo, fase: 'inicio', pasoAviso: q.pasoAviso, pasoInicio: q.pasoInicio, pasoFin: q.pasoFin, viento: q.viento });
      }
      // viento instantáneo (con signo) = pico con signo x factor de ráfaga; lo lee el arte en estado.viento
      const v = s.evento;
      if (v && v.def.fuerza) s.viento = v.viento * factorRafaga(v.def.rafagas, (p0 - v.pasoInicio) / (v.pasoFin - v.pasoInicio));
    }

    function paso() {
      const dt = PASO;
      if (s.estado !== 'jugando') { moverCirio(dt); return; }
      const p0 = s.pasos;            // índice 0-based de este paso
      s.pasos++;
      s.tiempo += dt;
      actualizarFase(p0);
      gestionarEventos(p0);
      moverCirio(dt);
      const m = s.mano;

      // mano: sigue al dedo, más lenta cuanto más pesa la bola
      const vmax = Math.max(380, 760 - (m.r - cfg.radioInicial) * 7);
      m.x += clamp(m.objetivo - m.x, -vmax * dt, vmax * dt);
      m.x = clamp(m.x, m.r + 6, W - m.r - 6);

      // gota formándose (nada en la cruz de guía ni en los últimos segundos antes del paso)
      if (!s.formando) {
        if (s.fase === 'tramo' && p0 < pasosTotal - pasosCierre) {
          s.espera -= dt;
          if (s.espera <= 0) {
            const chorreon = azarGotas() < cfg.probChorreon;
            const esColor = azarGotas() < fraccionActual();
            s.formando = { t: 0, dur: tiempoForma() * (chorreon ? 1.5 : 1), r: chorreon ? 8.5 : 5, chorreon, esColor, color: esColor ? herm.color : CERA_BLANCA };
          }
        }
      } else {
        s.formando.t += dt;
        if (s.formando.t >= s.formando.dur) {
          const p = labio(), f = s.formando;
          s.gotas.push({ x: p.x, y: p.y + f.r, vx: s.cirio.vx * 0.45, vy: 25, r: f.r, chorreon: f.chorreon, esColor: f.esColor, color: f.color });
          if (f.esColor) s.gotasColorGeneradas++;
          s.formando = null; s.espera = intervalo() * rndG(0.75, 1.25);
          s.soltadas++;
        }
      }

      // gotas cayendo
      const by = bolaY(), gotas = s.gotas;
      const dEv = mEv(), grav = cfg.gravedad * (dEv && dEv.gravedad ? dEv.gravedad : 1), ax = s.viento;
      for (let i = gotas.length - 1; i >= 0; i--) {
        const g = gotas[i];
        g.vy += grav * dt;
        if (ax) g.vx += ax * dt;
        g.x += g.vx * dt; g.y += g.vy * dt;
        // Las gotas no salen del campo de juego: siempre deben poder alcanzarse con la bola (reportado por Manuel).
        if (g.x < 8) { g.x = 8; if (g.vx < 0) g.vx = 0; } else if (g.x > W - 8) { g.x = W - 8; if (g.vx > 0) g.vx = 0; }
        const dx = g.x - m.x, dy = g.y - by, dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < m.r + g.r * 0.7 && dy < m.r * 0.35) { gotas.splice(i, 1); coger(g, dx, dy, dist); continue; }
        if (g.y > sueloY()) { gotas.splice(i, 1); alSuelo(g); if (s.estado !== 'jugando') return; }
      }

      // llega el paso: fin claro del cortejo
      if (s.pasos >= pasosTotal) terminar('paso');
    }

    function resumen() {
      return {
        puntos: s.puntos, cogidas: s.cogidas, cogidasColor: s.cogidasColor, gotasColorGeneradas: s.gotasColorGeneradas,
        fallos: s.fallos, rFinal: s.mano.r, tramoFinal: s.tramoIdx, motivoFin: s.motivoFin,
        pasos: s.pasos, duracionMs: Math.round(s.pasos * 1000 / PASOHZ), objetivoLogrado: s.objetivoLogrado,
        mejorRacha: s.mejorRacha, semilla: s.semilla, intentoId: s.intentoId, hermandad: s.hermandad,
        pasosTotal, registro: s.registro,
      };
    }

    s.paso = paso; s.fijarObjetivo = fijarObjetivo; s.registrarPausa = registrarPausa; s.resumen = resumen;
    s.labio = labio; s.multiplicador = multiplicador; s.infoTramo = infoTramo;
    s.geo = { rimY: rimY(), bolaY: bolaY(), sueloY: sueloY() };
    return s;
  }

  // antitrampas R3: CONFIG y HERMANDADES congelados en profundidad (la lógica nunca los escribe).
  const congelar = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach((k) => congelar(o[k])); } return o; };
  congelar(CONFIG); congelar(HERMANDADES);
  const api = Object.freeze({ crear, CONFIG, HERMANDADES, HERMANDAD_DEFECTO, W, H, PASO, PASOHZ, mulberry32 });
  root.BolaLogica = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
