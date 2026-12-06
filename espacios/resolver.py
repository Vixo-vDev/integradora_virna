"""Resolver un escenario desde la terminal.

Ejemplos:
  python resolver.py --nivel medio --semilla 0
  python resolver.py --archivo escenarios/dificil_s0.json --algoritmo ucs
  python resolver.py --nivel dificil --semilla 2 --algoritmo todos
"""
import argparse

from espacios import ALGORITMOS, Escenario, Heuristicas, Problema, buscar, generar
from espacios.escenario import NIVELES


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    origen = ap.add_mutually_exclusive_group()
    origen.add_argument("--archivo", help="escenario en JSON")
    origen.add_argument("--nivel", choices=list(NIVELES), default="medio")
    ap.add_argument("--semilla", type=int, default=0)
    ap.add_argument("--algoritmo", choices=list(ALGORITMOS) + ["todos"], default="astar")
    ap.add_argument("--heuristica", choices=Heuristicas.NOMBRES, default="dl")
    ap.add_argument("--w", type=float, default=1.5, help="peso de Weighted A*")
    ap.add_argument("--max-nodos", type=int, default=2_000_000)
    ap.add_argument("--limite-s", type=float, default=60.0)
    ap.add_argument("--guardar", help="guardar el escenario generado en este JSON")
    args = ap.parse_args()

    esc = Escenario.cargar(args.archivo) if args.archivo else generar(args.nivel, args.semilla)
    if args.guardar:
        esc.guardar(args.guardar)
    p = Problema(esc)
    print(f"Escenario: {esc.nombre} | {p.W}×{p.L}×{p.H} | utilizables: {p.n_utilizables} | "
          f"colocaciones válidas: {len(p.colocaciones)} | volumen del inventario: "
          f"{sum(t.volumen * t.cantidad for t in p.tipos)}")

    algoritmos = ALGORITMOS if args.algoritmo == "todos" else (args.algoritmo,)
    heur = Heuristicas(p)
    ultimo = None
    print(f"\n{'algoritmo':10}{'h':9}{'estado':15}{'costo':>6}{'aprov.':>8}{'ms':>9}{'expand.':>9}{'b*':>7}")
    for alg in algoritmos:
        r = buscar(p, alg, args.heuristica, w=args.w, max_expandidos=args.max_nodos,
                   limite_s=args.limite_s, heur=heur)
        aprov = f"{r.aprovechamiento:.1%}" if r.encontrado else "-"
        b = f"{r.b_efectivo:.3f}" if r.b_efectivo else "-"
        print(f"{alg:10}{r.heuristica:9}{r.motivo:15}{str(r.costo):>6}{aprov:>8}{r.tiempo_ms:9.1f}"
              f"{r.expandidos:9}{b:>7}")
        if r.encontrado and (ultimo is None or r.costo < ultimo.costo):
            ultimo = r  # se muestra la mejor distribución encontrada
    if ultimo:
        print(f"\nDistribución ({ultimo.algoritmo}):  # calle  P parque  · sin usar  letras = módulos")
        print(p.dibujar_texto(ultimo.estado_final, ultimo.colocadas))


if __name__ == "__main__":
    main()
