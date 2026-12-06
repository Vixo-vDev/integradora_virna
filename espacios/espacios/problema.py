"""Modelo formal del problema de aprovechamiento de espacio como problema de búsqueda.

Espacio:     V = {(x, y, z)}; cada celda tiene un índice i = x + W·(y + L·z), así el orden
             de los índices es el orden lexicográfico (z, y, x): de abajo hacia arriba.
Estado:      s = (D, F, R)
               D  bitmask de celdas decididas (prohibidas, ocupadas o declaradas vacías)
               F  bitmask de celdas ocupadas por módulos (F ⊆ D)
               R  tupla con cuántas piezas quedan de cada tipo
Orden canónico: en cada estado solo se decide e(s), la primera celda libre en orden (z, y, x).
             Cualquier distribución válida se genera exactamente por un camino (salvo
             distribuciones que coinciden en D, F y R, que el conjunto de cerrados une).
Acciones:    colocar(c)  — una colocación c (tipo, orientación) cuya esquina mínima es e(s)
             vaciar(e)   — declarar e(s) como espacio sin usar
             cerrar      — si ya no quedan piezas, todo lo libre se declara vacío de golpe
Costo:       colocar = 0, vaciar = 1, cerrar = número de celdas libres.
             g(n) = celdas desperdiciadas; minimizar el costo = maximizar el aprovechamiento.
Meta:        D = V (todas las celdas decididas).
Restricciones: dentro del predio y bajo la altura máxima, sin tocar calles ni parques,
             sin traslaparse, soporte (sin voladizos) y acceso a calle en planta baja.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterator, NamedTuple

from .escenario import Escenario, TipoPieza


class Estado(NamedTuple):
    decididas: int
    llenas: int
    restantes: tuple[int, ...]


@dataclass(frozen=True)
class Colocacion:
    """Una forma concreta de poner un módulo: tipo, orientación y esquina (x, y, z)."""
    id: int
    tipo: int
    x: int
    y: int
    z: int
    dx: int
    dy: int
    dz: int
    ancla: int        # índice de la esquina mínima (la celda que debe ser e(s))
    mascara: int      # celdas que ocupa
    soporte: int      # celdas que deben estar ocupadas debajo (vacío si z = 0 o sin restricción)

    @property
    def volumen(self) -> int:
        return self.dx * self.dy * self.dz


class Accion(NamedTuple):
    tipo: str               # "colocar", "vaciar" o "cerrar"
    colocacion: int = -1    # id de la colocación (si tipo == "colocar")
    celda: int = -1         # celda vaciada (si tipo == "vaciar")


class Problema:
    def __init__(self, esc: Escenario):
        self.esc = esc
        self.W, self.L, self.H = esc.W, esc.L, esc.H
        self.n = self.W * self.L * self.H
        self.completo = (1 << self.n) - 1
        self.tipos: list[TipoPieza] = list(esc.piezas)

        calles = set(map(tuple, esc.calles))
        parques = set(map(tuple, esc.parques))
        self.calles = calles

        # Celdas prohibidas: calles, parques y lo que pasa la altura máxima.
        prohibidas = 0
        for z in range(self.H):
            for y in range(self.L):
                for x in range(self.W):
                    if (x, y) in calles or (x, y) in parques or z >= esc.altura_max[y][x]:
                        prohibidas |= 1 << self.idx(x, y, z)
        self.prohibidas = prohibidas
        self.utilizables = self.completo & ~prohibidas
        self.n_utilizables = self.utilizables.bit_count()

        self.colocaciones: list[Colocacion] = []
        self.por_ancla: list[list[int]] = [[] for _ in range(self.n)]
        self._precalcular_colocaciones()

    # ---------- geometría ----------
    def idx(self, x: int, y: int, z: int) -> int:
        return x + self.W * (y + self.L * z)

    def coords(self, i: int) -> tuple[int, int, int]:
        x = i % self.W
        y = (i // self.W) % self.L
        z = i // (self.W * self.L)
        return x, y, z

    def orientaciones(self, t: TipoPieza) -> list[tuple[int, int, int]]:
        a, b, c = t.dims
        ors = [(a, b, c)]
        if t.rotable and a != b:
            ors.append((b, a, c))
        return ors

    def _toca_calle(self, x0: int, y0: int, dx: int, dy: int) -> bool:
        for y in range(y0, y0 + dy):
            for x in range(x0, x0 + dx):
                for vx, vy in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if (vx, vy) in self.calles:
                        return True
        return False

    def _precalcular_colocaciones(self) -> None:
        """Todas las colocaciones que cumplen las restricciones estáticas (no dependen del estado)."""
        for t_id, t in enumerate(self.tipos):
            for dx, dy, dz in self.orientaciones(t):
                for z in range(self.H - dz + 1):
                    for y in range(self.L - dy + 1):
                        for x in range(self.W - dx + 1):
                            mascara = 0
                            for k in range(z, z + dz):
                                for j in range(y, y + dy):
                                    for i in range(x, x + dx):
                                        mascara |= 1 << self.idx(i, j, k)
                            if mascara & self.prohibidas:
                                continue
                            if z == 0 and self.esc.acceso_calle and not self._toca_calle(x, y, dx, dy):
                                continue
                            soporte = 0
                            if z > 0 and self.esc.soporte:
                                for j in range(y, y + dy):
                                    for i in range(x, x + dx):
                                        soporte |= 1 << self.idx(i, j, z - 1)
                            c = Colocacion(len(self.colocaciones), t_id, x, y, z, dx, dy, dz,
                                           self.idx(x, y, z), mascara, soporte)
                            self.colocaciones.append(c)
                            self.por_ancla[c.ancla].append(c.id)

    # ---------- formulación de búsqueda ----------
    def estado_inicial(self) -> Estado:
        return Estado(self.prohibidas, 0, tuple(t.cantidad for t in self.tipos))

    def es_meta(self, s: Estado) -> bool:
        return s.decididas == self.completo

    def primera_libre(self, s: Estado) -> int:
        libres = self.completo & ~s.decididas
        return (libres & -libres).bit_length() - 1

    def colocacion_valida(self, s: Estado, c: Colocacion) -> bool:
        return (s.restantes[c.tipo] > 0
                and not (c.mascara & s.decididas)
                and (c.soporte & s.llenas) == c.soporte)

    def sucesores(self, s: Estado) -> Iterator[tuple[Accion, Estado, int]]:
        """Genera (acción, estado hijo, costo del paso)."""
        libres = self.completo & ~s.decididas
        if not libres:
            return
        if not any(s.restantes):
            yield Accion("cerrar"), Estado(self.completo, s.llenas, s.restantes), libres.bit_count()
            return
        e = (libres & -libres).bit_length() - 1
        for cid in self.por_ancla[e]:
            c = self.colocaciones[cid]
            if self.colocacion_valida(s, c):
                rest = list(s.restantes)
                rest[c.tipo] -= 1
                yield (Accion("colocar", colocacion=cid),
                       Estado(s.decididas | c.mascara, s.llenas | c.mascara, tuple(rest)), 0)
        yield Accion("vaciar", celda=e), Estado(s.decididas | (1 << e), s.llenas, s.restantes), 1

    def aplicar(self, s: Estado, a: Accion) -> tuple[Estado, int]:
        for acc, hijo, costo in self.sucesores(s):
            if acc == a:
                return hijo, costo
        raise ValueError(f"Acción no válida en este estado: {a}")

    # ---------- métricas de una distribución ----------
    def desperdicio(self, s: Estado) -> int:
        """Celdas utilizables ya decididas que quedaron vacías (= g del estado)."""
        return (s.decididas & self.utilizables & ~s.llenas).bit_count()

    def aprovechamiento(self, s: Estado) -> float:
        return s.llenas.bit_count() / self.n_utilizables if self.n_utilizables else 0.0

    def dibujar_texto(self, s: Estado, colocadas: list[int] | None = None) -> str:
        """Vista por pisos en texto: # calle, P parque, · vacío, letras = módulos."""
        rejilla = {}
        if colocadas:
            for cid in colocadas:
                c = self.colocaciones[cid]
                letra = self.tipos[c.tipo].nombre[0].upper()
                for k in range(c.z, c.z + c.dz):
                    for j in range(c.y, c.y + c.dy):
                        for i in range(c.x, c.x + c.dx):
                            rejilla[(i, j, k)] = letra
        parques = set(map(tuple, self.esc.parques))
        salida = []
        for z in range(self.H):
            salida.append(f"Piso {z}")
            for y in range(self.L):
                fila = ""
                for x in range(self.W):
                    i = self.idx(x, y, z)
                    if (x, y) in self.calles:
                        ch = "#"
                    elif (x, y) in parques:
                        ch = "P"
                    elif (x, y, z) in rejilla:
                        ch = rejilla[(x, y, z)]
                    elif self.prohibidas >> i & 1:
                        ch = " "
                    elif s.llenas >> i & 1:
                        ch = "?"
                    elif s.decididas >> i & 1:
                        ch = "·"
                    else:
                        ch = "_"
                    fila += ch
                salida.append(fila)
        return "\n".join(salida)
