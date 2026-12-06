"""Convierte el problema y el resultado de una búsqueda a JSON para la página web.

Este módulo es el único punto de contacto entre los algoritmos y la interfaz: la página
nunca llama a la búsqueda directamente, solo recibe estos diccionarios.
"""
from __future__ import annotations

from .busqueda import Resultado
from .heuristicas import Heuristicas
from .problema import Problema

COD_ACCION = {None: 0, "colocar": 1, "vaciar": 2, "cerrar": 3}
COD_EVENTO = {"frontera": 0, "expandir": 1, "descartar": 2, "meta": 3}
MAX_EXPANDIDOS_CON_MUERTAS = 20_000


def escenario_json(p: Problema) -> dict:
    return {
        "nombre": p.esc.nombre,
        "W": p.W, "L": p.L, "H": p.H,
        "calles": [list(c) for c in p.esc.calles],
        "parques": [list(c) for c in p.esc.parques],
        "altura_max": p.esc.altura_max,
        "tipos": [{"nombre": t.nombre, "dims": list(t.dims), "cantidad": t.cantidad, "volumen": t.volumen}
                  for t in p.tipos],
        "prohibidas": format(p.prohibidas, "x"),
        "utilizables": p.n_utilizables,
        "volumen_inventario": sum(t.volumen * t.cantidad for t in p.tipos),
        "colocaciones": [[c.tipo, c.x, c.y, c.z, c.dx, c.dy, c.dz] for c in p.colocaciones],
        "definicion": p.esc.a_dict(),
    }


def resultado_json(p: Problema, limpio: Resultado, trazado: Resultado, heur: Heuristicas) -> dict:
    """`limpio` se corrió sin traza (sus tiempos son los oficiales); `trazado`, con traza."""
    nodos = trazado.nodos or []
    nodos_json = []
    for estado, padre, accion, g, h in nodos:
        if accion is None:
            arg = -1
        elif accion.tipo == "colocar":
            arg = accion.colocacion
        else:
            arg = accion.celda
        nodos_json.append([padre, COD_ACCION[accion.tipo if accion else None], arg, g, h])

    eventos = []
    expandidos = []
    for e in trazado.traza or []:
        eventos.extend((COD_EVENTO[e.tipo], e.nodo))
        if e.tipo == "expandir":
            expandidos.append(e.nodo)

    # Celdas muertas de cada estado expandido: se calculan DESPUÉS de la búsqueda,
    # así que no afectan ningún tiempo medido.
    muertas = {}
    if len(expandidos) <= MAX_EXPANDIDOS_CON_MUERTAS:
        for nid in expandidos:
            m = heur.desglose(nodos[nid][0])["mascara_muertas"]
            if m:
                muertas[nid] = format(m, "x")

    meta = -1
    for e in reversed(trazado.traza or []):
        if e.tipo == "meta":
            meta = e.nodo
            break

    return {
        "metricas": limpio.resumen(),
        "tiempo_con_traza_ms": trazado.tiempo_ms,
        "solucion": limpio.colocadas,
        "nodo_meta": meta,
        "nodos": nodos_json,
        "eventos": eventos,
        "muertas": muertas,
        "muertas_completas": len(expandidos) <= MAX_EXPANDIDOS_CON_MUERTAS,
    }
