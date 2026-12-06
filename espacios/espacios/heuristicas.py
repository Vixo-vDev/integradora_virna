"""Heurísticas h(n): cotas inferiores del desperdicio que falta por acumular.

h_cero(s)    = 0                                  (convierte A* en UCS)
h_mochila(s) = |libres| − S(|libres|, R)          (solo capacidad)
h_DL(s)      = |D| + |L| − S(|L|, R*)             (propuesta)
             = |libres| − S(|L|, R*)

  L  = celdas libres "vivas": cubiertas por al menos una colocación que todavía es posible
       (pieza disponible, sin traslape con lo decidido y con soporte no descartado).
  D  = celdas libres "muertas" = libres − L. Nunca se podrán llenar: desperdicio seguro.
  R* = piezas restantes de los tipos que todavía tienen al menos una colocación posible.
  S(C, R) = mayor suma de volúmenes de un subconjunto de R que no pasa de C (subset-sum).

Admisible: toda pieza que se coloque cae dentro de L y es de un tipo de R*, así que el
volumen que aún se puede colocar es ≤ S(|L|, R*) y el desperdicio restante es ≥ h_DL.
Consistente: todas las piezas, celdas vivas y tipos posibles solo disminuyen a lo largo de un
camino. Al colocar p (costo 0) se cumple S' + vol(p) ≤ S, luego h' ≥ h. Al vaciar una celda
(costo 1) h' ≥ h − 1. Al cerrar, h = costo. En todos los casos h(n) ≤ c(n, n') + h(n').

La parte cara (qué colocaciones siguen siendo posibles) se calcula vectorizada con numpy:
cada máscara se guarda como palabras de 64 bits.
"""
from __future__ import annotations

import numpy as np

from .problema import Estado, Problema


class Heuristicas:
    NOMBRES = ("cero", "mochila", "dl")

    def __init__(self, problema: Problema):
        self.p = problema
        self.nw = max(1, (problema.n + 63) // 64)
        cols = problema.colocaciones
        self.masc = np.array([self._palabras(c.mascara) for c in cols], dtype=np.uint64).reshape(len(cols), self.nw)
        self.sop = np.array([self._palabras(c.soporte) for c in cols], dtype=np.uint64).reshape(len(cols), self.nw)
        self.tipo = np.array([c.tipo for c in cols], dtype=np.int64)
        self.volumenes = [t.volumen for t in problema.tipos]
        self._cache_alcanzables: dict[tuple[int, ...], int] = {}
        # Contadores para el análisis (cuántas celdas muertas detecta en promedio, etc.)
        self.llamadas = 0

    # ---------- utilidades de bits ----------
    def _palabras(self, x: int) -> np.ndarray:
        return np.frombuffer(x.to_bytes(self.nw * 8, "little"), dtype=np.uint64)

    def _entero(self, palabras: np.ndarray) -> int:
        return int.from_bytes(palabras.tobytes(), "little")

    def _alcanzables(self, restantes: tuple[int, ...]) -> int:
        """Bitset de sumas de volumen alcanzables con las piezas restantes (DP de subset-sum)."""
        r = self._cache_alcanzables.get(restantes)
        if r is None:
            r = 1
            for t, k in enumerate(restantes):
                for _ in range(k):
                    r |= r << self.volumenes[t]
            self._cache_alcanzables[restantes] = r
        return r

    def mejor_volumen(self, capacidad: int, restantes: tuple[int, ...]) -> int:
        """S(C, R): mayor volumen colocable con R sin pasar de C."""
        if capacidad <= 0:
            return 0
        r = self._alcanzables(restantes) & ((1 << (capacidad + 1)) - 1)
        return r.bit_length() - 1

    # ---------- análisis de un estado ----------
    def celdas_vivas(self, s: Estado) -> tuple[int, tuple[int, ...]]:
        """Devuelve (máscara de celdas vivas, piezas restantes de tipos aún colocables)."""
        if len(self.tipo) == 0 or not any(s.restantes):
            return 0, tuple(0 for _ in s.restantes)
        dec = self._palabras(s.decididas)
        bloqueadas = self._palabras(s.decididas & ~s.llenas)  # decididas pero sin pieza: no sostienen
        rest = np.array(s.restantes, dtype=np.int64)
        posibles = (
            (rest[self.tipo] > 0)
            & ~np.any(self.masc & dec, axis=1)
            & ~np.any(self.sop & bloqueadas, axis=1)
        )
        if not posibles.any():
            return 0, tuple(0 for _ in s.restantes)
        vivas = self._entero(np.bitwise_or.reduce(self.masc[posibles], axis=0))
        tipos_ok = set(np.unique(self.tipo[posibles]).tolist())
        rest_ok = tuple(k if t in tipos_ok else 0 for t, k in enumerate(s.restantes))
        return vivas, rest_ok

    # ---------- heurísticas ----------
    def h_cero(self, s: Estado) -> int:
        return 0

    def h_mochila(self, s: Estado) -> int:
        libres = (self.p.completo & ~s.decididas).bit_count()
        return libres - self.mejor_volumen(libres, s.restantes)

    def h_dl(self, s: Estado) -> int:
        self.llamadas += 1
        libres = (self.p.completo & ~s.decididas).bit_count()
        if libres == 0:
            return 0
        vivas, rest_ok = self.celdas_vivas(s)
        return libres - self.mejor_volumen(vivas.bit_count(), rest_ok)

    def desglose(self, s: Estado) -> dict:
        """Partes de h_DL para mostrarlas en la interfaz."""
        libres = (self.p.completo & ~s.decididas).bit_count()
        vivas, rest_ok = self.celdas_vivas(s)
        L = vivas.bit_count()
        S = self.mejor_volumen(L, rest_ok)
        return {"libres": libres, "muertas": libres - L, "vivas": L, "mochila": S,
                "h": libres - S, "mascara_muertas": (self.p.completo & ~s.decididas) & ~vivas}

    def funcion(self, nombre: str):
        return {"cero": self.h_cero, "mochila": self.h_mochila, "dl": self.h_dl}[nombre]
