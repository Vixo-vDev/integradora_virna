import sys, csv, time
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from espacios import Heuristicas, Problema, buscar, generar
CONF = [("ucs","cero"),("astar","mochila"),("astar","dl"),("greedy","dl"),("wastar","dl"),("blf","dl")]
MAXN, LIM = 300_000, 20.0
out = open("resultados.csv","w",newline="")
w = csv.writer(out)
w.writerow("nivel semilla algoritmo heuristica encontrado motivo costo aprov tiempo_ms expandidos generados profundidad b ".split())
for nivel in ["facil","medio","dificil","extremo"]:
    for s in range(10):
        p = Problema(generar(nivel, s))
        for alg, h in CONF:
            if nivel=="extremo" and alg in ("ucs",) : pass
            heur = Heuristicas(p)
            r = buscar(p, alg, h, w=1.5, max_expandidos=MAXN, limite_s=LIM, heur=heur)
            w.writerow([nivel,s,alg,h,int(r.encontrado),r.motivo,r.costo,r.aprovechamiento,round(r.tiempo_ms,1),r.expandidos,r.generados,r.profundidad,r.b_efectivo])
            out.flush()
        print(nivel, s, flush=True)
