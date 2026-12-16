'use strict';
// Lista Diaria en versión web, para celulares que no pueden instalar el APK.
// Replica flutter/lib/screens/lista_diaria_screen.dart, MarcaQueue y el premio
// de Segundo (SonidoSegundo). Habla con el mismo Apps Script que la app.

const GAS_URL = 'https://script.google.com/macros/s/AKfycbxCqJHInzQ4oDe-yo5G728AggWqorkiXVwX1RTzZNNYPMIqPGMXntN0HktUfbGLr4Uo3A/exec';
const ENC = 'ENCONTRADO';
const POR = 'POR ENCONTRAR';
const DEDUPE_MS = 2500;

const $ = (id) => document.getElementById(id);
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
  del: (k) => localStorage.removeItem(k),
};
const hoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ── API ─────────────────────────────────────────────────────────────────────
// POST text/plain: no hay preflight CORS y Apps Script redirige a la respuesta.
async function api(action, params = {}) {
  const payload = { action, ...params };
  const key = ls.get('cfg_key', '');
  if (key) payload.key = key;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const txt = await res.text();
    try { return JSON.parse(txt); } catch { throw new Error('Respuesta inesperada del servidor'); }
  } finally {
    clearTimeout(t);
  }
}

// ── Estado de la lista ──────────────────────────────────────────────────────
const S = {
  vinMap: new Map(),   // VIN → item
  snMap: new Map(),    // serie normalizada → {item, tipo}
  vinActual: null,
  enPausa: false,
  cargando: true,
  ultimoRaw: '',
  ultimoT: 0,
};

function normalizar(s) {
  const t = String(s).trim().toUpperCase();
  if (/^\d+$/.test(t)) return t.replace(/^0+/, '') || '0';
  return t;
}

function parsear(data) {
  S.vinMap.clear();
  S.snMap.clear();
  for (const j of data.vins || []) {
    const item = {
      vin: String(j.vin || '').toUpperCase().trim(),
      fila: j.fila,
      marcaVeh: j.marcaVeh || '',
      tanque: j.tanque || j.codigoTanque || '',
      reductor: j.reductor || j.codigoReductor || '',
      estTanq: String(j.estTanq || j.est_tanq || POR).toUpperCase(),
      estRed: String(j.estRed || j.est_red || POR).toUpperCase(),
    };
    if (!item.vin) continue;
    S.vinMap.set(item.vin, item);
    if (item.tanque) S.snMap.set(normalizar(item.tanque), { item, tipo: 'tanque' });
    if (item.reductor) S.snMap.set(normalizar(item.reductor), { item, tipo: 'reductor' });
  }
  // Los marcados que aún no llegaron al servidor ganan sobre lo descargado.
  for (const [k, est] of Object.entries(Cola.deseado)) {
    const [vin, tipo] = k.split('|');
    const it = S.vinMap.get(vin);
    if (!it) continue;
    if (tipo === 'tanque') it.estTanq = est; else it.estRed = est;
  }
}

function contar() {
  let tT = 0, tE = 0, rT = 0, rE = 0;
  for (const it of S.vinMap.values()) {
    if (it.tanque) { tT++; if (it.estTanq === ENC) tE++; }
    if (it.reductor) { rT++; if (it.estRed === ENC) rE++; }
  }
  $('cTan').textContent = `${tE}/${tT}`;
  $('cRed').textContent = `${rE}/${rT}`;
  $('bTan').style.width = tT ? `${(100 * tE) / tT}%` : '0';
  $('bRed').style.width = rT ? `${(100 * rE) / rT}%` : '0';
  return tT + rT;
}

function estado(txt, tipo = '') {
  const e = $('estado');
  e.textContent = txt;
  e.className = tipo;
}

async function cargarLista(forzar = false) {
  S.cargando = true;
  S.vinActual = null;
  pintarTarjeta();
  estado('Cargando lista…');
  const claveCache = 'lista_diaria_' + hoy();
  let data = forzar ? null : ls.get(claveCache, null);
  const desdeCache = !!data;
  if (!data) {
    try {
      data = await api('lista_diaria');
    } catch (e) {
      S.cargando = false;
      estado('❌ No se pudo cargar la lista: ' + (e.name === 'AbortError' ? 'tiempo agotado' : e.message), 'err');
      return;
    }
    if (data.ok === false) {
      S.cargando = false;
      estado('❌ ' + (data.error || 'error desconocido'), 'err');
      return;
    }
    for (const k of Object.keys(localStorage)) if (k.startsWith('lista_diaria_')) localStorage.removeItem(k);
    ls.set(claveCache, data);
  }
  parsear(data);
  S.cargando = false;
  const total = contar();
  estado(total === 0 ? '⚠ Lista vacía o VINs no encontrados'
    : 'Apunta al QR del tanque o reductor…' + (desdeCache ? ' (caché)' : ''), total ? '' : 'warn');
  pintarLista();
}

// Al marcar, también se actualiza la copia en caché para que recargar la
// página no devuelva estados viejos.
function guardarCacheItem(item) {
  const claveCache = 'lista_diaria_' + hoy();
  const data = ls.get(claveCache, null);
  if (!data || !data.vins) return;
  const j = data.vins.find((v) => String(v.vin).toUpperCase().trim() === item.vin);
  if (!j) return;
  j.estTanq = item.estTanq;
  j.estRed = item.estRed;
  ls.set(claveCache, data);
}

// ── Lectura de códigos ──────────────────────────────────────────────────────
function alLeer(raw) {
  if (S.cargando || S.enPausa || !$('panel').classList.contains('oculto')) return;
  raw = raw.trim().toUpperCase();
  if (!raw) return;
  const now = Date.now();
  if (raw === S.ultimoRaw && now - S.ultimoT < DEDUPE_MS) return;
  S.ultimoRaw = raw;
  S.ultimoT = now;
  procesar(raw);
  S.enPausa = true;
  $('camara').classList.add('pausa');
  $('siguiente').classList.remove('oculto');
}

function leerSiguiente() {
  Sonido.parar();
  S.ultimoRaw = '';
  S.enPausa = false;
  $('camara').classList.remove('pausa');
  $('siguiente').classList.add('oculto');
  estado(S.vinActual ? 'Apunta al QR del tanque o reductor…' : 'Apunta al QR del VIN, tanque o reductor…');
}

function procesar(codigo) {
  Sonido.parar();
  const clave = normalizar(codigo);

  const vinItem = S.vinMap.get(clave);
  if (vinItem) {
    S.vinActual = vinItem;
    pintarTarjeta();
    estado('Apunta al QR del tanque o reductor…');
    return;
  }

  const entry = S.snMap.get(clave);
  if (!entry) {
    S.vinActual = null;
    pintarTarjeta();
    estado('⚠ No encontrado en la lista: ' + codigo, 'warn');
    return;
  }

  const { item, tipo } = entry;
  const label = tipo === 'tanque' ? 'Tanque' : 'Reductor';
  const ya = tipo === 'tanque' ? item.estTanq === ENC : item.estRed === ENC;
  S.vinActual = item;
  if (ya) {
    pintarTarjeta();
    estado(`⚠ ${label} ya estaba marcado como ENCONTRADO`, 'warn');
    return;
  }
  marcar(item, tipo, ENC);
  estado(`✅ ${label} ENCONTRADO — toca "Leer siguiente"`, 'ok');
  feedback();
}

function marcar(item, tipo, est) {
  if (tipo === 'tanque') item.estTanq = est; else item.estRed = est;
  guardarCacheItem(item);
  Cola.marcar(item.vin, tipo, est);
  contar();
  pintarTarjeta();
  pintarLista();
}

function desmarcar(tipo) {
  const item = S.vinActual;
  if (!item) return;
  const label = tipo === 'tanque' ? 'Tanque' : 'Reductor';
  if (!confirm(`¿Desmarcar ${label}? Vuelve a "POR ENCONTRAR".`)) return;
  marcar(item, tipo, POR);
  estado(`↩ ${label} desmarcado`);
}

function feedback() {
  if (navigator.vibrate) navigator.vibrate(90);
  // Si es Segundo y sale premio, suena el premio en lugar del aviso normal.
  if (Premio.alEscanear()) return;
  if (ls.get('cfg_aviso', true)) Sonido.aviso(); else Sonido.beep();
}

// ── Tarjeta del VIN ─────────────────────────────────────────────────────────
function pintarTarjeta() {
  const t = $('tarjeta');
  const it = S.vinActual;
  if (!it) { t.classList.add('oculto'); t.innerHTML = ''; return; }
  t.classList.remove('oculto');
  const fila = (tipo, label, codigo, est) => {
    if (!codigo) return `<div class="equipo"><div class="info"><div class="tipo">${label}</div><div>—</div></div></div>`;
    const si = est === ENC;
    const sync = Cola.tiene(it.vin, tipo);
    return `<div class="equipo">
      <div class="info"><div class="tipo">${label}</div><div class="codigo">${esc(codigo)}</div></div>
      ${sync ? '<span class="chip sync">⇅</span>' : ''}
      <span class="chip ${si ? 'si' : 'no'}">${si ? 'ENCONTRADO' : 'POR ENCONTRAR'}</span>
      ${si ? `<button class="btn" data-des="${tipo}">Desmarcar</button>`
           : `<button class="btn prim" data-mar="${tipo}">Marcar</button>`}
    </div>`;
  };
  t.innerHTML = `
    <div class="vin-fila"><div class="vin">${esc(it.vin)}</div><button class="ico" id="tarjetaCerrar">✕</button></div>
    <div class="modelo">${esc(it.marcaVeh)}</div>
    ${fila('tanque', 'Tanque', it.tanque, it.estTanq)}
    ${fila('reductor', 'Reductor', it.reductor, it.estRed)}`;
}

$('tarjeta').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'tarjetaCerrar') {
    S.vinActual = null;
    pintarTarjeta();
    leerSiguiente();
  } else if (b.dataset.mar) {
    const it = S.vinActual;
    const tipo = b.dataset.mar;
    if ((tipo === 'tanque' ? it.estTanq : it.estRed) !== ENC) marcar(it, tipo, ENC);
  } else if (b.dataset.des) {
    desmarcar(b.dataset.des);
  }
});

// ── Panel con la lista completa ─────────────────────────────────────────────
function pintarLista() {
  if ($('panel').classList.contains('oculto')) return;
  const q = $('buscar').value.trim().toUpperCase();
  const pend = (a) => (a.tanque && a.estTanq !== ENC) || (a.reductor && a.estRed !== ENC);
  let todos = [...S.vinMap.values()].sort((a, b) => (pend(b) - pend(a)) || a.vin.localeCompare(b.vin));
  if (q.length >= 2) todos = todos.filter((v) => v.vin.includes(q) || v.tanque.includes(q) || v.reductor.includes(q));
  const eq = (label, cod, est) => cod ? `<span class="${est === ENC ? 'si' : ''}">${label} ${esc(cod)} ${est === ENC ? '✔' : '·'}</span>` : '';
  $('lista').innerHTML = todos.map((v) => `
    <div class="item" data-vin="${esc(v.vin)}">
      <div class="vin">${esc(v.vin)}</div>
      <div class="det">${eq('T', v.tanque, v.estTanq)}${eq('R', v.reductor, v.estRed)}</div>
    </div>`).join('') || '<p style="color:var(--suave)">Sin resultados</p>';
}
$('btnLista').onclick = () => { $('panel').classList.remove('oculto'); pintarLista(); };
$('panelCerrar').onclick = () => $('panel').classList.add('oculto');
$('buscar').oninput = pintarLista;
$('lista').addEventListener('click', (e) => {
  const d = e.target.closest('.item');
  if (!d) return;
  S.vinActual = S.vinMap.get(d.dataset.vin) || null;
  $('panel').classList.add('oculto');
  pintarTarjeta();
});
$('btnRecargar').onclick = () => {
  if (Cola.pendientes() && !confirm('Hay marcados sin enviar. Se conservan y se envían igual. ¿Recargar la lista?')) return;
  cargarLista(true);
};

// ── Cola de marcados (igual que MarcaQueue) ─────────────────────────────────
// Guarda el estado deseado por VIN|tipo: marcar y desmarcar colapsan al último
// valor y reintentar un lote entero es seguro.
const Cola = {
  deseado: ls.get('marca_queue_v2', {}),
  errores: [],
  procesando: false,
  intentos: 0,
  timer: null,
  backoff: [5, 15, 30, 60, 120],

  clave: (vin, tipo) => `${vin.trim().toUpperCase()}|${tipo.trim().toLowerCase()}`,
  tiene(vin, tipo) { return this.clave(vin, tipo) in this.deseado; },
  pendientes() { return Object.keys(this.deseado).length; },
  guardar() { ls.set('marca_queue_v2', this.deseado); this.pintar(); },
  pintar() {
    $('pend').textContent = this.pendientes();
    $('btnSync').classList.toggle('activo', this.pendientes() > 0);
    if (this.errores.length) {
      $('erroresTxt').textContent = this.errores.join(' · ');
      $('errores').classList.remove('oculto');
    }
  },
  marcar(vin, tipo, est) {
    this.deseado[this.clave(vin, tipo)] = est;
    this.guardar();
    this.programar(5);
  },
  programar(seg) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.procesar(), seg * 1000);
  },
  async procesar() {
    if (this.procesando) return;
    this.procesando = true;
    clearTimeout(this.timer);
    try {
      while (this.pendientes()) {
        const envio = Object.fromEntries(Object.entries(this.deseado).slice(0, 100));
        const items = Object.entries(envio).map(([k, est]) => {
          const [vin, tipo] = k.split('|');
          return { vin, tipo, estado: est };
        });
        let res;
        try {
          res = await api('marcar_encontrado_lote', { items });
          if (res.error) throw new Error(res.error);
          if (!Array.isArray(res.resultados) || res.resultados.length !== items.length) throw new Error('Respuesta incompleta');
        } catch (e) {
          this.intentos++;
          this.programar(this.backoff[Math.min(this.intentos, this.backoff.length) - 1]);
          break;
        }
        Object.keys(envio).forEach((k, i) => {
          const r = res.resultados[i];
          const ok = r && r.success === true;
          const aplicado = r && r.mensaje ? String(r.mensaje).toUpperCase() : null;
          if (ok && aplicado && aplicado !== envio[k]) {
            delete this.deseado[k];
            this.errores.push(`El servidor no aplicó "${envio[k]}" en ${k.split('|')[0]}`);
          } else if (ok) {
            if (this.deseado[k] === envio[k]) delete this.deseado[k];
          } else {
            delete this.deseado[k];
            this.errores.push((r && r.mensaje) || 'Rechazado: ' + k.replace('|', ' '));
          }
        });
        this.intentos = 0;
        this.guardar();
      }
    } finally {
      this.procesando = false;
      this.pintar();
      pintarTarjeta();
    }
  },
};
$('btnSync').onclick = () => Cola.procesar();
$('erroresOk').onclick = () => { Cola.errores = []; $('errores').classList.add('oculto'); };
window.addEventListener('online', () => Cola.procesar());

// ── Sonido ──────────────────────────────────────────────────────────────────
// El navegador solo deja sonar audio después de un toque: el AudioContext se
// crea en "Empezar" y los 3 audios del premio se decodifican ahí.
const Sonido = {
  ctx: null,
  fuentes: [],
  buffers: {},

  async iniciar() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    await this.ctx.resume().catch(() => {});
    for (const i of [1, 2, 3]) {
      fetch(`audio/segundo_${i}.m4a`).then((r) => r.arrayBuffer())
        .then((b) => this.ctx.decodeAudioData(b))
        .then((buf) => { this.buffers[i] = buf; })
        .catch(() => {});
    }
  },
  parar() {
    for (const f of this.fuentes) { try { f.stop(); } catch {} }
    this.fuentes = [];
    if (this.html) { this.html.pause(); this.html = null; }
  },
  _nota(fr, t0, dur, vol) {
    const c = this.ctx;
    for (const [mult, v] of [[1, 1], [2, 0.3]]) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = fr * mult;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol * v, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(c.destination);
      o.start(t0);
      o.stop(t0 + dur);
      this.fuentes.push(o);
    }
  },
  // Timbre por defecto de la app: arpegio Do-Mi-Sol-Do una vez por segundo, 5 s.
  aviso() {
    if (!this.ctx) return;
    this.parar();
    const t = this.ctx.currentTime + 0.02;
    for (let s = 0; s < 5; s++) {
      [1046.5, 1318.5, 1568.0, 2093.0].forEach((fr, k) => this._nota(fr, t + s + k * 0.13, 0.45, 0.3));
    }
  },
  beep() {
    if (!this.ctx) return;
    this.parar();
    this._nota(1800, this.ctx.currentTime + 0.01, 0.22, 0.4);
  },
  premio(i) {
    this.parar();
    const buf = this.buffers[i];
    if (this.ctx && buf) {
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.connect(this.ctx.destination);
      s.start();
      this.fuentes.push(s);
    } else {
      // Si no se pudo decodificar, se intenta con el reproductor normal.
      this.html = new Audio(`audio/segundo_${i}.m4a`);
      this.html.play().catch(() => {});
    }
  },
};

// ── Premio de Segundo (igual que SonidoSegundo en la app) ───────────────────
// Cada día gana sí o sí en uno de sus 3 primeros escaneos; después, 10 %.
const Premio = {
  PROB: 0.10,
  GARANTIZADO_ANTES_DE: 3,
  usuario: () => ls.get('cfg_usuario', 'Segundo'),

  alEscanear() {
    if (this.usuario() !== 'Segundo') return false;
    const d = hoy();
    let st = ls.get('segundo_estado', null);
    if (!st || st.dia !== d) {
      st = { dia: d, cuenta: 0, meta: 1 + Math.floor(Math.random() * this.GARANTIZADO_ANTES_DE), gano: false };
    }
    st.cuenta++;
    const gana = (!st.gano && st.cuenta >= st.meta) || Math.random() < this.PROB;
    if (gana) st.gano = true;
    ls.set('segundo_estado', st);
    if (gana) Sonido.premio(1 + Math.floor(Math.random() * 3));
    return gana;
  },
};

// ── Ajustes ─────────────────────────────────────────────────────────────────
function pintarAjustes() {
  const seg = (cont, opciones, actual, alElegir) => {
    $(cont).innerHTML = opciones.map(([v, t]) => `<button data-v="${v}" class="${v === String(actual) ? 'on' : ''}">${t}</button>`).join('');
    $(cont).onclick = (e) => { const b = e.target.closest('button'); if (b) { alElegir(b.dataset.v); pintarAjustes(); } };
  };
  seg('segUsuario', [['General', 'General'], ['Segundo', 'Segundo']], Premio.usuario(), (v) => ls.set('cfg_usuario', v));
  seg('segAviso', [['true', 'Sí'], ['false', 'No']], ls.get('cfg_aviso', true), (v) => ls.set('cfg_aviso', v === 'true'));
}
$('btnAjustes').onclick = () => { pintarAjustes(); $('ajustes').classList.remove('oculto'); };
$('ajustesCerrar').onclick = () => { Sonido.parar(); $('ajustes').classList.add('oculto'); };
$('probarAviso').onclick = async () => { await Sonido.iniciar(); Sonido.aviso(); };
$('probarPremio').onclick = async () => {
  await Sonido.iniciar();
  // Espera breve por si los audios aún se están decodificando.
  setTimeout(() => Sonido.premio(1 + Math.floor(Math.random() * 3)), Object.keys(Sonido.buffers).length ? 0 : 600);
};

// ── Cámara y detección de QR ────────────────────────────────────────────────
// Chrome en Android trae BarcodeDetector; si no está, se usa jsQR.
const Camara = {
  detector: null,
  jsQR: null,
  canvas: document.createElement('canvas'),
  wakeLock: null,

  async iniciar() {
    const video = $('video');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    if ('BarcodeDetector' in window) {
      try {
        const fmts = await BarcodeDetector.getSupportedFormats();
        if (fmts.includes('qr_code')) this.detector = new BarcodeDetector({ formats: ['qr_code'] });
      } catch {}
    }
    if (!this.detector) await this.cargarJsQR();
    this.mantenerPantalla();
    this.bucle();
  },

  cargarJsQR() {
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
      s.onload = () => { this.jsQR = window.jsQR; ok(); };
      s.onerror = () => mal(new Error('No se pudo cargar el lector de QR'));
      document.head.appendChild(s);
    });
  },

  async mantenerPantalla() {
    try { if ('wakeLock' in navigator) this.wakeLock = await navigator.wakeLock.request('screen'); } catch {}
  },

  // Varios QR en cuadro: gana el más cercano al centro (como codigoApuntado).
  elegir(codes, w, h) {
    let mejor = null, dist = Infinity;
    for (const c of codes) {
      const v = c.rawValue;
      if (!v) continue;
      const b = c.boundingBox;
      const dx = b.x + b.width / 2 - w / 2, dy = b.y + b.height / 2 - h / 2;
      const d = dx * dx + dy * dy;
      if (d < dist) { dist = d; mejor = v; }
    }
    return mejor;
  },

  async bucle() {
    const video = $('video');
    for (;;) {
      await new Promise((r) => setTimeout(r, 120));
      if (document.hidden || S.enPausa || S.cargando || video.readyState < 2) continue;
      try {
        let raw = null;
        if (this.detector) {
          const codes = await this.detector.detect(video);
          if (codes.length) raw = this.elegir(codes, video.videoWidth, video.videoHeight);
        } else if (this.jsQR) {
          // Solo el centro del cuadro: más rápido y apunta como el marco.
          const w = video.videoWidth, h = video.videoHeight, lado = Math.min(w, h) * 0.7;
          const c = this.canvas;
          c.width = c.height = 480;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(video, (w - lado) / 2, (h - lado) / 2, lado, lado, 0, 0, 480, 480);
          const r = this.jsQR(g.getImageData(0, 0, 480, 480).data, 480, 480, { inversionAttempts: 'dontInvert' });
          if (r) raw = r.data;
        }
        if (raw) alLeer(raw);
      } catch {}
    }
  },
};

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    Camara.mantenerPantalla();
    if (Sonido.ctx) Sonido.ctx.resume().catch(() => {});
  }
});

$('btnEmpezar').onclick = async () => {
  await Sonido.iniciar();
  try {
    await Camara.iniciar();
    $('inicio').classList.add('oculto');
  } catch (e) {
    estado('⚠ No se pudo abrir la cámara: ' + e.message + '. Revisa el permiso de cámara del navegador.', 'err');
  }
};
$('siguiente').onclick = leerSiguiente;

// ── Arranque ────────────────────────────────────────────────────────────────
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
Cola.pintar();
cargarLista();
if (Cola.pendientes()) Cola.procesar();
