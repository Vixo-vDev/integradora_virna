// Interfaz web: dibuja el predio en 3D y reproduce la traza que devolvió la búsqueda.
// La página no ejecuta ningún algoritmo: pide resultados a servidor.py y solo los anima.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const COLORES_TIPO = ['#8b7cf6', '#f39a4b', '#e96fa6', '#3fb3e6', '#29ad9c', '#c7a21f', '#7d8ea3', '#b86bd1'];
const C = {
  frontera: '#f2b705', expandido: '#2f6fe0', descartado: '#b3b9c1', solucion: '#179c55',
  muerta: '#e2483d', vacia: '#8a929c', cursor: '#f59e0b', arista: '#d3d8de',
};
const NOMBRE_NIVEL = { facil: 'Fácil (2D)', medio: 'Medio', dificil: 'Difícil', extremo: 'Extremo' };
const NOMBRE_ALG = { ucs: 'UCS', greedy: 'Greedy', astar: 'A*', wastar: 'Weighted A*', blf: 'Bottom-Left-Fill' };
const NOMBRE_H = { cero: 'h = 0', mochila: 'mochila', dl: 'h_DL', '-': '—' };
const MOTIVO = { meta: 'meta', limite_nodos: 'límite de nodos', limite_tiempo: 'límite de tiempo', sin_solucion: 'sin solución' };

const $ = (id) => document.getElementById(id);
const fmt = (x, d = 0) => (x === null || x === undefined) ? '—'
  : Number(x).toLocaleString('es-MX', { minimumFractionDigits: d, maximumFractionDigits: d });

// ------------------------------------------------------------------ estado de la página
const ui = { origen: 'generar', jsonSubido: null, esc: null, res: null, params: null };

async function api(ruta, cuerpo) {
  const r = await fetch(ruta, cuerpo === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  });
  const datos = await r.json();
  if (!r.ok) throw new Error(datos.error || r.statusText);
  return datos;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('oculto');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('oculto'), 5000);
}

function origenActual() {
  if (ui.origen === 'archivo') return { archivo: $('archivo').value };
  if (ui.origen === 'subir') {
    if (!ui.jsonSubido) throw new Error('Primero elige un archivo JSON.');
    return { json: ui.jsonSubido };
  }
  return { nivel: $('nivel').value, semilla: Number($('semilla').value) || 0 };
}

// ------------------------------------------------------------------ escena 3D
const contenedor = $('lienzo3d');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
contenedor.appendChild(renderer.domElement);
const escena = new THREE.Scene();
escena.background = new THREE.Color('#eef0f3');
const camara = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
const controles = new OrbitControls(camara, renderer.domElement);
controles.enableDamping = true;
escena.add(new THREE.HemisphereLight(0xffffff, 0x9aa3ae, 2.2));
const sol = new THREE.DirectionalLight(0xffffff, 1.8);
sol.position.set(6, 12, 8);
escena.add(sol);

const gBase = new THREE.Group(), gVolumen = new THREE.Group(), gPiezas = new THREE.Group(), gMarcas = new THREE.Group();
escena.add(gBase, gVolumen, gPiezas, gMarcas);

function redimensionar() {
  const w = contenedor.clientWidth, h = contenedor.clientHeight;
  renderer.setSize(w, h);
  camara.aspect = w / Math.max(h, 1);
  camara.updateProjectionMatrix();
}
new ResizeObserver(redimensionar).observe(contenedor);

function limpiar(grupo) {
  while (grupo.children.length) {
    const o = grupo.children.pop();
    if (o.userData.propio) { o.geometry?.dispose(); o.material?.dispose(); }
  }
}

// Materiales y geometrías compartidos (no se recrean en cada cuadro)
const matTipo = COLORES_TIPO.map((c) => new THREE.MeshLambertMaterial({ color: c }));
const matBorde = new THREE.LineBasicMaterial({ color: '#232a33', transparent: true, opacity: 0.55 });
const matVacia = new THREE.MeshLambertMaterial({ color: C.vacia, transparent: true, opacity: 0.55 });
const matMuerta = new THREE.MeshLambertMaterial({ color: C.muerta, transparent: true, opacity: 0.8 });
const matCursor = new THREE.LineBasicMaterial({ color: C.cursor });
const geoVacia = new THREE.BoxGeometry(0.26, 0.26, 0.26);
const geoMuerta = new THREE.BoxGeometry(0.42, 0.42, 0.42);
const geoCursor = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04));
const cacheGeo = new Map();
function geoPieza(dx, dy, dz) {
  const k = `${dx},${dy},${dz}`;
  if (!cacheGeo.has(k)) {
    const caja = new THREE.BoxGeometry(dx - 0.07, dz - 0.07, dy - 0.07);
    cacheGeo.set(k, { caja, bordes: new THREE.EdgesGeometry(caja) });
  }
  return cacheGeo.get(k);
}

// Celda (x, y, z) del modelo -> posición en la escena (y del modelo = profundidad, z = altura)
function centroCelda(x, y, z) {
  const e = ui.esc;
  return new THREE.Vector3(x - e.W / 2 + 0.5, z + 0.5, y - e.L / 2 + 0.5);
}
function coords(i) {
  const e = ui.esc;
  return [i % e.W, Math.floor(i / e.W) % e.L, Math.floor(i / (e.W * e.L))];
}

function dibujarBase() {
  const e = ui.esc;
  limpiar(gBase); limpiar(gVolumen); limpiar(gPiezas); limpiar(gMarcas);
  const calles = new Set(e.calles.map(([x, y]) => `${x},${y}`));
  const parques = new Set(e.parques.map(([x, y]) => `${x},${y}`));

  const suelo = new THREE.Mesh(new THREE.BoxGeometry(e.W + 0.6, 0.08, e.L + 0.6),
    new THREE.MeshLambertMaterial({ color: '#d4d9df' }));
  suelo.position.y = -0.06; suelo.userData.propio = true;
  gBase.add(suelo);

  const geoLosa = new THREE.BoxGeometry(0.96, 0.04, 0.96);
  const mCalle = new THREE.MeshLambertMaterial({ color: '#59626e' });
  const mParque = new THREE.MeshLambertMaterial({ color: '#8fcd8c' });
  const mLote = new THREE.MeshLambertMaterial({ color: '#f8f9fa' });
  const mTronco = new THREE.MeshLambertMaterial({ color: '#8a6a4b' });
  const mCopa = new THREE.MeshLambertMaterial({ color: '#3f9a4f' });
  const geoTronco = new THREE.CylinderGeometry(0.05, 0.06, 0.3, 8);
  const geoCopa = new THREE.SphereGeometry(0.24, 12, 10);
  const mVol = new THREE.MeshBasicMaterial({ color: '#1f5fd6', transparent: true, opacity: 0.05, depthWrite: false });
  const mVolBorde = new THREE.LineBasicMaterial({ color: '#1f5fd6', transparent: true, opacity: 0.16 });

  for (let y = 0; y < e.L; y++) {
    for (let x = 0; x < e.W; x++) {
      const k = `${x},${y}`;
      const p = centroCelda(x, y, 0);
      const esCalle = calles.has(k), esParque = parques.has(k);
      const losa = new THREE.Mesh(geoLosa, esCalle ? mCalle : esParque ? mParque : mLote);
      losa.position.set(p.x, 0, p.z);
      gBase.add(losa);
      if (esParque) {
        const tronco = new THREE.Mesh(geoTronco, mTronco); tronco.position.set(p.x, 0.17, p.z);
        const copa = new THREE.Mesh(geoCopa, mCopa); copa.position.set(p.x, 0.45, p.z);
        gBase.add(tronco, copa);
      }
      const alto = e.altura_max[y][x];
      if (!esCalle && !esParque && alto > 0) {
        const geo = new THREE.BoxGeometry(0.98, alto, 0.98);
        const caja = new THREE.Mesh(geo, mVol); caja.position.set(p.x, alto / 2, p.z);
        const borde = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mVolBorde);
        borde.position.copy(caja.position);
        caja.userData.propio = borde.userData.propio = true;
        gVolumen.add(caja, borde);
      }
    }
  }
  gVolumen.visible = $('ver-volumen').checked;

  const tam = Math.max(e.W, e.L, e.H * 1.6);
  camara.position.set(tam * 1.1, tam * 1.2, tam * 1.55);
  controles.target.set(0, e.H * 0.3, 0);
  controles.update();
  dibujarLeyenda3d();
}

function dibujarLeyenda3d() {
  const e = ui.esc;
  const items = e.tipos.map((t, i) => [COLORES_TIPO[i % COLORES_TIPO.length], `${t.nombre} ${t.dims.join('×')} <b>×${t.cantidad}</b>`]);
  items.push([C.vacia, 'espacio sin usar'], [C.muerta, 'celda muerta (h_DL)'], [C.cursor, 'celda que se decide'],
    ['#59626e', 'calle'], ['#8fcd8c', 'parque']);
  $('leyenda3d').innerHTML = items.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('');
}

// Dibuja el estado de un nodo: piezas del camino, celdas vacías, muertas y la siguiente celda a decidir.
function dibujarNodo(n) {
  const e = ui.esc, r = ui.res;
  limpiar(gPiezas); limpiar(gMarcas);
  if (!r || n < 0) return;
  const total = e.W * e.L * e.H;
  const decidida = celdasProhibidas().slice();
  const camino = caminoA(n);
  let cerrado = false;
  for (const id of camino) {
    const [, cod, arg] = r.nodos[id];
    if (cod === 1) {
      const [t, x, y, z, dx, dy, dz] = e.colocaciones[arg];
      const g = geoPieza(dx, dy, dz);
      const m = new THREE.Mesh(g.caja, matTipo[t % matTipo.length]);
      m.position.set(x + dx / 2 - e.W / 2, z + dz / 2, y + dy / 2 - e.L / 2);
      const b = new THREE.LineSegments(g.bordes, matBorde);
      b.position.copy(m.position);
      gPiezas.add(m, b);
      for (let k = z; k < z + dz; k++) for (let j = y; j < y + dy; j++) for (let i = x; i < x + dx; i++)
        decidida[i + e.W * (j + e.L * k)] = 1;
    } else if (cod === 2) {
      decidida[arg] = 2;
    } else if (cod === 3) {
      cerrado = true;
    }
  }
  for (let i = 0; i < total; i++) {
    if (decidida[i] === 2 || (cerrado && decidida[i] === 0)) {
      const m = new THREE.Mesh(geoVacia, matVacia);
      m.position.copy(centroCelda(...coords(i)));
      gMarcas.add(m);
    }
  }
  if (cerrado) return;
  if ($('ver-muertas').checked && r.muertas[n]) {
    const bits = bitsDesdeHex(r.muertas[n], total);
    for (let i = 0; i < total; i++) if (bits[i]) {
      const m = new THREE.Mesh(geoMuerta, matMuerta);
      m.position.copy(centroCelda(...coords(i)));
      gMarcas.add(m);
    }
  }
  const siguiente = decidida.indexOf(0);
  if (siguiente >= 0) {
    const cur = new THREE.LineSegments(geoCursor, matCursor);
    cur.position.copy(centroCelda(...coords(siguiente)));
    gMarcas.add(cur);
  }
}

let _prohibidas = null;
function celdasProhibidas() {
  if (!_prohibidas) {
    const e = ui.esc;
    _prohibidas = bitsDesdeHex(e.prohibidas, e.W * e.L * e.H).map((b) => (b ? 3 : 0));
  }
  return _prohibidas;
}
function bitsDesdeHex(hex, n) {
  const out = new Uint8Array(n);
  let v = BigInt('0x' + (hex || '0'));
  for (let i = 0; i < n && v > 0n; i++) { out[i] = Number(v & 1n); v >>= 1n; }
  return out;
}

// ------------------------------------------------------------------ animación de la traza
const anim = {};
function reiniciarAnimacion() {
  const r = ui.res;
  Object.assign(anim, {
    i: 0, total: r ? r.eventos.length / 2 : 0, est: new Uint8Array(r ? r.nodos.length : 0),
    enFrontera: 0, expandidos: 0, descartados: 0, actual: -1, dibujado: -2, terminado: false,
    reproduciendo: false, tiempoAnim: 0, ultimoT: null, acumulado: 0, muestras: [], meta: false,
  });
  $('btn-play').textContent = '▶';
  $('aviso').classList.add('oculto');
  if (r) prepararArbol();
  limpiarCanvas($('arbol')); limpiarCanvas($('arbol-capa'));
  dibujarGrafica();
  refrescar(true);
}

function velocidad() {
  const v = Number($('velocidad').value);
  return Math.max(1, Math.round(Math.pow(10, (v / 100) * 4)));  // 1 … 10 000 eventos/s
}

function procesarEvento() {
  const ev = ui.res.eventos, cod = ev[2 * anim.i], n = ev[2 * anim.i + 1];
  anim.i++;
  const antes = anim.est[n];
  if (cod === 0) {
    anim.est[n] = 1; anim.enFrontera++;
    pintarNodo(n, true);
  } else if (cod === 1) {
    if (antes === 1) anim.enFrontera--;
    anim.est[n] = 2; anim.expandidos++; anim.actual = n;
    pintarNodo(n);
  } else if (cod === 2) {
    if (antes === 1) anim.enFrontera--;
    anim.est[n] = 3; anim.descartados++;
    pintarNodo(n);
  } else if (cod === 3) {
    if (antes === 1) anim.enFrontera--;
    anim.actual = n; anim.meta = true;
    marcarSolucion(n);
  }
  if (anim.i % Math.max(1, Math.floor(anim.total / 600)) === 0) anim.muestras.push([anim.i, anim.enFrontera, anim.expandidos]);
  return cod;
}

function finalizar() {
  if (anim.terminado) return;
  anim.terminado = true;
  anim.reproduciendo = false;
  $('btn-play').textContent = '▶';
  anim.muestras.push([anim.i, anim.enFrontera, anim.expandidos]);
  const m = ui.res.metricas, aviso = $('aviso');
  if (anim.meta) {
    aviso.className = 'aviso exito';
    aviso.textContent = `Solución: ${fmt(m.aprovechamiento * 100, 1)} % aprovechado · ${m.costo} celdas sin usar`;
    setTimeout(() => aviso.classList.add('oculto'), 3500);
  } else {
    aviso.className = 'aviso fallo';
    aviso.textContent = `Sin solución: se alcanzó el ${MOTIVO[m.motivo]}`;
  }
}

function avanzar(hasta) {   // hasta: 'expandir' | 'todo'
  if (!ui.res || anim.terminado) return;
  while (anim.i < anim.total) {
    const cod = procesarEvento();
    if (hasta === 'expandir' && (cod === 1 || cod === 3)) break;
  }
  if (anim.i >= anim.total) finalizar();
  refrescar();
}

function cuadro(t) {
  requestAnimationFrame(cuadro);
  controles.update();
  if (anim.reproduciendo && !anim.terminado) {
    const dt = anim.ultimoT === null ? 0 : t - anim.ultimoT;
    anim.ultimoT = t;
    anim.tiempoAnim += dt;
    anim.acumulado += (dt / 1000) * velocidad();
    let k = Math.floor(anim.acumulado);
    anim.acumulado -= k;
    const t0 = performance.now();
    while (k-- > 0 && anim.i < anim.total) {
      procesarEvento();
      if (performance.now() - t0 > 10) { anim.acumulado = 0; break; }  // no congelar la página
    }
    if (anim.i >= anim.total) finalizar();
    refrescar();
  }
  renderer.render(escena, camara);
}
requestAnimationFrame(cuadro);

function reproducir(si) {
  if (!ui.res) return;
  if (anim.terminado && si) reiniciarAnimacion();
  anim.reproduciendo = si;
  anim.ultimoT = null;
  $('btn-play').textContent = si ? 'Pausa' : '▶';
}

function refrescar(forzar = false) {
  if (ui.res && (forzar || anim.actual !== anim.dibujado)) {
    dibujarNodo(anim.actual >= 0 ? anim.actual : 0);
    anim.dibujado = anim.actual;
  }
  dibujarCapaArbol();
  dibujarGrafica();
  tarjetasAnimacion();
  cinta();
}

// ------------------------------------------------------------------ árbol de búsqueda
const arbol = {};
function ajustarCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight || Number(c.getAttribute('height'));
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
function limpiarCanvas(c) { const { ctx, w, h } = ajustarCanvas(c); ctx.clearRect(0, 0, w, h); }

function prepararArbol() {
  // Orden DFS: cada subárbol queda contiguo, así las ramas no se cruzan.
  const nodos = ui.res.nodos, N = nodos.length;
  const prof = new Int32Array(N), nHijos = new Int32Array(N);
  for (let i = 1; i < N; i++) { prof[i] = prof[nodos[i][0]] + 1; nHijos[nodos[i][0]]++; }
  const inicio = new Int32Array(N + 1);
  for (let i = 0; i < N; i++) inicio[i + 1] = inicio[i] + nHijos[i];
  const hijos = new Int32Array(Math.max(N - 1, 0)), lleno = inicio.slice(0, N);
  for (let i = 1; i < N; i++) hijos[lleno[nodos[i][0]]++] = i;
  let maxP = 0;
  for (let i = 0; i < N; i++) if (prof[i] > maxP) maxP = prof[i];
  const porNivel = new Int32Array(maxP + 1), rango = new Int32Array(N);
  const pila = N ? [0] : [];
  while (pila.length) {
    const v = pila.pop();
    rango[v] = porNivel[prof[v]]++;
    for (let k = inicio[v + 1] - 1; k >= inicio[v]; k--) pila.push(hijos[k]);
  }
  Object.assign(arbol, { prof, rango, porNivel, maxP, N, radio: N < 400 ? 3 : N < 4000 ? 2 : 1.2 });
}

function posNodo(n, w, h) {
  const pad = 8;
  const x = pad + (arbol.maxP ? arbol.prof[n] / arbol.maxP : 0.5) * (w - 2 * pad);
  const y = pad + ((arbol.rango[n] + 0.5) / arbol.porNivel[arbol.prof[n]]) * (h - 2 * pad);
  return [x, y];
}

function pintarNodo(n, nuevo = false) {
  const c = $('arbol'), ctx = c.getContext('2d'), w = c.clientWidth, h = c.clientHeight;
  const [x, y] = posNodo(n, w, h);
  if (nuevo && arbol.N < 1500 && n > 0) {
    const [px, py] = posNodo(ui.res.nodos[n][0], w, h);
    ctx.strokeStyle = C.arista; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y); ctx.stroke();
  }
  ctx.fillStyle = [C.descartado, C.frontera, C.expandido, C.descartado, C.solucion][anim.est[n]];
  const r = arbol.radio;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function caminoA(n) {
  const ids = [];
  while (n >= 0) { ids.push(n); n = ui.res.nodos[n][0]; }
  return ids.reverse();
}

function marcarSolucion(n) {
  for (const id of caminoA(n)) { anim.est[id] = 4; pintarNodo(id); }
}

function dibujarCapaArbol() {
  const c = $('arbol-capa');
  const { ctx, w, h } = ajustarCanvas(c);
  ctx.clearRect(0, 0, w, h);
  if (!ui.res || anim.actual < 0) return;
  const camino = caminoA(anim.actual);
  ctx.strokeStyle = anim.meta ? C.solucion : C.expandido;
  ctx.lineWidth = anim.meta ? 3 : 2;
  ctx.beginPath();
  camino.forEach((id, k) => { const [x, y] = posNodo(id, w, h); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  const [x, y] = posNodo(anim.actual, w, h);
  ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
}

// ------------------------------------------------------------------ gráfica
function dibujarGrafica() {
  const { ctx, w, h } = ajustarCanvas($('grafica'));
  ctx.clearRect(0, 0, w, h);
  const ms = anim.muestras || [];
  const pad = { l: 8, r: 8, t: 18, b: 16 };
  ctx.fillStyle = '#66707c'; ctx.font = '11px system-ui';
  if (!ui.res || ms.length < 2) {
    ctx.fillText('Aparece al reproducir la búsqueda', pad.l, h / 2);
    return;
  }
  const maxY = Math.max(1, ...ms.map((m) => Math.max(m[1], m[2])));
  const X = (i) => pad.l + (i / anim.total) * (w - pad.l - pad.r);
  const Y = (v) => h - pad.b - (v / maxY) * (h - pad.t - pad.b);
  ctx.strokeStyle = '#e3e7eb'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b); ctx.stroke();
  for (const [k, color] of [[1, C.frontera], [2, C.expandido]]) {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    ms.forEach((m, j) => (j ? ctx.lineTo(X(m[0]), Y(m[k])) : ctx.moveTo(X(m[0]), Y(m[k]))));
    ctx.stroke();
  }
  ctx.fillStyle = '#66707c';
  ctx.fillText(`máx. ${fmt(maxY)}`, pad.l, 12);
  ctx.textAlign = 'right';
  ctx.fillText(`evento ${fmt(anim.i)} de ${fmt(anim.total)}`, w - pad.r, h - 3);
  ctx.textAlign = 'left';
}

// ------------------------------------------------------------------ métricas y textos
function tarjeta(et, val, cls = '') {
  return `<div class="tarjeta ${cls}"><div class="et">${et}</div><div class="val">${val}</div></div>`;
}

function tarjetasBusqueda() {
  const div = $('tarjetas-busqueda');
  if (!ui.res) { div.innerHTML = tarjeta('Sin búsqueda todavía', '—', 'ancha'); return; }
  const m = ui.res.metricas, e = ui.esc;
  const garantia = !m.encontrado ? `No terminó (${MOTIVO[m.motivo]})`
    : m.optimo_garantizado ? 'Óptimo garantizado' : 'Solución, sin garantía de óptimo';
  div.innerHTML = [
    tarjeta('Tiempo de búsqueda', `${fmt(m.tiempo_ms, 1)} ms`, 'destacada'),
    tarjeta('Con registro de traza', `${fmt(ui.res.tiempo_con_traza_ms, 1)} ms`),
    tarjeta('Aprovechamiento', m.encontrado ? `${fmt(m.aprovechamiento * 100, 1)} %` : '—', 'destacada'),
    tarjeta('Costo (celdas sin usar)', fmt(m.costo)),
    tarjeta('Volumen colocado', m.encontrado ? `${m.volumen_colocado} / ${e.utilizables}` : '—'),
    tarjeta('Profundidad (pasos)', fmt(m.profundidad)),
    tarjeta('Nodos expandidos', fmt(m.expandidos)),
    tarjeta('Nodos generados', fmt(m.generados)),
    tarjeta('Frontera máxima', fmt(m.max_frontera)),
    tarjeta('Ramificación efectiva b*', fmt(m.b_efectivo, 3)),
    tarjeta(`${NOMBRE_ALG[m.algoritmo]} · ${NOMBRE_H[m.heuristica]}`, garantia, 'ancha'),
  ].join('');
}

function valorF(g, h) {
  const p = ui.params || {};
  switch (p.algoritmo) {
    case 'ucs': case 'blf': return g;
    case 'greedy': return h;
    case 'wastar': return g + p.w * h;
    default: return g + h;
  }
}

function tarjetasAnimacion() {
  const div = $('tarjetas-animacion');
  if (!ui.res) { div.innerHTML = ''; return; }
  const n = anim.actual >= 0 ? anim.actual : 0;
  const [, , , g, h] = ui.res.nodos[n];
  div.innerHTML = [
    tarjeta('Tiempo de animación', `${fmt(anim.tiempoAnim / 1000, 1)} s`),
    tarjeta('Eventos reproducidos', `${fmt((100 * anim.i) / Math.max(anim.total, 1), 0)} %`),
    tarjeta('Expandidos (mostrados)', fmt(anim.expandidos)),
    tarjeta('En frontera ahora', fmt(anim.enFrontera)),
    tarjeta(`Nodo #${fmt(n)}`, `g = ${g} · h = ${h} · f = ${fmt(valorF(g, h), 1)}`, 'ancha'),
  ].join('');
}

function cinta() {
  const el = $('estado-busqueda');
  if (!ui.res) {
    el.innerHTML = ui.esc ? `Escenario listo: <b>${ui.esc.utilizables}</b> celdas utilizables. Elige un algoritmo y presiona <b>Buscar</b>.`
      : 'Carga un escenario y presiona <b>Buscar</b>.';
    return;
  }
  const n = anim.actual >= 0 ? anim.actual : 0;
  const piezas = caminoA(n).filter((id) => ui.res.nodos[id][1] === 1).length;
  if (anim.terminado && anim.meta) {
    const m = ui.res.metricas;
    el.innerHTML = `<b>Solución final:</b> ${piezas} módulos · ${fmt(m.aprovechamiento * 100, 1)} % aprovechado · ${m.costo} celdas sin usar · ${fmt(m.expandidos)} nodos expandidos`;
  } else if (anim.terminado) {
    el.innerHTML = `<b>Sin solución</b> dentro del límite (${MOTIVO[ui.res.metricas.motivo]}). Se muestra el último estado expandido.`;
  } else {
    el.innerHTML = `Expandiendo nodo <b>#${fmt(n)}</b> · profundidad ${arbol.prof ? arbol.prof[n] : 0} · ${piezas} módulos colocados`;
  }
}

function infoEscenario() {
  const e = ui.esc;
  $('nombre-escenario').textContent = `${e.nombre} · ${e.W}×${e.L}×${e.H}`;
  $('info-escenario').innerHTML = [
    ['Predio', `${e.W} × ${e.L} × ${e.H}`], ['Celdas utilizables', e.utilizables],
    ['Volumen del inventario', e.volumen_inventario], ['Colocaciones válidas', fmt(e.colocaciones.length)],
  ].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
}

// ------------------------------------------------------------------ acciones
function ponerEscenario(esc) {
  ui.esc = esc;
  _prohibidas = null;
  infoEscenario();
  dibujarBase();
}

function ocupado(si, texto = 'Buscando…') {
  $('cargando').classList.toggle('oculto', !si);
  $('cargando').querySelector('span').textContent = texto;
  for (const id of ['btn-buscar', 'btn-comparar', 'btn-cargar']) $(id).disabled = si;
}

async function cargarEscenario() {
  try {
    ocupado(true, 'Cargando escenario…');
    ponerEscenario(await api('/api/escenario', { origen: origenActual() }));
    ui.res = null;
    reiniciarAnimacion();
    tarjetasBusqueda();
  } catch (err) { toast(err.message); } finally { ocupado(false); }
}

async function ejecutarBusqueda() {
  try {
    const params = {
      origen: origenActual(), algoritmo: $('algoritmo').value, heuristica: $('heuristica').value,
      w: Number($('w').value) || 1.5, max_nodos: Number($('max-nodos').value) || 50000,
      limite_s: Number($('limite-s').value) || 20,
    };
    ocupado(true, `Buscando con ${NOMBRE_ALG[params.algoritmo]}…`);
    const datos = await api('/api/buscar', params);
    ui.params = params;
    ponerEscenario(datos.escenario);
    ui.res = datos.resultado;
    if (!ui.res.muertas_completas) toast('Traza grande: las celdas muertas solo se calculan hasta 20 000 expansiones.');
    tarjetasBusqueda();
    reiniciarAnimacion();
    reproducir(true);
  } catch (err) { toast(err.message); } finally { ocupado(false); }
}

async function comparar() {
  try {
    ocupado(true, 'Corriendo los 6 algoritmos…');
    const d = await api('/api/comparar', {
      origen: origenActual(), w: Number($('w').value) || 1.5,
      max_nodos: Number($('max-nodos').value) || 50000, limite_s: Number($('limite-s').value) || 20,
    });
    const filas = d.filas;
    const ok = filas.filter((f) => f.encontrado);
    const mejor = {
      costo: Math.min(...ok.map((f) => f.costo)),
      tiempo_ms: Math.min(...ok.map((f) => f.tiempo_ms)),
      expandidos: Math.min(...ok.map((f) => f.expandidos)),
    };
    const celda = (f, k, txt) => `<td class="${f.encontrado && f[k] === mejor[k] ? 'mejor' : ''}">${txt}</td>`;
    $('comparar-escenario').textContent = d.escenario;
    $('tabla-comparar').innerHTML = `<tr><th>Algoritmo</th><th>Heurística</th><th>Resultado</th><th>Costo</th>
      <th>Aprovech.</th><th>Tiempo (ms)</th><th>Expandidos</th><th>Generados</th><th>Frontera máx.</th><th>b*</th></tr>` +
      filas.map((f) => `<tr><td>${NOMBRE_ALG[f.algoritmo]}</td><td>${NOMBRE_H[f.heuristica]}</td>
        <td>${f.encontrado ? (f.optimo_garantizado ? 'óptimo' : 'solución') : MOTIVO[f.motivo]}</td>
        ${celda(f, 'costo', fmt(f.costo))}<td>${f.encontrado ? fmt(f.aprovechamiento * 100, 1) + ' %' : '—'}</td>
        ${celda(f, 'tiempo_ms', fmt(f.tiempo_ms, 1))}${celda(f, 'expandidos', fmt(f.expandidos))}
        <td>${fmt(f.generados)}</td><td>${fmt(f.max_frontera)}</td><td>${fmt(f.b_efectivo, 3)}</td></tr>`).join('');
    $('modal-comparar').classList.remove('oculto');
  } catch (err) { toast(err.message); } finally { ocupado(false); }
}

function descargarEscenario() {
  if (!ui.esc) return;
  const blob = new Blob([JSON.stringify(ui.esc.definicion, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (ui.esc.nombre || 'escenario').replace(/[^\w-]+/g, '_') + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function actualizarCamposAlgoritmo() {
  const alg = $('algoritmo').value;
  $('campo-heuristica').classList.toggle('oculto', alg === 'ucs' || alg === 'blf');
  $('campo-w').classList.toggle('oculto', alg !== 'wastar');
}

// ------------------------------------------------------------------ eventos de la página
document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => {
  ui.origen = b.dataset.origen;
  document.querySelectorAll('.pestana').forEach((x) => x.classList.toggle('activa', x === b));
  document.querySelectorAll('.origen').forEach((x) => x.classList.toggle('oculto', x.dataset.origen !== ui.origen));
}));
$('subir').addEventListener('change', async (ev) => {
  const f = ev.target.files[0];
  if (!f) return;
  try { ui.jsonSubido = JSON.parse(await f.text()); cargarEscenario(); } catch { toast('El archivo no es un JSON válido.'); }
});
$('btn-cargar').onclick = cargarEscenario;
$('btn-descargar').onclick = descargarEscenario;
$('btn-buscar').onclick = ejecutarBusqueda;
$('btn-comparar').onclick = comparar;
$('btn-cerrar-comparar').onclick = () => $('modal-comparar').classList.add('oculto');
$('btn-play').onclick = () => reproducir(!anim.reproduciendo);
$('btn-paso').onclick = () => { reproducir(false); avanzar('expandir'); };
$('btn-final').onclick = () => { reproducir(false); avanzar('todo'); };
$('btn-reiniciar').onclick = () => ui.res && reiniciarAnimacion();
$('algoritmo').onchange = actualizarCamposAlgoritmo;
$('velocidad').oninput = () => { $('vel-texto').textContent = fmt(velocidad()); };
$('ver-muertas').onchange = () => refrescar(true);
$('ver-volumen').onchange = () => { gVolumen.visible = $('ver-volumen').checked; };
document.addEventListener('keydown', (ev) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (ev.code === 'Space') { ev.preventDefault(); reproducir(!anim.reproduciendo); }
  if (ev.code === 'ArrowRight') { ev.preventDefault(); reproducir(false); avanzar('expandir'); }
});
window.addEventListener('resize', () => {   // los canvas se redibujan a su nuevo tamaño
  if (!ui.res) return;
  const est = anim.est;
  limpiarCanvas($('arbol'));
  for (let n = 0; n < est.length; n++) if (est[n]) pintarNodo(n);
  refrescar();
});

// ------------------------------------------------------------------ inicio
(async function iniciar() {
  try {
    const op = await api('/api/opciones');
    $('nivel').innerHTML = op.niveles.map((n) => `<option value="${n}">${NOMBRE_NIVEL[n] || n}</option>`).join('');
    $('nivel').value = op.niveles.includes('medio') ? 'medio' : op.niveles[0];
    $('archivo').innerHTML = op.archivos.map((a) => `<option>${a}</option>`).join('');
    $('vel-texto').textContent = fmt(velocidad());
    actualizarCamposAlgoritmo();
    tarjetasBusqueda();
    await cargarEscenario();
  } catch (err) {
    toast('No se pudo conectar con servidor.py: ' + err.message);
  }
})();
