// Interfaz web: dibuja el predio en 3D y reproduce la traza que devolvió la búsqueda.
// La página no ejecuta ningún algoritmo: pide resultados a servidor.py y solo los anima.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const COLORES_TIPO = ['#818cf8', '#fb923c', '#f472b6', '#22d3ee', '#34d399', '#facc15', '#94a3b8', '#c084fc'];
const COLOR_ALG = { ucs: '#94a3b8', greedy: '#fb923c', astar: '#22d3ee', wastar: '#c084fc', blf: '#f472b6' };

// Colores del tema actual: se leen de las variables CSS (estilos.css), así el canvas y el 3D
// cambian junto con el resto de la página.
const C = {};
function leerColores() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  Object.assign(C, {
    frontera: v('--frontera'), expandido: v('--expandido'), descartado: v('--descartado'),
    solucion: v('--solucion'), muerta: v('--muerta'), vacia: v('--vacia'), cursor: v('--cursor'),
    arista: v('--arista'), tenue: v('--tenue'), acento: v('--acento'), acento2: v('--acento-2'),
    suelo: v('--c-suelo'), calle: v('--c-calle'), lote: v('--c-lote'), parque: v('--c-parque'),
    lane: v('--c-lane'), rejilla: v('--c-rejilla'), borde3d: v('--c-borde3d'),
    oscuro: document.documentElement.dataset.tema !== 'claro',
  });
}
leerColores();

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
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);          // el fondo degradado lo pone el CSS de #vista
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
contenedor.appendChild(renderer.domElement);
const escena = new THREE.Scene();
const camara = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
const controles = new OrbitControls(camara, renderer.domElement);
controles.enableDamping = true;
controles.autoRotateSpeed = 1.4;

const luzAmbiente = new THREE.HemisphereLight(0xffffff, 0x222244, 1);
const sol = new THREE.DirectionalLight(0xffffff, 2);
sol.position.set(7, 14, 9);
sol.castShadow = true;
sol.shadow.mapSize.set(2048, 2048);
Object.assign(sol.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 50 });
sol.shadow.bias = -0.0004;
const luzCian = new THREE.PointLight(0x22d3ee, 30, 40);
luzCian.position.set(-9, 5, 8);
const luzVioleta = new THREE.PointLight(0x8b5cf6, 30, 40);
luzVioleta.position.set(9, 4, -8);
escena.add(luzAmbiente, sol, luzCian, luzVioleta);

function ajustarLuces() {
  const osc = C.oscuro;
  luzAmbiente.color.set(osc ? '#b9c7ff' : '#ffffff');
  luzAmbiente.groundColor.set(osc ? '#161b38' : '#aab4d4');
  luzAmbiente.intensity = osc ? 1.15 : 1.9;
  sol.intensity = osc ? 2.3 : 2.6;
  luzCian.intensity = osc ? 38 : 6;
  luzVioleta.intensity = osc ? 34 : 6;
}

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
    if (o.userData.propio) o.geometry?.dispose();   // los materiales son compartidos (ver `mat`)
  }
}

// Materiales compartidos: se recrean al cambiar de tema.
const mat = {};
function construirMateriales() {
  for (const m of Object.values(mat)) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
  const osc = C.oscuro;
  mat.tipo = COLORES_TIPO.map((c) => new THREE.MeshStandardMaterial({
    color: c, roughness: 0.4, metalness: 0.1, emissive: c, emissiveIntensity: osc ? 0.2 : 0.05 }));
  mat.borde = new THREE.LineBasicMaterial({ color: C.borde3d, transparent: true, opacity: osc ? 0.3 : 0.5 });
  mat.vacia = new THREE.MeshStandardMaterial({ color: C.vacia, transparent: true, opacity: 0.6, roughness: 0.6 });
  mat.muerta = new THREE.MeshStandardMaterial({
    color: C.muerta, emissive: C.muerta, emissiveIntensity: 0.9, transparent: true, opacity: 0.88, roughness: 0.4 });
  mat.cursor = new THREE.LineBasicMaterial({ color: C.cursor });
  mat.cursorRelleno = new THREE.MeshBasicMaterial({ color: C.cursor, transparent: true, opacity: 0.16, depthWrite: false });
  mat.suelo = new THREE.MeshStandardMaterial({ color: C.suelo, roughness: 0.85, metalness: 0.1 });
  mat.neon = new THREE.LineBasicMaterial({ color: C.acento, transparent: true, opacity: osc ? 0.7 : 0.45 });
  mat.calle = new THREE.MeshStandardMaterial({ color: C.calle, roughness: 0.95 });
  mat.lote = new THREE.MeshStandardMaterial({ color: C.lote, roughness: 0.8 });
  mat.parque = new THREE.MeshStandardMaterial({ color: C.parque, roughness: 0.9 });
  mat.lane = new THREE.MeshBasicMaterial({ color: C.lane });
  mat.tronco = new THREE.MeshStandardMaterial({ color: '#8a6a4b', roughness: 0.9 });
  mat.copa = new THREE.MeshStandardMaterial({ color: '#3fd07a', emissive: '#1f8f4d', emissiveIntensity: osc ? 0.35 : 0.1, roughness: 0.6 });
  mat.volumen = new THREE.MeshBasicMaterial({ color: C.acento2, transparent: true, opacity: osc ? 0.055 : 0.07, depthWrite: false });
  mat.volBorde = new THREE.LineBasicMaterial({ color: C.acento2, transparent: true, opacity: osc ? 0.32 : 0.4 });
}
construirMateriales();
ajustarLuces();

const geoVacia = new THREE.BoxGeometry(0.26, 0.26, 0.26);
const geoMuerta = new THREE.BoxGeometry(0.42, 0.42, 0.42);
const geoCursor = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.04, 1.04, 1.04));
const geoCursorRelleno = new THREE.BoxGeometry(1, 1, 1);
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

function dibujarBase(reencuadrar = true) {
  const e = ui.esc;
  limpiar(gBase); limpiar(gVolumen); limpiar(gPiezas); limpiar(gMarcas);
  const calles = new Set(e.calles.map(([x, y]) => `${x},${y}`));
  const parques = new Set(e.parques.map(([x, y]) => `${x},${y}`));

  // Suelo con borde de neón y rejilla de referencia
  const geoSuelo = new THREE.BoxGeometry(e.W + 0.8, 0.16, e.L + 0.8);
  const suelo = new THREE.Mesh(geoSuelo, mat.suelo);
  suelo.position.y = -0.1; suelo.receiveShadow = true; suelo.userData.propio = true;
  const neon = new THREE.LineSegments(new THREE.EdgesGeometry(geoSuelo), mat.neon);
  neon.position.copy(suelo.position); neon.userData.propio = true;
  const tamRejilla = Math.ceil(Math.max(e.W, e.L) + 12);
  const rejilla = new THREE.GridHelper(tamRejilla, tamRejilla, C.rejilla, C.rejilla);
  rejilla.position.y = -0.19;
  rejilla.material.transparent = true;
  rejilla.material.opacity = C.oscuro ? 0.5 : 0.7;
  rejilla.userData.propio = true;
  gBase.add(suelo, neon, rejilla);

  const geoLosa = new THREE.BoxGeometry(0.96, 0.05, 0.96);
  const geoTronco = new THREE.CylinderGeometry(0.05, 0.07, 0.3, 8);
  const geoCopa = new THREE.ConeGeometry(0.27, 0.62, 10);
  const geoCopaRedonda = new THREE.SphereGeometry(0.25, 14, 10);
  const geoLinea = new THREE.BoxGeometry(0.46, 0.012, 0.07);

  for (let y = 0; y < e.L; y++) {
    for (let x = 0; x < e.W; x++) {
      const k = `${x},${y}`;
      const p = centroCelda(x, y, 0);
      const esCalle = calles.has(k), esParque = parques.has(k);
      const losa = new THREE.Mesh(geoLosa, esCalle ? mat.calle : esParque ? mat.parque : mat.lote);
      losa.position.set(p.x, 0, p.z);
      losa.receiveShadow = true;
      gBase.add(losa);
      if (esCalle) {   // línea de carril en la dirección de la calle
        const horizontal = calles.has(`${x + 1},${y}`) || calles.has(`${x - 1},${y}`);
        const vertical = calles.has(`${x},${y + 1}`) || calles.has(`${x},${y - 1}`);
        if (horizontal || vertical) {
          const l = new THREE.Mesh(geoLinea, mat.lane);
          l.position.set(p.x, 0.032, p.z);
          if (!horizontal) l.rotation.y = Math.PI / 2;
          gBase.add(l);
        }
      }
      if (esParque) {
        const redondo = (x * 7 + y * 13) % 2 === 0;
        const tronco = new THREE.Mesh(geoTronco, mat.tronco); tronco.position.set(p.x, 0.18, p.z);
        const copa = new THREE.Mesh(redondo ? geoCopaRedonda : geoCopa, mat.copa);
        copa.position.set(p.x, redondo ? 0.52 : 0.62, p.z);
        tronco.castShadow = copa.castShadow = true;
        gBase.add(tronco, copa);
      }
      const alto = e.altura_max[y][x];
      if (!esCalle && !esParque && alto > 0) {
        const geo = new THREE.BoxGeometry(0.98, alto, 0.98);
        const caja = new THREE.Mesh(geo, mat.volumen); caja.position.set(p.x, alto / 2, p.z);
        const borde = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mat.volBorde);
        borde.position.copy(caja.position);
        caja.userData.propio = borde.userData.propio = true;
        gVolumen.add(caja, borde);
      }
    }
  }
  gVolumen.visible = $('ver-volumen').checked;

  if (reencuadrar) {
    const tam = Math.max(e.W, e.L, e.H * 1.6);
    camara.position.set(tam * 1.1, tam * 1.2, tam * 1.55);
    controles.target.set(0, e.H * 0.3, 0);
    controles.update();
  }
  dibujarLeyenda3d();
}

function dibujarLeyenda3d() {
  const e = ui.esc;
  const items = e.tipos.map((t, i) => [COLORES_TIPO[i % COLORES_TIPO.length], `${t.nombre} ${t.dims.join('×')} <b>×${t.cantidad}</b>`]);
  items.push([C.vacia, 'espacio sin usar'], [C.muerta, 'celda muerta (h_DL)'], [C.cursor, 'celda que se decide'],
    [C.calle, 'calle'], [C.parque, 'parque']);
  $('leyenda3d').innerHTML = items.map(([c, t]) => `<span><i style="background:${c};color:${c}"></i>${t}</span>`).join('');
}

// Dibuja el estado de un nodo: piezas del camino, celdas vacías, muertas y la siguiente celda a decidir.
const pop = { malla: null, borde: null, t0: 0, ultimaId: -1 };   // animación de la última pieza colocada
function dibujarNodo(n) {
  const e = ui.esc, r = ui.res;
  limpiar(gPiezas); limpiar(gMarcas);
  pop.malla = null;
  if (!r || n < 0) return;
  const total = e.W * e.L * e.H;
  const decidida = celdasProhibidas().slice();
  const camino = caminoA(n);
  let cerrado = false, ultima = -1, mUlt = null, bUlt = null;
  for (const id of camino) {
    const [, cod, arg] = r.nodos[id];
    if (cod === 1) {
      const [t, x, y, z, dx, dy, dz] = e.colocaciones[arg];
      const g = geoPieza(dx, dy, dz);
      const m = new THREE.Mesh(g.caja, mat.tipo[t % mat.tipo.length]);
      m.position.set(x + dx / 2 - e.W / 2, z + dz / 2, y + dy / 2 - e.L / 2);
      m.castShadow = m.receiveShadow = true;
      const b = new THREE.LineSegments(g.bordes, mat.borde);
      b.position.copy(m.position);
      gPiezas.add(m, b);
      ultima = arg; mUlt = m; bUlt = b;
      for (let k = z; k < z + dz; k++) for (let j = y; j < y + dy; j++) for (let i = x; i < x + dx; i++)
        decidida[i + e.W * (j + e.L * k)] = 1;
    } else if (cod === 2) {
      decidida[arg] = 2;
    } else if (cod === 3) {
      cerrado = true;
    }
  }
  if (mUlt && ultima !== pop.ultimaId) {   // la pieza recién colocada "aparece" con un rebote
    pop.malla = mUlt; pop.borde = bUlt; pop.t0 = performance.now();
  }
  pop.ultimaId = ultima;
  for (let i = 0; i < total; i++) {
    if (decidida[i] === 2 || (cerrado && decidida[i] === 0)) {
      const m = new THREE.Mesh(geoVacia, mat.vacia);
      m.position.copy(centroCelda(...coords(i)));
      gMarcas.add(m);
    }
  }
  if (cerrado) return;
  if ($('ver-muertas').checked && r.muertas[n]) {
    const bits = bitsDesdeHex(r.muertas[n], total);
    for (let i = 0; i < total; i++) if (bits[i]) {
      const m = new THREE.Mesh(geoMuerta, mat.muerta);
      m.position.copy(centroCelda(...coords(i)));
      gMarcas.add(m);
    }
  }
  const siguiente = decidida.indexOf(0);
  if (siguiente >= 0) {
    const pos = centroCelda(...coords(siguiente));
    const cur = new THREE.LineSegments(geoCursor, mat.cursor);
    const relleno = new THREE.Mesh(geoCursorRelleno, mat.cursorRelleno);
    cur.position.copy(pos); relleno.position.copy(pos);
    cur.userData.cursor = relleno.userData.cursor = true;
    gMarcas.add(relleno, cur);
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

// Pulso de las celdas muertas, el cursor y el rebote de la última pieza (solo decorativo).
function animarEscena(t) {
  const s = Math.sin(t / 260);
  mat.muerta.emissiveIntensity = 0.75 + 0.55 * s;
  mat.cursorRelleno.opacity = 0.16 + 0.1 * s;
  const k = 1 + 0.035 * s;
  for (const o of gMarcas.children) if (o.userData.cursor) o.scale.setScalar(k);
  if (pop.malla) {
    const u = Math.min(1, (performance.now() - pop.t0) / 380);
    const c1 = 1.70158, c3 = c1 + 1;
    const ease = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);   // easeOutBack
    const esc = 0.25 + 0.75 * ease;
    pop.malla.scale.setScalar(esc); pop.borde.scale.setScalar(esc);
    if (u >= 1) pop.malla = null;
  }
}

// ------------------------------------------------------------------ tema claro / oscuro
function aplicarTema(tema, guardar = true) {
  document.documentElement.dataset.tema = tema;
  if (guardar) { try { localStorage.setItem('tema', tema); } catch (e) { /* sin almacenamiento */ } }
  leerColores();
  construirMateriales();
  ajustarLuces();
  if (ui.esc) {
    dibujarBase(false);
    refrescar(true);
    repintarArbol();
  }
}
function alternarTema() {
  aplicarTema(document.documentElement.dataset.tema === 'claro' ? 'oscuro' : 'claro');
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
  $('btn-play').textContent = '▶'; $('btn-play').classList.remove('sonando');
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
  $('btn-play').textContent = '▶'; $('btn-play').classList.remove('sonando');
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
  controles.autoRotate = $('auto-rotar').checked;
  animarEscena(t);
  renderer.render(escena, camara);
}
requestAnimationFrame(cuadro);

function reproducir(si) {
  if (!ui.res) return;
  if (anim.terminado && si) reiniciarAnimacion();
  anim.reproduciendo = si;
  anim.ultimoT = null;
  $('btn-play').textContent = si ? '❚❚' : '▶';
  $('btn-play').classList.toggle('sonando', si);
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
  Object.assign(arbol, { prof, rango, porNivel, maxP, N, radio: N < 400 ? 3.4 : N < 4000 ? 2.3 : 1.4 });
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
  const pad = { l: 10, r: 10, t: 22, b: 20 };
  ctx.fillStyle = C.tenue; ctx.font = '11px system-ui';
  if (!ui.res || ms.length < 2) {
    ctx.fillText('Aparece al reproducir la búsqueda', pad.l, h / 2);
    return;
  }
  const maxY = Math.max(1, ...ms.map((m) => Math.max(m[1], m[2])));
  const X = (i) => pad.l + (i / anim.total) * (w - pad.l - pad.r);
  const Y = (v) => h - pad.b - (v / maxY) * (h - pad.t - pad.b);
  ctx.strokeStyle = C.arista; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  for (let k = 1; k <= 3; k++) {
    const yy = pad.t + ((h - pad.t - pad.b) * k) / 4;
    ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(w - pad.r, yy); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.moveTo(pad.l, h - pad.b); ctx.lineTo(w - pad.r, h - pad.b); ctx.stroke();
  for (const [k, color] of [[1, C.frontera], [2, C.expandido]]) {
    ctx.beginPath();
    ms.forEach((m, j) => (j ? ctx.lineTo(X(m[0]), Y(m[k])) : ctx.moveTo(X(m[0]), Y(m[k]))));
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    if (C.oscuro) { ctx.shadowColor = color; ctx.shadowBlur = 7; }
    ctx.stroke();
    ctx.shadowBlur = 0;
    const ult = ms[ms.length - 1];
    ctx.lineTo(X(ult[0]), h - pad.b); ctx.lineTo(X(ms[0][0]), h - pad.b); ctx.closePath();
    ctx.globalAlpha = 0.16; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = C.tenue;
  ctx.fillText(`máx. ${fmt(maxY)}`, pad.l, 13);
  ctx.textAlign = 'right';
  ctx.fillText(`evento ${fmt(anim.i)} de ${fmt(anim.total)}`, w - pad.r, h - 5);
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
  const apr = m.encontrado ? m.aprovechamiento : 0;
  const hero = `<div class="hero">
      <div class="centro">
        <svg class="anillo" viewBox="0 0 84 84" style="--p:${apr}"><circle class="pista" cx="42" cy="42" r="36"/><circle class="valor" cx="42" cy="42" r="36"/></svg>
        <div class="pct">${m.encontrado ? fmt(apr * 100, 0) + '%' : '—'}</div>
      </div>
      <div class="texto">
        <div class="et">Aprovechamiento</div>
        <div class="grande">${m.encontrado ? fmt(apr * 100, 1) + ' %' : 'sin solución'}</div>
        <div class="peq">${m.encontrado ? `${m.volumen_colocado} de ${e.utilizables} celdas ocupadas` : MOTIVO[m.motivo]}</div>
      </div>
    </div>`;
  div.innerHTML = hero + [
    tarjeta('Tiempo de búsqueda', `${fmt(m.tiempo_ms, 1)} ms`, 'destacada'),
    tarjeta('Con registro de traza', `${fmt(ui.res.tiempo_con_traza_ms, 1)} ms`),
    tarjeta('Costo (celdas sin usar)', fmt(m.costo)),
    tarjeta('Profundidad (pasos)', fmt(m.profundidad)),
    tarjeta('Nodos expandidos', fmt(m.expandidos), 'destacada'),
    tarjeta('Nodos generados', fmt(m.generados)),
    tarjeta('Frontera máxima', fmt(m.max_frontera)),
    tarjeta('Ramificación efectiva b*', fmt(m.b_efectivo, 3)),
    tarjeta(`${NOMBRE_ALG[m.algoritmo]} · ${NOMBRE_H[m.heuristica]}`, garantia,
      `ancha garantia ${m.encontrado ? (m.optimo_garantizado ? 'ok' : '') : 'mal'}`),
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

// Volumen (en celdas) de las piezas colocadas en el camino hasta el nodo n
function volumenEn(n) {
  let v = 0;
  for (const id of caminoA(n)) {
    const [, cod, arg] = ui.res.nodos[id];
    if (cod === 1) { const c = ui.esc.colocaciones[arg]; v += c[4] * c[5] * c[6]; }
  }
  return v;
}

function tarjetasAnimacion() {
  const div = $('tarjetas-animacion');
  if (!ui.res) { div.innerHTML = ''; return; }
  const n = anim.actual >= 0 ? anim.actual : 0;
  const [, , , g, h] = ui.res.nodos[n];
  const vol = volumenEn(n), util = ui.esc.utilizables;
  const pct = util ? Math.min(100, (100 * vol) / util) : 0;
  div.innerHTML = [
    tarjeta('Tiempo de animación', `${fmt(anim.tiempoAnim / 1000, 1)} s`),
    tarjeta('Eventos reproducidos', `${fmt((100 * anim.i) / Math.max(anim.total, 1), 0)} %`),
    tarjeta('Expandidos (mostrados)', fmt(anim.expandidos)),
    tarjeta('En frontera ahora', fmt(anim.enFrontera)),
    `<div class="tarjeta ancha"><div class="et">Espacio ocupado en este estado</div>
       <div class="val">${vol} / ${util} <small style="font-weight:500;color:var(--tenue)">celdas · ${fmt(pct, 0)} %</small></div>
       <div class="barra"><i style="width:${pct}%"></i></div></div>`,
    tarjeta(`Nodo #${fmt(n)}`, `g = ${g} · h = ${h} · f = ${fmt(valorF(g, h), 1)}`, 'ancha nodo'),
  ].join('');
}

function cinta() {
  const el = $('estado-busqueda');
  if (!ui.res) {
    el.className = 'cinta';
    el.innerHTML = ui.esc ? `Escenario listo: <b>${ui.esc.utilizables}</b> celdas utilizables. Elige un algoritmo y presiona <b>Buscar</b>.`
      : 'Carga un escenario y presiona <b>Buscar</b>.';
    return;
  }
  const n = anim.actual >= 0 ? anim.actual : 0;
  const piezas = caminoA(n).filter((id) => ui.res.nodos[id][1] === 1).length;
  if (anim.terminado && anim.meta) {
    const m = ui.res.metricas;
    el.className = 'cinta lista';
    el.innerHTML = `<b>Solución final:</b> ${piezas} módulos · ${fmt(m.aprovechamiento * 100, 1)} % aprovechado · ${m.costo} celdas sin usar · ${fmt(m.expandidos)} nodos expandidos`;
  } else if (anim.terminado) {
    el.className = 'cinta fallo';
    el.innerHTML = `<b>Sin solución</b> dentro del límite (${MOTIVO[ui.res.metricas.motivo]}). Se muestra el último estado expandido.`;
  } else {
    el.className = 'cinta' + (anim.reproduciendo ? ' activa' : '');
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
    const maximo = {
      tiempo_ms: Math.max(...ok.map((f) => f.tiempo_ms)),
      expandidos: Math.max(...ok.map((f) => f.expandidos)),
      costo: Math.max(...ok.map((f) => f.costo)),
    };
    const rel = (v, mx) => `${Math.round((100 * Math.log1p(v)) / Math.log1p(Math.max(mx, 1)))}%`;
    const celda = (f, k, txt) => `<td class="barra ${f.encontrado && f[k] === mejor[k] ? 'mejor' : ''}"
      style="--w:${f.encontrado ? rel(f[k], maximo[k]) : '0%'}">${txt}</td>`;
    $('comparar-escenario').textContent = d.escenario;
    $('tabla-comparar').innerHTML = `<tr><th>Algoritmo</th><th>Heurística</th><th>Resultado</th><th>Costo</th>
      <th>Aprovech.</th><th>Tiempo (ms)</th><th>Expandidos</th><th>Generados</th><th>Frontera máx.</th><th>b*</th></tr>` +
      filas.map((f) => `<tr><td><span class="chip" style="background:${COLOR_ALG[f.algoritmo]};box-shadow:0 0 8px ${COLOR_ALG[f.algoritmo]}"></span>${NOMBRE_ALG[f.algoritmo]}</td><td>${NOMBRE_H[f.heuristica]}</td>
        <td class="${f.encontrado ? 'estado-ok' : 'estado-mal'}">${f.encontrado ? (f.optimo_garantizado ? 'óptimo' : 'solución') : MOTIVO[f.motivo]}</td>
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
  if (ev.code === 'KeyT') alternarTema();
});
function repintarArbol() {   // vuelve a dibujar el árbol (cambio de tamaño o de tema)
  if (!ui.res) return;
  const est = anim.est;
  limpiarCanvas($('arbol'));
  for (let n = 0; n < est.length; n++) if (est[n]) pintarNodo(n, true);
  refrescar();
}
window.addEventListener('resize', repintarArbol);
$('btn-tema').onclick = alternarTema;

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
