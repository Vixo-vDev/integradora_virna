"""Escenarios de prueba: un predio urbano discretizado en vóxeles y un inventario de módulos.

Un escenario se guarda como JSON, así la interfaz y los experimentos pueden cargar o cambiar
casos sin editar el código. `generar(nivel, semilla)` crea escenarios reproducibles.
"""
from __future__ import annotations

import json
import random
from dataclasses import dataclass, field, asdict
from pathlib import Path


@dataclass(frozen=True)
class TipoPieza:
    """Un tipo de módulo: prisma de dx × dy × dz celdas (dx, dy en planta; dz en pisos)."""
    nombre: str
    dims: tuple[int, int, int]
    cantidad: int
    rotable: bool = True  # se puede girar 90° en planta (dx <-> dy)

    @property
    def volumen(self) -> int:
        a, b, c = self.dims
        return a * b * c


@dataclass
class Escenario:
    nombre: str
    W: int  # ancho (x)
    L: int  # largo (y)
    H: int  # altura máxima del modelo (z)
    calles: list[tuple[int, int]]          # celdas de planta que son calle (no se construye encima)
    parques: list[tuple[int, int]]         # columnas reservadas (áreas verdes)
    altura_max: list[list[int]]            # altura_max[y][x]: pisos permitidos por uso de suelo
    piezas: list[TipoPieza]
    soporte: bool = True                   # sin voladizos: toda celda en z>0 necesita una pieza debajo
    acceso_calle: bool = True              # los módulos de planta baja deben tocar una calle
    nivel: str = ""
    semilla: int | None = None

    # ---------- E/S ----------
    def a_dict(self) -> dict:
        d = asdict(self)
        d["calles"] = [list(c) for c in self.calles]
        d["parques"] = [list(c) for c in self.parques]
        d["piezas"] = [
            {"nombre": p.nombre, "dims": list(p.dims), "cantidad": p.cantidad, "rotable": p.rotable}
            for p in self.piezas
        ]
        return d

    def guardar(self, ruta: str | Path) -> None:
        Path(ruta).write_text(json.dumps(self.a_dict(), ensure_ascii=False, indent=1), encoding="utf-8")

    @staticmethod
    def desde_dict(d: dict) -> "Escenario":
        W, L, H = d["W"], d["L"], d["H"]
        alt = d.get("altura_max") or [[H] * W for _ in range(L)]
        return Escenario(
            nombre=d.get("nombre", "sin nombre"),
            W=W, L=L, H=H,
            calles=[tuple(c) for c in d.get("calles", [])],
            parques=[tuple(c) for c in d.get("parques", [])],
            altura_max=[list(fila) for fila in alt],
            piezas=[
                TipoPieza(p["nombre"], tuple(p["dims"]), int(p["cantidad"]), bool(p.get("rotable", True)))
                for p in d["piezas"]
            ],
            soporte=bool(d.get("soporte", True)),
            acceso_calle=bool(d.get("acceso_calle", True)),
            nivel=d.get("nivel", ""),
            semilla=d.get("semilla"),
        )

    @staticmethod
    def cargar(ruta: str | Path) -> "Escenario":
        return Escenario.desde_dict(json.loads(Path(ruta).read_text(encoding="utf-8")))


# ---------------------------------------------------------------------------
# Generador reproducible por nivel de dificultad
# ---------------------------------------------------------------------------

# Cada nivel fija el tamaño del predio y el inventario base; la semilla decide
# dónde caen los parques, los límites de altura y pequeñas variaciones del inventario.
NIVELES = {
    "facil": dict(
        W=6, L=6, H=1, parques=2, alturas=(1,),
        piezas=[("vivienda", (2, 2, 1), 3), ("comercio", (3, 2, 1), 2), ("local", (2, 1, 1), 2)],
    ),
    "medio": dict(
        W=6, L=5, H=2, parques=2, alturas=(1, 2, 2),
        piezas=[("vivienda", (2, 2, 1), 3), ("comercio", (3, 2, 1), 2), ("local", (2, 1, 1), 3),
                ("torre", (1, 1, 2), 2)],
    ),
    "dificil": dict(
        W=7, L=6, H=3, parques=3, alturas=(1, 2, 3, 3),
        piezas=[("vivienda", (2, 2, 1), 6), ("comercio", (3, 2, 1), 4), ("local", (2, 1, 1), 4),
                ("torre", (1, 1, 3), 2), ("oficina", (2, 2, 2), 2)],
    ),
    # Nivel extra para ver cómo escala: aquí UCS ya no termina y A* tarda segundos.
    "extremo": dict(
        W=8, L=6, H=3, parques=3, alturas=(1, 2, 3, 3),
        piezas=[("vivienda", (2, 2, 1), 7), ("comercio", (3, 2, 1), 5), ("local", (2, 1, 1), 5),
                ("torre", (1, 1, 3), 3), ("oficina", (2, 2, 2), 3)],
    ),
}


def generar(nivel: str, semilla: int) -> Escenario:
    """Crea un escenario del nivel dado. La misma (nivel, semilla) da siempre el mismo escenario."""
    cfg = NIVELES[nivel]
    rng = random.Random(f"{nivel}-{semilla}")
    W, L, H = cfg["W"], cfg["L"], cfg["H"]

    # Calles en los dos bordes largos: la manzana queda entre y=1 y y=L-2.
    calles = [(x, 0) for x in range(W)] + [(x, L - 1) for x in range(W)]

    interiores = [(x, y) for y in range(1, L - 1) for x in range(W)]
    parques = rng.sample(interiores, cfg["parques"])

    # Límite de altura por columna (uso de suelo); los bordes de calle quedan en 0.
    altura_max = [[0] * W for _ in range(L)]
    for (x, y) in interiores:
        altura_max[y][x] = rng.choice(cfg["alturas"])

    piezas = []
    for nombre, dims, base in cfg["piezas"]:
        cantidad = max(1, base + rng.choice((-1, 0, 0, 1)))
        piezas.append(TipoPieza(nombre, dims, cantidad, rotable=dims[0] != dims[1]))

    return Escenario(
        nombre=f"{nivel} (semilla {semilla})",
        W=W, L=L, H=H,
        calles=calles, parques=parques, altura_max=altura_max, piezas=piezas,
        nivel=nivel, semilla=semilla,
    )
