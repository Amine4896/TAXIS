# %% [markdown]
# # Notebook 5 — Optimiser une requête de zone : polygone littéral vs jointure broadcast
# Constat du notebook 4 : la requête de zone `ST_Contains(<polygone de Sidi Belyout>, point)` sur 2 M de points
# (≈ 11 s) est beaucoup plus lente que la **jointure** des mêmes points avec les 16 arrondissements (≈ 1,7 s).
# Hypothèse : avec un polygone littéral, le prédicat est évalué ligne par ligne contre un polygone de 426 sommets,
# sans index ; la jointure broadcast construit au contraire un index spatial (et des géométries préparées) une
# seule fois. Nous comparons trois écritures de la **même** requête (même résultat).

# %%
import sys
sys.path.append("/opt/workspace/projet_taxi/src")
from taxi_utils import *
import pandas as pd, matplotlib.pyplot as plt
sedona = get_sedona("05_optim_range")
t = sedona.read.format("geoparquet").load(f"{PROC}/trips").select("trip_id", "pickup_geom").repartition(16).cache()
print(t.count(), "points en cache"); t.createOrReplaceTempView("t")
arr = sedona.read.format("geoparquet").load(f"{PROC}/arrondissements"); arr.createOrReplaceTempView("arr")
wkt = arr.where("arrondissement='Sidi Belyout'").selectExpr("ST_AsText(geometry)").first()[0]
env = sedona.sql(f"SELECT ST_AsText(ST_Envelope(ST_GeomFromWKT('{wkt}')))").first()[0]
print("Sommets du polygone :", sedona.sql(f"SELECT ST_NPoints(ST_GeomFromWKT('{wkt}'))").first()[0])

# %%
REQ = {
    "A — Filtre ST_Contains(polygone littéral)":
        f"SELECT COUNT(*) FROM t WHERE ST_Contains(ST_GeomFromWKT('{wkt}'), pickup_geom)",
    "B — Pré-filtre par l'emprise (ST_Intersects bbox) + ST_Contains":
        f"SELECT COUNT(*) FROM t WHERE ST_Intersects(ST_GeomFromWKT('{env}'), pickup_geom) AND ST_Contains(ST_GeomFromWKT('{wkt}'), pickup_geom)",
    "C — Jointure broadcast avec la table (1 polygone)":
        "SELECT COUNT(*) FROM t JOIN (SELECT geometry FROM arr WHERE arrondissement='Sidi Belyout') a ON ST_Contains(a.geometry, t.pickup_geom)",
}
rows = []
for name, q in REQ.items():
    med, times, res = timeit(lambda: sedona.sql(q).collect(), warmup=True)   # nouveau plan à chaque exécution
    rows.append(dict(ecriture=name, median_s=round(med, 3), resultat=res[0][0]))
    print(f"{name:<70} {med:6.2f}s  ->  {res[0][0]:,}")
res = pd.DataFrame(rows); res["acceleration_vs_A"] = (res.median_s.iloc[0] / res.median_s).round(1)
res.to_csv(f"{TAB}/05_optim_requete_zone.csv", index=False); res

# %% [markdown]
# Plans physiques : A et B sont de simples `Filter` évalués ligne par ligne ; C devient un `BroadcastIndexJoin`.

# %%
for name, q in REQ.items():
    print("=" * 15, name); sedona.sql(q).explain()

# %%
fig, ax = plt.subplots(figsize=(9, 3))
ax.barh(res.ecriture.str.split(" — ").str[1], res.median_s, color=["#8a93a6", "#f2a541", "#b5121b"])
for i, v in enumerate(res.median_s): ax.text(v + 0.1, i, f"{v:.2f} s", va="center")
ax.invert_yaxis(); ax.set_xlabel("Temps médian (s), 2 M points en cache"); ax.grid(alpha=.3, axis="x")
ax.set_title("Même requête de zone, trois écritures")
plt.tight_layout(); plt.savefig(f"{FIG}/05_optim_requete_zone.png", dpi=160); plt.show()

# %% [markdown]
# **Conclusion** : pour une requête de zone sur un polygone complexe, il est nettement plus efficace de placer le
# polygone dans une table et d'écrire une **jointure** (que Sedona transforme en `BroadcastIndexJoin`) plutôt que de
# passer le polygone en littéral dans un `WHERE`. Un pré-filtre par l'emprise réduit aussi le nombre de tests exacts.
