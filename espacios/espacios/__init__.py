"""Aprovechamiento de espacio urbano 2D/3D como problema de búsqueda con restricciones."""
from .escenario import Escenario, TipoPieza, generar, NIVELES
from .problema import Problema, Estado, Accion, Colocacion
from .heuristicas import Heuristicas
from .busqueda import buscar, bottom_left_fill, Resultado, ALGORITMOS
