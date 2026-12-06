# Aprovechamiento de espacio urbano 2D/3D con búsqueda informada

Colocar módulos (vivienda, comercio, locales, torres, oficinas) en un predio urbano dividido en
vóxeles, desperdiciando el menor espacio posible. Las restricciones son: no usar calles ni parques,
respetar la altura máxima, no encimar módulos, no dejar voladizos y que los módulos de planta baja
tengan acceso a calle.

## Cómo correrlo

```bash
python -m venv .venv
source .venv/bin/activate           # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m pytest -q                 # 24 pruebas, ~2 s
python resolver.py --nivel medio --semilla 0 --algoritmo todos
python resolver.py --archivo escenarios/dificil_s0.json --algoritmo astar --heuristica dl
python servidor.py                  # interfaz web en http://localhost:8000
```

## Interfaz web

`python servidor.py` abre la página en el navegador. No necesita instalar nada más: el servidor
usa solo la biblioteca estándar y Three.js viene incluido en `web/vendor`, así que funciona sin
internet (útil para la demo en vivo).

- **Escenario:** generar por nivel y semilla, elegir un archivo de `escenarios/` o subir un JSON; también se puede descargar el escenario actual.
- **Algoritmo:** UCS, Greedy, A*, Weighted A* o Bottom-Left-Fill, con la heurística y los límites.
- **Vista 3D:** calles, parques, volumen construible, módulos colocados, celdas sin usar, celdas muertas según h_DL y la celda que se decide en cada paso.
- **Árbol de búsqueda:** nodos por revisar (frontera), revisados (expandidos), descartados y el camino de la solución.
- **Métricas:** el tiempo de búsqueda viene de una corrida sin traza ni animación. La animación tiene su propio reloj.
- **Comparar:** corre los 6 algoritmos sin animación y muestra una tabla.
- **Teclado:** espacio = reproducir o pausar, → = siguiente expansión.

Cómo se conectan: `servidor.py` llama a `espacios.busqueda` y convierte el resultado con
`espacios/exportar.py`. La página (`web/app.js`) solo reproduce esa traza: no ejecuta ningún algoritmo.

## Estructura

| Archivo | Qué hace |
|---|---|
| `espacios/escenario.py` | Escenarios en JSON y generador reproducible por `(nivel, semilla)` |
| `espacios/problema.py` | Modelo formal: estado, acciones, transición, costo, meta y restricciones |
| `espacios/heuristicas.py` | `h = 0`, cota de mochila y la propuesta **h_DL** |
| `espacios/busqueda.py` | UCS, Greedy, A*, Weighted A* y Bottom-Left-Fill, con métricas y traza |
| `tests/test_modelo.py` | Fuerza bruta, admisibilidad, consistencia y validez de soluciones |
| `espacios/exportar.py` | Convierte problema y resultado a JSON para la página |
| `resolver.py` | Línea de comandos |
| `servidor.py` | Servidor local de la interfaz web (solo biblioteca estándar) |
| `web/` | Página: `index.html`, `estilos.css`, `app.js` y Three.js en `vendor/` |
| `escenarios/*.json` | Un ejemplo por nivel (semilla 0) |

La búsqueda no sabe nada de la interfaz: devuelve un `Resultado` con las métricas y, si se le
pide, una traza de eventos (`frontera`, `expandir`, `descartar`, `meta`) que la interfaz reproduce
después. El cronómetro solo mide la búsqueda.

## Modelo

- **Celdas:** índice `i = x + W·(y + L·z)`, así el orden de índices es el orden (z, y, x).
- **Estado:** `s = (D, F, R)`: bitmask de celdas decididas, bitmask de celdas ocupadas y piezas restantes por tipo.
- **Orden canónico:** solo se decide `e(s)`, la primera celda libre. Cada distribución se genera por un solo camino, lo que elimina las permutaciones del orden de colocación.
- **Acciones:** `colocar(c)` con la esquina mínima de `c` en `e(s)` (costo 0), `vaciar(e)` (costo 1), y `cerrar` cuando ya no quedan piezas (costo = celdas libres).
- **Costo de la solución** = celdas utilizables sin usar. Minimizarlo es maximizar el aprovechamiento.
- **Meta:** todas las celdas decididas.

## Propuesta: h_DL

`h_DL(s) = |libres| − S(|L|, R*)`

- `L`: celdas libres que todavía cubre alguna colocación posible. Las demás son celdas muertas, desperdicio seguro.
- `R*`: piezas restantes de tipos que todavía tienen dónde ir.
- `S(C, R)`: mayor volumen que se puede formar con `R` sin pasar de `C`. Se calcula con subset-sum usando un bitset.

Es **admisible** y **consistente**. La demostración está en el docstring de `heuristicas.py` y
las pruebas lo verifican en 1,200 estados y todas sus aristas. Domina a la cota de mochila
simple (`h_DL ≥ h_mochila`).

## Niveles

| Nivel | Predio | Notas |
|---|---|---|
| facil | 6×6×1 (2D) | todos los algoritmos terminan |
| medio | 6×5×2 | UCS termina; sirve para comparar contra el óptimo |
| dificil | 7×6×3 | UCS y A* con mochila agotan 300 k nodos casi siempre; A* + h_DL termina en < 2 s |
| extremo | 8×6×3 | A* + h_DL tarda de 5 a 10 s; sirve para ver cómo escala |

Resultados preliminares (5 semillas, límite 300 k nodos):
- **medio:** A* + h_DL expande entre 18 y 170 veces menos nodos que UCS, con el mismo costo óptimo.
- **dificil:** A* + h_DL resuelve 5/5, UCS 1/5 y Bottom-Left-Fill deja entre 1.25 y 2.3 veces más espacio sin usar.
