# %% [markdown]
# # Notebook 4 — Analyse expérimentale des performances (Apache Sedona / Spark)
#
# Toutes les mesures ci-dessous sont **réelles** (exécutées sur la machine du projet) : Docker Desktop (WSL2),
# Spark 4.0.1 en mode `local[*]` (8 cœurs logiques), 2 Go de mémoire pour le driver/exécuteur, Sedona 1.9.
# Protocole : chaque configuration est exécutée 1 fois « à blanc » (préchauffage JIT, chargement du cache), puis
# 3 fois ; on retient la **médiane**. Les jeux d'entrée sont mis en cache afin de mesurer l'opération spatiale et non
# la lecture disque (sauf pour l'expérience sur le cache).
#
# | Exp. | Opération | Facteurs étudiés |
# |---|---|---|
# | E1 | Initialisation | coût de démarrage Spark + Sedona, 1ʳᵉ requête vs suivantes |
# | E2 | Requête de zone (`ST_Contains`) | taille, cache, GeoParquet vs Parquet brut, index R-tree / Quadtree (API RDD) |
# | E3 | Jointure spatiale points ⋈ arrondissements | taille (100 k → 2 M), broadcast vs partitionnement KDB-tree / Quadtree vs sans optimisation |
# | E4 | Jointure KNN | `ST_KNN` vs produit cartésien + fenêtre |
# | E5 | Parallélisme | nombre de partitions |

# %%
import sys, time, json
t_start = time.time()
sys.path.append("/opt/workspace/projet_taxi/src")
from taxi_utils import *
import numpy as np, pandas as pd, matplotlib.pyplot as plt
from pyspark.sql import functions as F
sedona = get_sedona("04_performance")
t_init = time.time() - t_start
sc = sedona.sparkContext

def conf(**kw):
    for k, v in kw.items():
        for p in ("sedona.", "spark.sedona."):
            sedona.conf.set(p + k, str(v))

def reset_conf():
    conf(**{"join.gridtype": "kdbtree", "global.indextype": "rtree", "join.autoBroadcastJoinThreshold": 10485760,
            "join.optimizationmode": "nonequi", "global.index": "true"})
reset_conf()
PLANS = {}
def plan(df):
    return df._jdf.queryExecution().executedPlan().toString()

trips_all = sedona.read.format("geoparquet").load(f"{PROC}/trips").select("trip_id", "hour", "prix_dh", "pickup_geom", "dropoff_geom")
arr = sedona.read.format("geoparquet").load(f"{PROC}/arrondissements").select("arrondissement", "geometry").cache()
arr.count(); arr.createOrReplaceTempView("arr")
wkt_sb = arr.where("arrondissement = 'Sidi Belyout'").selectExpr("ST_AsText(geometry)").first()[0]
TAILLES = [100_000, 250_000, 500_000, 1_000_000, 2_000_000]
_cache = {}
def subset(n):
    """Sous-échantillon systématique de n courses, mis en cache ; au plus 2 jeux en cache (mémoire limitée à 2 Go)."""
    if n not in _cache:
        for k in [k for k in _cache if k != 2_000_000]:
            _cache.pop(k).unpersist()
        df = trips_all.where(f"trip_id % {2_000_000 // n} = 0") if n < 2_000_000 else trips_all
        _cache[n] = df.repartition(16).cache(); _cache[n].count()
    return _cache[n]
print(subset(2_000_000).count(), "courses en cache")

# %% [markdown]
# ## E1 — Coût d'initialisation et effet « première requête »

# %%
e1 = [("Création SparkSession + enregistrement Sedona", round(t_init, 2))]
q = lambda: sedona.read.format("geoparquet").load(f"{PROC}/trips").where(f"ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)").count()
for i in range(5):
    t0 = time.perf_counter(); q(); e1.append((f"Requête de zone 2 M points — exécution {i+1}", round(time.perf_counter() - t0, 2)))
e1 = pd.DataFrame(e1, columns=["etape", "secondes"]); e1.to_csv(f"{TAB}/04_e1_initialisation.csv", index=False); e1

# %% [markdown]
# ## E2 — Requête de zone : taille, cache, format et index
# ### E2.a Taille des données et mise en cache (DataFrame / SQL)

# %%
rows = []
for n in TAILLES:
    cached = subset(n)
    med_c, _, cnt = timeit(lambda: cached.where(f"ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)").count(), warmup=True)
    rows.append(dict(taille=n, mode="DataFrame en cache", median_s=med_c, resultat=cnt))
gp = sedona.read.format("geoparquet").load(f"{PROC}/trips")
med, _, cnt = timeit(lambda: gp.where(f"ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)").count(), warmup=True)
rows.append(dict(taille=2_000_000, mode="GeoParquet (lecture disque à chaque requête)", median_s=med, resultat=cnt))
PLANS["E2_geoparquet_range"] = plan(gp.where(f"ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)"))
raw = sedona.read.parquet(f"{INTERIM}/trips_raw.parquet")
med, _, cnt = timeit(lambda: raw.where(f"ST_Contains(ST_GeomFromWKT('{wkt_sb}'), ST_Point(pickup_lon, pickup_lat))").count(), warmup=True)
rows.append(dict(taille=2_000_000, mode="Parquet brut + ST_Point à la volée", median_s=med, resultat=cnt))
e2a = pd.DataFrame(rows).round(3); e2a.to_csv(f"{TAB}/04_e2a_range.csv", index=False); e2a

# %% [markdown]
# Plan physique de la requête de zone sur GeoParquet (on observe le filtre spatial et les colonnes lues) :

# %%
print(PLANS["E2_geoparquet_range"][:1500])

# %% [markdown]
# ### E2.b API RDD : requête de zone avec et sans index spatial (R-tree, Quadtree)
# `Adapter.toSpatialRdd` convertit le DataFrame en `SpatialRDD` ; `RangeQuery.SpatialRangeQuery` accepte un
# paramètre `usingIndex`. Le temps de construction de l'index est mesuré séparément.

# %%
from sedona.spark import Adapter, RangeQuery, IndexType, GridType
from shapely import wkt as swkt
fenetre = swkt.loads(wkt_sb)
rows = []
for n in [500_000, 2_000_000]:
    rdd = Adapter.toSpatialRdd(subset(n).select("pickup_geom"), "pickup_geom"); rdd.analyze()
    rdd.rawSpatialRDD.cache().count()
    med, _, cnt = timeit(lambda: RangeQuery.SpatialRangeQuery(rdd, fenetre, False, False).count(), warmup=True)
    rows.append(dict(taille=n, index="aucun", construction_index_s=0.0, requete_median_s=med, resultat=cnt))
    for it in (IndexType.RTREE, IndexType.QUADTREE):
        t0 = time.perf_counter(); rdd.buildIndex(it, False); rdd.indexedRawRDD.cache().count(); t_build = time.perf_counter() - t0
        med, _, cnt = timeit(lambda: RangeQuery.SpatialRangeQuery(rdd, fenetre, False, True).count(), warmup=True)
        rows.append(dict(taille=n, index=str(it).split(".")[-1], construction_index_s=t_build, requete_median_s=med, resultat=cnt))
        rdd.indexedRawRDD.unpersist()
e2b = pd.DataFrame(rows).round(3); e2b.to_csv(f"{TAB}/04_e2b_rdd_index.csv", index=False); e2b

# %% [markdown]
# ## E3 — Jointure spatiale : prises en charge ⋈ 16 arrondissements (`ST_Contains`)
# Configurations :
# * **Broadcast Index Join** : la petite table (16 polygones) est diffusée à tous les exécuteurs avec un index (défaut de Sedona) ;
# * **Partitionnement KDB-tree** / **Quadtree** : broadcast désactivé, les deux côtés sont partitionnés spatialement
#   (`RangeJoin`), puis un index local est construit dans chaque partition ;
# * **Sans optimisation spatiale** : `join.optimizationmode = none` → produit cartésien filtré (`BroadcastNestedLoopJoin`).

# %%
CONFIGS = {
    "Broadcast index join (défaut)": dict(),
    "Partitionné KDB-tree + R-tree": {"join.autoBroadcastJoinThreshold": -1, "join.gridtype": "kdbtree", "global.indextype": "rtree"},
    "Partitionné Quadtree + Quadtree": {"join.autoBroadcastJoinThreshold": -1, "join.gridtype": "quadtree", "global.indextype": "quadtree"},
    "Sans optimisation spatiale": {"join.optimizationmode": "none"},
}
def join_query(n):
    subset(n).createOrReplaceTempView("pts")
    return sedona.sql("SELECT a.arrondissement, COUNT(*) c FROM pts p JOIN arr a ON ST_Contains(a.geometry, p.pickup_geom) GROUP BY a.arrondissement")

rows = []
for n in TAILLES:
    for name, cfg in CONFIGS.items():
        if name.startswith("Sans") and n > 500_000:
            continue
        reset_conf(); conf(**cfg)
        df = join_query(n)
        # nouveau plan à chaque exécution : ré-exécuter le même DataFrame réutiliserait les sorties de shuffle
        med, times, res = timeit(lambda: join_query(n).collect(), warmup=True)
        rows.append(dict(configuration=name, taille=n, median_s=med, min_s=min(times), max_s=max(times), lignes_jointes=sum(r.c for r in res)))
        if n == 500_000:
            PLANS[f"E3_{name}"] = plan(df)
        print(f"{name:<35} {n:>9,}  {med:6.2f}s")
reset_conf()
e3 = pd.DataFrame(rows).round(3); e3.to_csv(f"{TAB}/04_e3_join.csv", index=False)
e3.pivot(index="taille", columns="configuration", values="median_s")

# %% [markdown]
# ### Piège de mesure : ré-exécuter le même DataFrame
# Lors d'une première version du protocole, la jointure de 2 M points semblait prendre 0,04 s. Cause : une 2ᵉ action
# sur **le même** objet DataFrame réutilise les fichiers de shuffle déjà produits (étapes « skipped » dans l'interface
# Spark) ; seule l'agrégation finale est recalculée. Démonstration :

# %%
reset_conf(); conf(**CONFIGS["Partitionné KDB-tree + R-tree"])
same = join_query(2_000_000); same.collect()
t_same, _, _ = timeit(lambda: same.collect())
t_new, _, _ = timeit(lambda: join_query(2_000_000).collect())
reset_conf()
piege = pd.DataFrame({"protocole": ["Même DataFrame ré-exécuté (shuffle réutilisé)", "Nouveau plan à chaque exécution"],
                      "median_s": [round(t_same, 3), round(t_new, 3)]})
piege.to_csv(f"{TAB}/04_e3_piege_mesure.csv", index=False); piege

# %%
for k, v in PLANS.items():
    if k.startswith("E3"):
        print("=" * 20, k); print(v[:900])

# %%
fig, ax = plt.subplots(figsize=(9, 4.5))
for name, g in e3.groupby("configuration"):
    ax.plot(g.taille / 1e6, g.median_s, marker="o", label=name)
ax.set_xlabel("Nombre de points (millions)"); ax.set_ylabel("Temps médian (s)"); ax.grid(alpha=.3); ax.legend(fontsize=8)
ax.set_title("E3 — Jointure spatiale points ⋈ arrondissements : passage à l'échelle")
plt.tight_layout(); plt.savefig(f"{FIG}/04_e3_jointure.png", dpi=160); plt.show()

# %% [markdown]
# ## E4 — Jointure KNN : `ST_KNN` (Sedona) vs approche naïve (produit cartésien + fenêtre)
# Requêtes = prises en charge, objets = points de dépose ; k = 5. L'approche naïve calcule toutes les N×M distances
# puis garde les 5 plus petites par requête (`row_number()` sur une fenêtre).

# %%
from pyspark.sql.window import Window
rows = []
pk = subset(2_000_000).select(F.col("trip_id").alias("rid"), "pickup_geom")
dp = subset(2_000_000).select(F.col("trip_id").alias("oid"), "dropoff_geom")
for nq, no in [(1_000, 5_000), (5_000, 20_000), (10_000, 50_000), (50_000, 200_000)]:
    Q = pk.limit(nq).cache(); O = dp.where("oid % 7 = 3").limit(no).cache(); Q.count(); O.count()
    Q.createOrReplaceTempView("Q"); O.createOrReplaceTempView("O")
    knn_q = lambda: sedona.sql("SELECT q.rid, o.oid FROM Q q JOIN O o ON ST_KNN(q.pickup_geom, o.dropoff_geom, 5, false)")
    knn = knn_q()
    med_k, _, _ = timeit(lambda: knn_q().count(), warmup=True)
    if nq * no <= 1e8:
        naive = sedona.sql("SELECT q.rid, o.oid, ST_Distance(q.pickup_geom, o.dropoff_geom) d FROM Q q CROSS JOIN O o") \
                      .withColumn("rk", F.row_number().over(Window.partitionBy("rid").orderBy("d"))).where("rk <= 5")
        med_n, _, _ = timeit(lambda: naive.count(), repeat=1, warmup=False)
    else:
        med_n = np.nan
    rows.append(dict(requetes=nq, objets=no, paires_naif=nq * no, st_knn_s=med_k, naif_s=med_n))
    print(rows[-1]); Q.unpersist(); O.unpersist()
PLANS["E4_knn"] = plan(knn)
e4 = pd.DataFrame(rows).round(3); e4["acceleration"] = (e4.naif_s / e4.st_knn_s).round(1)
e4.to_csv(f"{TAB}/04_e4_knn.csv", index=False); e4

# %% [markdown]
# ## E5 — Effet du nombre de partitions (jointure 2 M points, partitionnement KDB-tree)

# %%
rows = []
reset_conf(); conf(**CONFIGS["Partitionné KDB-tree + R-tree"])
base = subset(2_000_000)
for p in [2, 4, 8, 16, 32, 64]:
    d = base.repartition(p).cache(); d.count(); d.createOrReplaceTempView("pts")
    med, _, _ = timeit(lambda: sedona.sql("SELECT COUNT(*) FROM pts p JOIN arr a ON ST_Contains(a.geometry, p.pickup_geom)").collect(), warmup=True)
    rows.append(dict(partitions=p, median_s=med)); print(p, round(med, 2)); d.unpersist()
reset_conf()
e5 = pd.DataFrame(rows).round(3); e5.to_csv(f"{TAB}/04_e5_partitions.csv", index=False)

fig, axs = plt.subplots(1, 3, figsize=(16, 4))
e2c = e2a[e2a["mode"] == "DataFrame en cache"]
axs[0].plot(e2c.taille / 1e6, e2c.median_s, marker="o", color="#2a9d8f"); axs[0].set_title("E2 — Requête de zone (cache)")
axs[0].set_xlabel("millions de points"); axs[0].set_ylabel("s")
axs[1].plot(e5.partitions, e5.median_s, marker="o", color="#e76f51"); axs[1].set_xscale("log", base=2)
axs[1].set_title("E5 — Partitions (jointure 2 M, KDB-tree)"); axs[1].set_xlabel("partitions"); axs[1].set_ylabel("s")
e4p = e4.dropna()
axs[2].bar(np.arange(len(e4p)) - .2, e4p.naif_s, .4, label="Produit cartésien + fenêtre", color="#b0b0b0")
axs[2].bar(np.arange(len(e4p)) + .2, e4p.st_knn_s, .4, label="ST_KNN (Sedona)", color="#264653")
axs[2].set_xticks(range(len(e4p)), [f"{a//1000}k×{b//1000}k" for a, b in zip(e4p.requetes, e4p.objets)])
axs[2].set_yscale("log"); axs[2].set_title("E4 — KNN (k=5)"); axs[2].set_ylabel("s (log)"); axs[2].legend(fontsize=8)
for a in axs: a.grid(alpha=.3)
plt.tight_layout(); plt.savefig(f"{FIG}/04_e2_e4_e5.png", dpi=160); plt.show()

# %%
with open(f"{TAB}/04_plans_execution.txt", "w") as f:
    for k, v in PLANS.items():
        f.write("=" * 30 + f" {k}\n{v}\n\n")
print(f"Plans sauvegardés. Durée totale du notebook : {(time.time()-t_start)/60:.1f} min")
