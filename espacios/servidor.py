"""Interfaz web: sirve la página y expone los algoritmos en una API local.

Uso:  python servidor.py            (abre http://localhost:8000 en el navegador)
      python servidor.py --puerto 8080 --no-abrir

Solo usa la biblioteca estándar de Python; la página trae Three.js en web/vendor,
así que la demo funciona sin internet.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import threading
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from espacios import ALGORITMOS, Escenario, Heuristicas, Problema, buscar, generar
from espacios.escenario import NIVELES
from espacios.exportar import escenario_json, resultado_json

RAIZ = Path(__file__).resolve().parent
WEB = RAIZ / "web"
ESCENARIOS = RAIZ / "escenarios"
mimetypes.add_type("text/javascript", ".js")

COMPARAR = [("ucs", "cero"), ("greedy", "dl"), ("astar", "mochila"), ("astar", "dl"),
            ("wastar", "dl"), ("blf", "-")]


def escenario_desde(origen: dict) -> Escenario:
    if "json" in origen:
        return Escenario.desde_dict(origen["json"])
    if "archivo" in origen:
        nombre = Path(origen["archivo"]).name  # solo archivos dentro de escenarios/
        return Escenario.cargar(ESCENARIOS / nombre)
    nivel = origen.get("nivel", "medio")
    if nivel not in NIVELES:
        raise ValueError(f"nivel desconocido: {nivel}")
    return generar(nivel, int(origen.get("semilla", 0)))


def api_opciones(_: dict) -> dict:
    return {
        "niveles": list(NIVELES),
        "archivos": sorted(f.name for f in ESCENARIOS.glob("*.json")),
        "algoritmos": list(ALGORITMOS),
        "heuristicas": list(Heuristicas.NOMBRES),
    }


def api_escenario(cuerpo: dict) -> dict:
    return escenario_json(Problema(escenario_desde(cuerpo.get("origen", {}))))


def api_buscar(cuerpo: dict) -> dict:
    p = Problema(escenario_desde(cuerpo.get("origen", {})))
    params = dict(
        algoritmo=cuerpo.get("algoritmo", "astar"),
        heuristica=cuerpo.get("heuristica", "dl"),
        w=float(cuerpo.get("w", 1.5)),
        max_expandidos=int(cuerpo.get("max_nodos", 50_000)),
        limite_s=float(cuerpo.get("limite_s", 20)),
    )
    # Dos corridas de la misma búsqueda (es determinista), cada una con su propia heurística
    # recién creada, como en los experimentos:
    limpio = buscar(p, con_traza=False, heur=Heuristicas(p), **params)   # tiempos oficiales
    heur = Heuristicas(p)
    trazado = buscar(p, con_traza=True, heur=heur, **params)             # para animar
    return {"escenario": escenario_json(p), "resultado": resultado_json(p, limpio, trazado, heur)}


def api_comparar(cuerpo: dict) -> dict:
    p = Problema(escenario_desde(cuerpo.get("origen", {})))
    heur = Heuristicas(p)
    filas = []
    for alg, h in COMPARAR:
        r = buscar(p, alg, h, w=float(cuerpo.get("w", 1.5)),
                   max_expandidos=int(cuerpo.get("max_nodos", 50_000)),
                   limite_s=float(cuerpo.get("limite_s", 20)), heur=heur)
        filas.append(r.resumen())
    return {"escenario": p.esc.nombre, "filas": filas}


RUTAS_API = {"/api/opciones": api_opciones, "/api/escenario": api_escenario,
             "/api/buscar": api_buscar, "/api/comparar": api_comparar}


class Manejador(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # consola limpia
        pass

    def _enviar(self, codigo: int, cuerpo: bytes, tipo: str) -> None:
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(cuerpo)

    def _json(self, codigo: int, datos: dict) -> None:
        self._enviar(codigo, json.dumps(datos, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                     "application/json; charset=utf-8")

    def do_GET(self):
        ruta = self.path.split("?")[0]
        if ruta in RUTAS_API:
            return self._json(200, RUTAS_API[ruta]({}))
        archivo = (WEB / ("index.html" if ruta == "/" else ruta.lstrip("/"))).resolve()
        if WEB not in archivo.parents or not archivo.is_file():
            return self._enviar(404, b"No encontrado", "text/plain")
        tipo = mimetypes.guess_type(archivo.name)[0] or "application/octet-stream"
        self._enviar(200, archivo.read_bytes(), tipo)

    def do_POST(self):
        ruta = self.path.split("?")[0]
        if ruta not in RUTAS_API:
            return self._json(404, {"error": "ruta desconocida"})
        try:
            n = int(self.headers.get("Content-Length", 0))
            cuerpo = json.loads(self.rfile.read(n) or b"{}")
            self._json(200, RUTAS_API[ruta](cuerpo))
        except Exception as e:  # el error se muestra en la página
            traceback.print_exc()
            self._json(400, {"error": f"{type(e).__name__}: {e}"})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--puerto", type=int, default=8000)
    ap.add_argument("--no-abrir", action="store_true")
    args = ap.parse_args()
    servidor = ThreadingHTTPServer(("127.0.0.1", args.puerto), Manejador)
    url = f"http://localhost:{args.puerto}"
    print(f"Interfaz lista en {url}  (Ctrl+C para salir)")
    if not args.no_abrir:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")


if __name__ == "__main__":
    main()
