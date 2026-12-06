"""Pruebas del modelo, de las restricciones y de las propiedades de la heurística h_DL.

Correr con:  python -m pytest -q
"""
import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from espacios import Escenario, Heuristicas, Problema, TipoPieza, buscar, generar  # noqa: E402


def escenario_chico() -> Escenario:
    """4 × 4 × 2 con calle en y = 0: lo bastante chico para resolverlo por fuerza bruta."""
    W, L, H = 4, 4, 2
    return Escenario(
        nombre="chico", W=W, L=L, H=H,
        calles=[(x, 0) for x in range(W)], parques=[(3, 3)],
        altura_max=[[0] * W] + [[2, 2, 1, 2] for _ in range(L - 1)],
        piezas=[TipoPieza("vivienda", (2, 2, 1), 2), TipoPieza("local", (2, 1, 1), 3, True),
                TipoPieza("torre", (1, 1, 2), 1, False)],
    )


def optimo_fuerza_bruta(p: Problema) -> int:
    """Máximo volumen colocable eligiendo cualquier subconjunto válido de colocaciones.
    No usa el orden canónico: sirve para comprobar que la formulación no pierde soluciones."""
    cols = p.colocaciones
    mejor = 0

    def rec(i, ocupado, cuenta, elegidas, volumen):
        nonlocal mejor
        if i == len(cols):
            if all((c.soporte & ocupado) == c.soporte for c in elegidas):
                mejor = max(mejor, volumen)
            return
        c = cols[i]
        if not (c.mascara & ocupado) and cuenta[c.tipo] < p.tipos[c.tipo].cantidad:
            cuenta[c.tipo] += 1
            elegidas.append(c)
            rec(i + 1, ocupado | c.mascara, cuenta, elegidas, volumen + c.volumen)
            elegidas.pop()
            cuenta[c.tipo] -= 1
        rec(i + 1, ocupado, cuenta, elegidas, volumen)

    rec(0, 0, [0] * len(p.tipos), [], 0)
    return mejor


def estados_aleatorios(p: Problema, n: int, semilla: int = 0):
    """Estados alcanzables por caminatas aleatorias desde el inicio."""
    rng = random.Random(semilla)
    estados = []
    while len(estados) < n:
        s = p.estado_inicial()
        while not p.es_meta(s):
            estados.append(s)
            opciones = list(p.sucesores(s))
            _, s, _ = rng.choice(opciones)
    return estados[:n]


def validar_solucion(p: Problema, res) -> None:
    ocupado = 0
    usadas = [0] * len(p.tipos)
    for cid in res.colocadas:
        c = p.colocaciones[cid]
        assert not (c.mascara & ocupado), "traslape"
        assert not (c.mascara & p.prohibidas), "toca calle, parque o pasa la altura"
        if p.esc.soporte and c.z > 0:
            assert (c.soporte & ocupado) == c.soporte, "voladizo"
        if p.esc.acceso_calle and c.z == 0:
            assert p._toca_calle(c.x, c.y, c.dx, c.dy), "sin acceso a calle"
        ocupado |= c.mascara
        usadas[c.tipo] += 1
    assert all(u <= t.cantidad for u, t in zip(usadas, p.tipos)), "más piezas de las disponibles"
    assert ocupado == res.estado_final.llenas
    assert res.costo == p.n_utilizables - res.volumen_colocado


# ---------------------------------------------------------------------------

def test_generador_reproducible_y_json(tmp_path):
    a, b = generar("dificil", 7), generar("dificil", 7)
    assert a.a_dict() == b.a_dict()
    ruta = tmp_path / "e.json"
    a.guardar(ruta)
    assert Escenario.cargar(ruta).a_dict() == a.a_dict()
    assert generar("dificil", 8).a_dict() != a.a_dict()


def test_orden_canonico_no_pierde_soluciones():
    p = Problema(escenario_chico())
    r = buscar(p, "ucs")
    assert r.encontrado
    assert r.volumen_colocado == optimo_fuerza_bruta(p)
    validar_solucion(p, r)


@pytest.mark.parametrize("nivel,semilla", [("facil", s) for s in range(5)] + [("medio", s) for s in (0, 1, 3)])
def test_astar_iguala_a_ucs(nivel, semilla):
    p = Problema(generar(nivel, semilla))
    h = Heuristicas(p)
    ucs = buscar(p, "ucs", heur=h)
    for heur in ("mochila", "dl"):
        a = buscar(p, "astar", heur, heur=h)
        assert a.costo == ucs.costo
        validar_solucion(p, a)
    assert buscar(p, "astar", "dl", heur=h).expandidos <= ucs.expandidos


@pytest.mark.parametrize("nivel,semilla", [("facil", 0), ("medio", 0), ("dificil", 0), ("extremo", 0)])
def test_hdl_consistente(nivel, semilla):
    """h(n) ≤ c(n, n') + h(n') en todas las aristas de muchos estados alcanzables."""
    p = Problema(generar(nivel, semilla))
    h = Heuristicas(p)
    for s in estados_aleatorios(p, 300, semilla):
        hs = h.h_dl(s)
        assert hs >= h.h_mochila(s) >= 0      # h_DL domina a la cota de mochila
        for _, hijo, costo in p.sucesores(s):
            assert hs <= costo + h.h_dl(hijo)


@pytest.mark.parametrize("escenario", ["chico", "facil", "medio"])
def test_hdl_admisible(escenario):
    """h_DL(s) ≤ h*(s), con h* calculado por UCS desde cada estado."""
    esc = escenario_chico() if escenario == "chico" else generar(escenario, 1)
    p = Problema(esc)
    h = Heuristicas(p)
    for s in estados_aleatorios(p, 25, 3):
        exacto = buscar(p, "ucs", inicio=s, heur=h).costo  # costo desde s (g empieza en 0)
        assert h.h_dl(s) <= exacto


def test_meta_tiene_h_cero_y_desglose():
    p = Problema(generar("medio", 2))
    h = Heuristicas(p)
    r = buscar(p, "astar", "dl", heur=h)
    assert h.h_dl(r.estado_final) == 0
    d = h.desglose(p.estado_inicial())
    assert d["muertas"] + d["vivas"] == d["libres"] and d["h"] == d["libres"] - d["mochila"]


@pytest.mark.parametrize("alg", ["greedy", "wastar", "blf"])
def test_algoritmos_no_optimos_dan_soluciones_validas(alg):
    p = Problema(generar("dificil", 0))
    r = buscar(p, alg, "dl")
    assert r.encontrado
    validar_solucion(p, r)
    opt = buscar(p, "astar", "dl")
    assert r.costo >= opt.costo
    if alg == "wastar":
        assert r.costo <= 1.5 * opt.costo


def test_traza_y_metricas():
    p = Problema(generar("medio", 0))
    r = buscar(p, "astar", "dl", con_traza=True)
    tipos = {e.tipo for e in r.traza}
    assert {"frontera", "expandir", "meta"} <= tipos
    assert sum(e.tipo == "expandir" for e in r.traza) == r.expandidos
    assert r.b_efectivo and r.b_efectivo > 1


def test_limite_de_nodos():
    p = Problema(generar("dificil", 1))
    r = buscar(p, "ucs", max_expandidos=500)
    assert not r.encontrado and r.motivo == "limite_nodos" and r.expandidos == 500


def test_exportar_json_para_la_pagina():
    import json
    from espacios.exportar import escenario_json, resultado_json
    p = Problema(generar("medio", 0))
    for alg in ("astar", "blf"):
        limpio = buscar(p, alg, "dl")
        h = Heuristicas(p)
        trazado = buscar(p, alg, "dl", con_traza=True, heur=h)
        d = resultado_json(p, limpio, trazado, h)
        json.dumps(d)  # serializable
        assert d["nodo_meta"] >= 0 and len(d["eventos"]) == 2 * len(trazado.traza)
        assert all(n[0] < i for i, n in enumerate(d["nodos"]) if i > 0)  # el padre siempre va antes
        assert trazado.costo == limpio.costo
    assert len(escenario_json(p)["colocaciones"]) == len(p.colocaciones)
