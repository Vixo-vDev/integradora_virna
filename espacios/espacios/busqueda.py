"""Algoritmos de búsqueda y métricas.

Todos los algoritmos de "primero el mejor" comparten un solo bucle; solo cambia f(n):
  UCS:          f = g
  Greedy:       f = h
  A*:           f = g + h
  Weighted A*:  f = g + w·h   (el costo encontrado es a lo más w veces el óptimo si h es admisible)
Además, Bottom-Left-Fill (BLF) es la heurística constructiva clásica de la literatura de
empaquetamiento: en cada celda coloca la pieza más grande que quepa, sin retroceder.

El cronómetro mide solo la búsqueda. Si se pide la traza (para la interfaz), se guardan eventos
en una lista; la interfaz los reproduce después con su propio reloj, así el tiempo de búsqueda
y el de animación nunca se mezclan.
"""
from __future__ import annotations

import heapq
import itertools
import time
from dataclasses import dataclass, field

from .heuristicas import Heuristicas
from .problema import Accion, Estado, Problema

ALGORITMOS = ("ucs", "greedy", "astar", "wastar", "blf")


@dataclass
class Evento:
    """Un paso de la búsqueda, para animarlo después."""
    tipo: str        # "frontera" (entra a la frontera), "expandir", "descartar" (duplicado peor), "meta"
    nodo: int
    padre: int = -1
    g: int = 0
    h: int = 0


@dataclass
class Resultado:
    algoritmo: str
    heuristica: str
    escenario: str
    encontrado: bool
    motivo: str                    # "meta", "limite_nodos", "limite_tiempo", "sin_solucion"
    optimo_garantizado: bool
    costo: int | None              # celdas desperdiciadas
    volumen_colocado: int | None
    aprovechamiento: float | None  # volumen colocado / celdas utilizables
    tiempo_ms: float               # solo búsqueda
    expandidos: int
    generados: int
    max_frontera: int
    profundidad: int | None        # número de acciones de la solución
    b_efectivo: float | None       # factor de ramificación efectivo
    colocadas: list[int] = field(default_factory=list)   # ids de colocaciones de la solución
    acciones: list[Accion] = field(default_factory=list)
    estado_final: Estado | None = None
    traza: list[Evento] | None = None
    nodos: list[tuple[Estado, int, Accion | None, int, int]] | None = None  # (estado, padre, acción, g, h)

    def resumen(self) -> dict:
        return {k: getattr(self, k) for k in (
            "algoritmo", "heuristica", "escenario", "encontrado", "motivo", "optimo_garantizado",
            "costo", "volumen_colocado", "aprovechamiento", "tiempo_ms", "expandidos", "generados",
            "max_frontera", "profundidad", "b_efectivo")}


def factor_ramificacion(generados: int, d: int | None) -> float | None:
    """Resuelve N + 1 = 1 + b + b² + … + b^d por bisección (Russell y Norvig)."""
    if not d or generados <= 0:
        return None
    objetivo = generados + 1

    def total(b: float) -> float:
        return float(d + 1) if abs(b - 1.0) < 1e-12 else (b ** (d + 1) - 1) / (b - 1)

    lo, hi = 1e-9, max(2.0, float(generados))
    for _ in range(200):
        mid = (lo + hi) / 2
        if total(mid) < objetivo:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def buscar(problema: Problema, algoritmo: str = "astar", heuristica: str = "dl", w: float = 1.5,
           max_expandidos: int = 2_000_000, limite_s: float = 60.0, con_traza: bool = False,
           heur: Heuristicas | None = None, inicio: Estado | None = None) -> Resultado:
    if algoritmo == "blf":
        return bottom_left_fill(problema, con_traza=con_traza)
    if algoritmo not in ("ucs", "greedy", "astar", "wastar"):
        raise ValueError(f"Algoritmo desconocido: {algoritmo}")

    if algoritmo == "ucs":
        heuristica = "cero"
    heur = heur or Heuristicas(problema)
    h_fn = heur.funcion(heuristica)

    def prioridad(g: int, h: int) -> float:
        if algoritmo == "ucs":
            return g
        if algoritmo == "greedy":
            return h
        if algoritmo == "astar":
            return g + h
        return g + w * h

    traza: list[Evento] | None = [] if con_traza else None
    # Nodos en arreglos paralelos: estado, padre, acción, g, h
    nodos: list[tuple[Estado, int, Accion | None, int, int]] = []
    mejor_g: dict[Estado, int] = {}
    cerrados: set[Estado] = set()
    frontera: list = []
    contador = itertools.count()

    t0 = time.perf_counter()
    s0 = inicio or problema.estado_inicial()
    h0 = h_fn(s0)
    nodos.append((s0, -1, None, 0, h0))
    mejor_g[s0] = 0
    # Desempate: menor f, luego menor h (más cerca de la meta), luego FIFO
    heapq.heappush(frontera, (prioridad(0, h0), h0, next(contador), 0))
    if traza is not None:
        traza.append(Evento("frontera", 0, -1, 0, h0))

    expandidos = generados = 0
    max_frontera = 1
    motivo = "sin_solucion"
    meta_id = -1

    while frontera:
        _, _, _, nid = heapq.heappop(frontera)
        s, padre, acc, g, h = nodos[nid]
        if s in cerrados or g > mejor_g.get(s, g):
            if traza is not None:
                traza.append(Evento("descartar", nid, padre, g, h))
            continue
        if problema.es_meta(s):
            motivo, meta_id = "meta", nid
            if traza is not None:
                traza.append(Evento("meta", nid, padre, g, h))
            break
        if expandidos >= max_expandidos:
            motivo = "limite_nodos"
            break
        if (expandidos & 255) == 0 and time.perf_counter() - t0 > limite_s:
            motivo = "limite_tiempo"
            break

        cerrados.add(s)
        expandidos += 1
        if traza is not None:
            traza.append(Evento("expandir", nid, padre, g, h))

        for a, hijo, costo in problema.sucesores(s):
            generados += 1
            g2 = g + costo
            if hijo in cerrados or g2 >= mejor_g.get(hijo, 1 << 60):
                continue
            mejor_g[hijo] = g2
            h2 = h_fn(hijo)
            hid = len(nodos)
            nodos.append((hijo, nid, a, g2, h2))
            heapq.heappush(frontera, (prioridad(g2, h2), h2, next(contador), hid))
            if traza is not None:
                traza.append(Evento("frontera", hid, nid, g2, h2))
        max_frontera = max(max_frontera, len(frontera))

    tiempo_ms = (time.perf_counter() - t0) * 1000.0

    optimo = algoritmo in ("ucs", "astar")  # con h consistente
    res = Resultado(
        algoritmo=algoritmo, heuristica=heuristica, escenario=problema.esc.nombre,
        encontrado=meta_id >= 0, motivo=motivo, optimo_garantizado=optimo and meta_id >= 0,
        costo=None, volumen_colocado=None, aprovechamiento=None, tiempo_ms=tiempo_ms,
        expandidos=expandidos, generados=generados, max_frontera=max_frontera,
        profundidad=None, b_efectivo=None, traza=traza, nodos=nodos if con_traza else None,
    )
    if meta_id >= 0:
        acciones = []
        k = meta_id
        while nodos[k][1] >= 0:
            acciones.append(nodos[k][2])
            k = nodos[k][1]
        acciones.reverse()
        final = nodos[meta_id][0]
        res.acciones = acciones
        res.colocadas = [a.colocacion for a in acciones if a.tipo == "colocar"]
        res.estado_final = final
        res.costo = nodos[meta_id][3]
        res.volumen_colocado = final.llenas.bit_count()
        res.aprovechamiento = problema.aprovechamiento(final)
        res.profundidad = len(acciones)
        res.b_efectivo = factor_ramificacion(generados, len(acciones))
    return res


def bottom_left_fill(problema: Problema, con_traza: bool = False) -> Resultado:
    """Constructivo voraz: en cada primera celda libre coloca la pieza válida de mayor volumen.
    Nunca retrocede: las demás opciones de cada paso quedan descartadas."""
    t0 = time.perf_counter()
    s = problema.estado_inicial()
    acciones: list[Accion] = []
    g = generados = 0
    traza: list[Evento] | None = [] if con_traza else None
    nodos: list = [(s, -1, None, 0, 0)]
    actual = 0
    if traza is not None:
        traza.append(Evento("frontera", 0))
    while not problema.es_meta(s):
        opciones = list(problema.sucesores(s))
        generados += len(opciones)
        colocar = [o for o in opciones if o[0].tipo == "colocar"]
        if colocar:
            elegida = max(colocar, key=lambda o: problema.colocaciones[o[0].colocacion].volumen)
        else:
            elegida = opciones[-1]  # vaciar o cerrar
        a, hijo, c = elegida
        if traza is not None:
            traza.append(Evento("expandir", actual, nodos[actual][1], g, 0))
            ids = {}
            for o in opciones:
                ids[id(o)] = len(nodos)
                nodos.append((o[1], actual, o[0], g + o[2], 0))
                traza.append(Evento("frontera", len(nodos) - 1, actual, g + o[2], 0))
            for o in opciones:
                if o is not elegida:
                    traza.append(Evento("descartar", ids[id(o)], actual, g + o[2], 0))
            actual = ids[id(elegida)]
        acciones.append(a)
        g += c
        s = hijo
    if traza is not None:
        traza.append(Evento("meta", actual, nodos[actual][1], g, 0))
    tiempo_ms = (time.perf_counter() - t0) * 1000.0
    return Resultado(
        algoritmo="blf", heuristica="-", escenario=problema.esc.nombre, encontrado=True,
        motivo="meta", optimo_garantizado=False, costo=g, volumen_colocado=s.llenas.bit_count(),
        aprovechamiento=problema.aprovechamiento(s), tiempo_ms=tiempo_ms, expandidos=len(acciones),
        generados=generados, max_frontera=1, profundidad=len(acciones),
        b_efectivo=factor_ramificacion(generados, len(acciones)),
        colocadas=[a.colocacion for a in acciones if a.tipo == "colocar"], acciones=acciones,
        estado_final=s, traza=traza, nodos=nodos if con_traza else None,
    )
