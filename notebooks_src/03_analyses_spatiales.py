# %% [markdown]
# # Notebook 3 — Analyses spatiales : optimisation des petits taxis et estimation des coûts
#
# **Question de recherche :** *Où et quand se concentre la demande de petits taxis à Casablanca, comment
# réduire les kilomètres parcourus à vide grâce à une affectation spatiale des courses, où implanter de
# nouvelles stations, et combien coûte une course selon l'origine, la destination et l'heure ?*
#
# | § | Composante demandée | Application au problème |
# |---|---|---|
# | 5.1 | Requêtes de zone (`ST_Contains`, `ST_Within`, `ST_Intersects`) | demande dans l'hyper-centre, trajets traversant le centre |
# | 5.2 | Requêtes de distance (`ST_DWithin`, `ST_Distance*`) | demande autour des gares, couverture des stations de taxis |
# | 5.3 | Plus proches voisins (NN / KNN) | stations les plus proches, **dispatch du taxi libre le plus proche** |
# | 5.4 | Jointures spatiales | demande par arrondissement, matrice OD, points chauds H3, nouvelles stations |
# | 6 | Estimation des coûts | prix par OD et par heure, sensibilité tarifaire, économie du chauffeur |

# %%
import sys, time
sys.path.append("/opt/workspace/projet_taxi/src")
from taxi_utils import *
import numpy as np, pandas as pd, geopandas as gpd
import matplotlib.pyplot as plt
from pyspark.sql import functions as F
from pyspark import StorageLevel
pd.set_option("display.width", 180)

sedona = get_sedona("03_analyses")
M = CRS_METRIC
load = lambda n: sedona.read.format("geoparquet").load(f"{PROC}/{n}")
trips = load("trips").persist(StorageLevel.MEMORY_AND_DISK)
arr, zone, poi, stands, gares, pop = (load(n) for n in ["arrondissements", "zone_service", "poi", "taxi_stands", "gares", "population_h3"])
for n, df in dict(trips=trips, arr=arr, zone=zone, poi=poi, stands=stands, gares=gares, pop=pop).items():
    df.createOrReplaceTempView(n)
print(f"{trips.count():,} courses chargées")
# Versions projetées en UTM 29N (mètres) pour les calculs de distance
sedona.sql(f"""SELECT trip_id, pickup_datetime, dropoff_datetime, hour, jour_semaine, prix_dh, dist_route_km, duree_min,
                      ST_Transform(pickup_geom, 'EPSG:4326', '{M}') AS pk_m, ST_Transform(dropoff_geom, 'EPSG:4326', '{M}') AS dp_m
               FROM trips""").createOrReplaceTempView("trips_m")
sedona.sql(f"SELECT osm_id, name, ST_Transform(geometry, 'EPSG:4326', '{M}') AS g_m, geometry FROM stands").createOrReplaceTempView("stands_m")
sedona.sql(f"SELECT name, arrondissement, ST_Transform(geometry, 'EPSG:4326', '{M}') AS g_m, geometry FROM gares WHERE arrondissement IS NOT NULL").createOrReplaceTempView("gares_m")
g_arr = gpd.GeoDataFrame(arr.select("arrondissement", "surface_km2", "geometry").toPandas(), geometry="geometry", crs=4326)

# %% [markdown]
# ## 5.1 Requêtes de zone (spatial range queries)
# ### a) `ST_Contains` — courses prises en charge dans l'arrondissement de Sidi Belyout (centre des affaires)

# %%
wkt_sb = arr.where("arrondissement = 'Sidi Belyout'").selectExpr("ST_AsText(geometry)").first()[0]
q = sedona.sql(f"""
    SELECT COUNT(*) AS courses, ROUND(AVG(prix_dh),2) AS prix_moyen, ROUND(AVG(dist_route_km),2) AS dist_moy_km,
           ROUND(100*AVG(CASE WHEN hour BETWEEN 7 AND 9 THEN 1 ELSE 0 END),1) AS pct_pointe_matin
    FROM trips WHERE ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)""")
t0 = time.time(); res_sb = q.toPandas(); print(f"({time.time()-t0:.1f}s)"); print(res_sb.to_string(index=False))
q.explain()

# %% [markdown]
# ### b) `ST_Within` — prises en charge dans l'hyper-centre (rayon de 1 km autour de la place Mohammed V)
# Le tampon est construit en mètres (UTM 29N) puis reprojeté en WGS84 pour être comparé aux points.

# %%
PLACE_MV = (-7.6187, 33.5928)
hyper = sedona.sql(f"""SELECT ST_Transform(ST_Buffer(ST_Transform(ST_Point({PLACE_MV[0]}, {PLACE_MV[1]}), 'EPSG:4326', '{M}'), 1000),
                                     '{M}', 'EPSG:4326') AS g""").first()[0]
hyper_wkt = hyper.wkt
sedona.sql(f"""
    SELECT CASE WHEN ST_Within(pickup_geom, ST_GeomFromWKT('{hyper_wkt}')) THEN 'Hyper-centre (3,1 km²)' ELSE 'Reste de la ville' END AS zone,
           COUNT(*) AS courses, ROUND(AVG(prix_dh),2) AS prix_moyen, ROUND(AVG(duree_min),1) AS duree_moy
    FROM trips GROUP BY 1""").show(truncate=False)

# %% [markdown]
# ### c) `ST_Intersects` — trajets (segments origine→destination) qui **traversent** l'hyper-centre sans y commencer ni y finir
# Ces trajets de transit contribuent à la congestion du centre : ils sont des candidats à un contournement.

# %%
transit = sedona.sql(f"""
    WITH h AS (SELECT ST_GeomFromWKT('{hyper_wkt}') AS g)
    SELECT COUNT(*) AS trajets_transit,
           ROUND(100 * COUNT(*) / (SELECT COUNT(*) FROM trips), 2) AS pct_total
    FROM trips, h
    WHERE ST_Intersects(ST_MakeLine(pickup_geom, dropoff_geom), h.g)
      AND NOT ST_Within(pickup_geom, h.g) AND NOT ST_Within(dropoff_geom, h.g)""")
transit.show()

# %% [markdown]
# ## 5.2 Requêtes basées sur la distance
# ### a) Unités de distance : pourquoi projeter ?
# Distance Casa-Voyageurs → Casa-Port calculée de 4 façons.

# %%
cv = sedona.sql("SELECT geometry FROM gares WHERE name = 'Casa Voyageurs'").first()[0]
cp = sedona.sql("SELECT geometry FROM gares WHERE name LIKE 'Casa Port%'").first()[0]
sedona.sql(f"""
    WITH p AS (SELECT ST_GeomFromWKT('{cv.wkt}') a, ST_GeomFromWKT('{cp.wkt}') b)
    SELECT ROUND(ST_Distance(a, b), 5) AS st_distance_degres,
           ROUND(ST_DistanceSphere(a, b), 1) AS st_distancesphere_m,
           ROUND(ST_DistanceSpheroid(a, b), 1) AS st_distancespheroid_m,
           ROUND(ST_Distance(ST_Transform(a, 'EPSG:4326', '{M}'), ST_Transform(b, 'EPSG:4326', '{M}')), 1) AS utm29n_m
    FROM p""").show()

# %% [markdown]
# ### b) `ST_DWithin` — demande de taxis à moins de 300 m des gares ONCF (jointure de distance)

# %%
t0 = time.time()
gare_dem = sedona.sql("""
    SELECT g.name AS gare, COUNT(*) AS prises_en_charge, ROUND(AVG(t.prix_dh),2) AS prix_moyen,
           ROUND(AVG(t.dist_route_km),2) AS dist_moy_km
    FROM trips_m t JOIN gares_m g ON ST_DWithin(t.pk_m, g.g_m, 300)
    GROUP BY g.name ORDER BY prises_en_charge DESC""").toPandas()
print(f"({time.time()-t0:.1f}s)"); print(gare_dem.to_string(index=False))
gare_dem.to_csv(f"{TAB}/03_demande_gares.csv", index=False)

prof_cv = sedona.sql("""
    SELECT t.hour, COUNT(*) AS n FROM trips_m t JOIN gares_m g ON ST_DWithin(t.pk_m, g.g_m, 300)
    WHERE g.name = 'Casa Voyageurs' AND t.jour_semaine < 5 GROUP BY t.hour ORDER BY t.hour""").toPandas()
fig, ax = plt.subplots(figsize=(9, 3.3)); ax.bar(prof_cv.hour, prof_cv.n / 5, color="#264653")
ax.set_title("Casa-Voyageurs : prises en charge à moins de 300 m, jour ouvrable moyen"); ax.set_xlabel("Heure"); ax.set_ylabel("Courses / heure")
ax.set_xticks(range(24)); ax.grid(alpha=.3, axis="y"); plt.tight_layout(); plt.savefig(f"{FIG}/03_casa_voyageurs_horaire.png", dpi=160); plt.show()

# %% [markdown]
# ### c) Couverture des stations de taxis existantes : part de la demande à moins de 300 m / 500 m d'une station

# %%
tot = trips.count()
cov = {}
for r in (300, 500):
    cov[r] = sedona.sql(f"""SELECT COUNT(DISTINCT t.trip_id) FROM trips_m t JOIN stands_m s ON ST_DWithin(t.pk_m, s.g_m, {r})""").first()[0]
    print(f"Prises en charge à moins de {r} m d'une station OSM : {cov[r]:,} ({100*cov[r]/tot:.1f} %)")

# %% [markdown]
# ## 5.3 Plus proches voisins (NN / KNN)
# ### a) Les 5 stations de taxis les plus proches de deux pôles (gare Casa-Voyageurs, CHU Ibn Rochd)

# %%
chu = sedona.sql("SELECT name, geometry FROM poi WHERE categorie='hopital' AND lower(name) LIKE '%ibn rochd%'").first()
for nom, g in [("Casa Voyageurs", cv), (chu["name"], chu["geometry"])]:
    print(f"\n5 stations les plus proches de : {nom}")
    sedona.sql(f"""
        SELECT COALESCE(name, '(sans nom)') AS station, ROUND(ST_DistanceSphere(geometry, ST_GeomFromWKT('{g.wkt}'))) AS distance_m
        FROM stands ORDER BY ST_DistanceSphere(geometry, ST_GeomFromWKT('{g.wkt}')) LIMIT 5""").show(truncate=45)

# %% [markdown]
# ### b) Dispatch : affecter à chaque client le taxi libre le plus proche (jointure KNN)
# **Scénario.** Sur une fenêtre de 15 minutes, les *demandes* sont les prises en charge de la fenêtre et les
# *taxis libres* sont les véhicules qui viennent de déposer un client dans les 15 minutes précédentes (à leur point
# de dépose). Trois stratégies sont comparées sur le même nombre de clients servis :
# * **A — Maraude (référence actuelle)** : dans l'ordre d'arrivée, le client prend un taxi libre *quelconque*
#   circulant dans un rayon de 2 km (pas de coordination ; le plus proche à défaut) ;
# * **B — Séquentiel « plus proche »** : dans l'ordre d'arrivée, le client reçoit le taxi libre le plus proche
#   (logique d'une application de réservation simple, décision myope) ;
# * **C — Lot KNN + glouton (Sedona)** : la jointure `ST_KNN` fournit les 5 taxis libres les plus proches de chaque
#   client de la fenêtre ; une affectation gloutonne (paires triées par distance croissante) attribue chaque taxi à
#   au plus un client. Le KNN réduit l'espace de recherche de N×M paires à N×5.
#
# Indicateurs : km d'approche à vide (distance réseau ≈ vol d'oiseau × 1,30), temps d'attente, coût d'exploitation.

# %%
vitesse_h = np.array([32,33,34,34,32,28,22,15,13,16,19,19,18,18,19,18,16,14,13,15,19,23,27,30], float)

def dispatch(t_debut, k=5, fenetre_min=15, rayon_maraude=2000, seed=1):
    rng_ = np.random.default_rng(seed)
    t1 = pd.Timestamp(t_debut); t2 = t1 + pd.Timedelta(minutes=fenetre_min); t0_ = t1 - pd.Timedelta(minutes=fenetre_min)
    req = sedona.sql(f"SELECT trip_id AS req_id, pickup_datetime AS t, hour, pk_m AS g FROM trips_m WHERE pickup_datetime >= '{t1}' AND pickup_datetime < '{t2}'")
    taxi = sedona.sql(f"SELECT trip_id AS taxi_id, dropoff_datetime AS libre_depuis, dp_m AS g2 FROM trips_m WHERE dropoff_datetime >= '{t0_}' AND dropoff_datetime < '{t1}'")
    req.createOrReplaceTempView("req"); taxi.createOrReplaceTempView("taxi")
    tk = time.time()
    cand = sedona.sql(f"""SELECT r.req_id, x.taxi_id, ST_Distance(r.g, x.g2) AS d FROM req r JOIN taxi x ON ST_KNN(r.g, x.g2, {k}, false)""").toPandas()
    t_knn = time.time() - tk
    R = req.selectExpr("req_id", "t", "hour", "ST_X(g) x", "ST_Y(g) y").toPandas().sort_values("t").reset_index(drop=True)
    T = taxi.selectExpr("taxi_id", "libre_depuis", "ST_X(g2) x", "ST_Y(g2) y").toPandas().reset_index(drop=True)
    n = min(len(R), len(T)); RX, TX = R[["x", "y"]].to_numpy(), T[["x", "y"]].to_numpy()

    def sequentiel(choix):
        libre, out = np.ones(len(T), bool), []
        for i in range(n):
            dd = np.hypot(TX[:, 0] - RX[i, 0], TX[:, 1] - RX[i, 1]); dd[~libre] = np.inf
            j = choix(dd); libre[j] = False; out.append(dd[j])
        return np.array(out)
    def maraude(dd):
        proches = np.where(dd <= rayon_maraude)[0]
        return rng_.choice(proches) if len(proches) else dd.argmin()
    tb = time.time(); A = sequentiel(maraude); B = sequentiel(np.argmin); t_brut = time.time() - tb
    # --- C : KNN + glouton global
    used_r, used_t, dist = set(), set(), []
    for r_, t_, d_ in cand.sort_values("d").itertuples(index=False):
        if r_ in used_r or t_ in used_t: continue
        used_r.add(r_); used_t.add(t_); dist.append(d_)
        if len(dist) == n: break
    n_knn = len(dist)
    # clients restants (leurs 5 candidats déjà pris) : plus proche taxi encore libre
    Rr = R[~R.req_id.isin(used_r)]; Tr = T[~T.taxi_id.isin(used_t)].copy()
    for x, y in Rr[["x", "y"]].itertuples(index=False):
        if len(dist) >= n or Tr.empty: break
        dd = np.hypot(Tr.x.values - x, Tr.y.values - y); j = dd.argmin(); dist.append(dd[j]); Tr = Tr.drop(Tr.index[j])
    C = np.array(dist)
    v = vitesse_h[int(R.hour.iloc[0])]
    out = dict(fenetre=t1.strftime("%a %d/%m %Hh%M"), demandes=len(R), taxis_libres=len(T), servis=n,
               pct_servis_par_knn=round(100 * n_knn / n, 1), t_knn_spark_s=round(t_knn, 2), t_force_brute_s=round(t_brut, 2))
    for lab, arr_ in [("A_maraude", A), ("B_sequentiel", B), ("C_knn", C)]:
        km = arr_ * DETOUR / 1000
        out[f"km_{lab}"] = km.mean(); out[f"min_{lab}"] = km.mean() / v * 60; out[f"kmtot_{lab}"] = km.sum()
    return out

FENETRES = ["2026-11-02 08:00", "2026-11-03 13:00", "2026-11-05 18:00", "2026-11-07 23:00"]
disp = pd.DataFrame([dispatch(f) for f in FENETRES])
disp["gain_C_vs_A_pct"] = (100 * (1 - disp.kmtot_C_knn / disp.kmtot_A_maraude)).round(1)
disp["gain_C_vs_B_pct"] = (100 * (1 - disp.kmtot_C_knn / disp.kmtot_B_sequentiel)).round(1)
disp = disp.round(2); disp.to_csv(f"{TAB}/03_dispatch.csv", index=False)
disp[["fenetre", "demandes", "taxis_libres", "servis", "km_A_maraude", "km_B_sequentiel", "km_C_knn",
      "min_A_maraude", "min_B_sequentiel", "min_C_knn", "gain_C_vs_A_pct", "gain_C_vs_B_pct", "t_knn_spark_s", "t_force_brute_s"]]

# %%
sedona.sql("SELECT r.req_id, x.taxi_id FROM req r JOIN taxi x ON ST_KNN(r.g, x.g2, 5, false)").explain()

# %%
fig, axs = plt.subplots(1, 2, figsize=(13, 3.9)); lab = disp.fenetre
w = 0.27; xi = np.arange(len(disp))
cols = {"A_maraude": ("A — Maraude (taxi quelconque < 2 km)", "#b0b0b0"), "B_sequentiel": ("B — Séquentiel plus proche", "#f4a261"),
        "C_knn": ("C — Lot KNN + glouton (Sedona)", "#e76f51")}
for i, (kcol, (lbl, c)) in enumerate(cols.items()):
    axs[0].bar(xi + (i - 1) * w, disp[f"km_{kcol}"], w, label=lbl, color=c)
    axs[1].bar(xi + (i - 1) * w, disp[f"min_{kcol}"], w, color=c)
axs[0].set_ylabel("km à vide par course"); axs[0].set_title("Distance d'approche moyenne"); axs[0].legend(fontsize=8)
axs[1].set_ylabel("minutes"); axs[1].set_title("Temps d'attente moyen du client (approche)")
for a in axs: a.set_xticks(xi, lab); a.grid(alpha=.3, axis="y")
plt.tight_layout(); plt.savefig(f"{FIG}/03_dispatch.png", dpi=160); plt.show()

# %% [markdown]
# **Extrapolation journalière** : le gain moyen par course (C par rapport à A, la situation actuelle) observé sur les
# 4 fenêtres est appliqué au volume quotidien moyen de courses simulées. Ordre de grandeur indicatif.

# %%
gain_par_course_km = (disp.km_A_maraude - disp.km_C_knn).mean()
courses_jour = tot / 7
extra = pd.DataFrame({"indicateur": ["km à vide par course — maraude (A)", "km à vide par course — KNN (C)",
                                     "Gain moyen par course (km)", "Courses par jour (simulées)",
                                     "km à vide évités par jour", "Économie d'exploitation par jour (DH)", "Économie annuelle (M DH)"],
                      "valeur": [round(disp.km_A_maraude.mean(), 2), round(disp.km_C_knn.mean(), 2), round(gain_par_course_km, 2),
                                 round(courses_jour), round(gain_par_course_km * courses_jour),
                                 round(gain_par_course_km * courses_jour * COUT_KM_EXPLOITATION),
                                 round(gain_par_course_km * courses_jour * COUT_KM_EXPLOITATION * 365 / 1e6, 1)]})
extra.to_csv(f"{TAB}/03_dispatch_extrapolation.csv", index=False); extra

# %% [markdown]
# ## 5.4 Jointures spatiales
# ### a) Courses ⋈ arrondissements (`ST_Contains`) : demande, chiffre d'affaires, demande par habitant

# %%
t0 = time.time()
pk_arr = sedona.sql("""SELECT t.trip_id, t.hour, t.prix_dh, t.dist_route_km, a.arrondissement AS arr_o
                       FROM trips t JOIN arr a ON ST_Contains(a.geometry, t.pickup_geom)""")
dp_arr = sedona.sql("""SELECT t.trip_id, a.arrondissement AS arr_d FROM trips t JOIN arr a ON ST_Contains(a.geometry, t.dropoff_geom)""")
od = pk_arr.join(dp_arr, "trip_id").persist(StorageLevel.MEMORY_AND_DISK)
print(f"{od.count():,} courses avec origine et destination localisées ({time.time()-t0:.1f}s)")
od.createOrReplaceTempView("od")
pop_arr = pd.read_csv(f"{TAB}/population_par_arrondissement.csv")
stat = sedona.sql("""SELECT arr_o AS arrondissement, COUNT(*) AS courses, ROUND(SUM(prix_dh)) AS ca_dh,
                            ROUND(AVG(prix_dh),2) AS prix_moyen, ROUND(AVG(dist_route_km),2) AS dist_moy_km
                     FROM od GROUP BY arr_o""").toPandas().merge(pop_arr, on="arrondissement")
stat["courses_jour"] = (stat.courses / 7).round()
stat["courses_jour_1000hab"] = (1000 * stat.courses / 7 / stat.population).round(2)
stat["courses_jour_km2"] = (stat.courses / 7 / stat.surface_km2).round()
arrivees = sedona.sql("SELECT arr_d AS arrondissement, COUNT(*) AS arrivees FROM od GROUP BY arr_d").toPandas()
stat = stat.merge(arrivees, on="arrondissement")
stat["solde_taxis_jour"] = ((stat.arrivees - stat.courses) / 7).round()   # >0 : excédent de taxis libérés
stat = stat.sort_values("courses", ascending=False)
stat.to_csv(f"{TAB}/03_stats_arrondissements.csv", index=False)
stat[["arrondissement", "courses_jour", "courses_jour_1000hab", "courses_jour_km2", "prix_moyen", "dist_moy_km", "ca_dh", "solde_taxis_jour"]]

# %%
g = g_arr.merge(stat, on="arrondissement")
fig, axs = plt.subplots(1, 2, figsize=(15, 6))
g.plot(ax=axs[0], column="courses_jour_km2", cmap="OrRd", legend=True, edgecolor="k", linewidth=.5, legend_kwds={"shrink": .6, "label": "courses / jour / km²"})
g.plot(ax=axs[1], column="solde_taxis_jour", cmap="RdBu", legend=True, edgecolor="k", linewidth=.5,
       vmin=-g.solde_taxis_jour.abs().max(), vmax=g.solde_taxis_jour.abs().max(), legend_kwds={"shrink": .6, "label": "arrivées − départs / jour"})
for a, t in zip(axs, ["Densité de demande (prises en charge / jour / km²)", "Solde de taxis : rouge = déficit, bleu = excédent"]):
    a.set_title(t); a.set_axis_off()
    for _, r in g.iterrows():
        c = r.geometry.representative_point(); a.annotate(r.arrondissement, (c.x, c.y), fontsize=6.5, ha="center")
plt.tight_layout(); plt.savefig(f"{FIG}/03_choroplethes_arrondissements.png", dpi=160, bbox_inches="tight"); plt.show()

# %% [markdown]
# ### b) Rééquilibrage de la flotte selon la période : solde (arrivées − départs) par arrondissement

# %%
per = sedona.sql("""
    SELECT CASE WHEN hour BETWEEN 6 AND 10 THEN '1_matin' WHEN hour BETWEEN 11 AND 15 THEN '2_midi'
                WHEN hour BETWEEN 16 AND 20 THEN '3_soir' ELSE '4_nuit' END AS periode, arr, SUM(s) AS solde
    FROM (SELECT hour, arr_o AS arr, -1 AS s FROM od UNION ALL SELECT hour, arr_d AS arr, 1 AS s FROM od)
    GROUP BY 1, 2""").toPandas()
solde = (per.pivot(index="arr", columns="periode", values="solde") / 7).round().astype(int)
solde.to_csv(f"{TAB}/03_solde_par_periode.csv"); solde.sort_values("1_matin")

# %% [markdown]
# ### c) Matrice origine-destination entre arrondissements (part des courses, %)

# %%
odm = od.groupBy("arr_o", "arr_d").count().toPandas().pivot(index="arr_o", columns="arr_d", values="count").fillna(0)
ordre = stat.arrondissement.tolist(); odm = odm.loc[ordre, ordre]
fig, ax = plt.subplots(figsize=(10, 8.5))
im = ax.imshow(100 * odm / odm.values.sum(), cmap="viridis")
ax.set_xticks(range(len(ordre)), ordre, rotation=90, fontsize=8); ax.set_yticks(range(len(ordre)), ordre, fontsize=8)
ax.set_xlabel("Arrondissement de destination"); ax.set_ylabel("Arrondissement d'origine")
plt.colorbar(im, label="% des courses"); ax.set_title("Matrice OD des courses de petits taxis (simulation)")
plt.tight_layout(); plt.savefig(f"{FIG}/03_matrice_od.png", dpi=160); plt.show()
print("Part des courses internes à un même arrondissement :", round(100 * np.trace(odm.values) / odm.values.sum(), 1), "%")

# %% [markdown]
# ### d) Points chauds H3 (résolution 9, ~0,1 km²) et proposition de nouvelles stations
# 1. agrégation des prises en charge par cellule H3 (`ST_H3CellIDs`) ;
# 2. **KNN** cellule → station existante la plus proche ;
# 3. sélection gloutonne des 15 cellules les plus demandées situées à plus de 500 m d'une station et
#    distantes d'au moins 800 m entre elles.

# %%
sedona.sql("""SELECT ST_H3CellIDs(pickup_geom, 9, false)[0] AS h3, COUNT(*) AS n, AVG(prix_dh) AS prix FROM trips GROUP BY 1""") \
      .createOrReplaceTempView("h3c")
cells = sedona.sql(f"""SELECT h3, n, prix, ST_H3ToGeom(array(h3))[0] AS geometry,
                              ST_Transform(ST_Centroid(ST_H3ToGeom(array(h3))[0]), 'EPSG:4326', '{M}') AS c_m FROM h3c""")
cells.createOrReplaceTempView("cells")
cells_nn = sedona.sql("""SELECT c.h3, c.n, c.prix, c.geometry, ST_X(c.c_m) x, ST_Y(c.c_m) y, ST_Distance(c.c_m, s.g_m) AS d_station
                         FROM cells c JOIN stands_m s ON ST_KNN(c.c_m, s.g_m, 1, false)""").toPandas()
print(len(cells_nn), "cellules H3 actives ; médiane de distance à la station la plus proche :", round(cells_nn.d_station.median()), "m")
cand = cells_nn[cells_nn.d_station > 500].sort_values("n", ascending=False)
choix = []
for r in cand.itertuples():
    if all(np.hypot(r.x - c.x, r.y - c.y) >= 800 for c in choix):
        choix.append(r)
    if len(choix) == 15: break
prop = pd.DataFrame(choix)[["h3", "n", "prix", "x", "y", "d_station", "geometry"]]
prop["courses_jour"] = (prop.n / 7).round()
gp = gpd.GeoDataFrame(prop, geometry=gpd.points_from_xy(prop.x, prop.y), crs=32629).to_crs(4326)
gp["lon"], gp["lat"] = gp.geometry.x, gp.geometry.y
gp = gp.sjoin(g_arr[["arrondissement", "geometry"]], how="left").drop(columns="index_right")
gp[["arrondissement", "courses_jour", "d_station", "lon", "lat"]].round(4).to_csv(f"{TAB}/03_stations_proposees.csv", index=False)
gp[["arrondissement", "courses_jour", "d_station", "lon", "lat"]].round(4)

# %% [markdown]
# Gain de couverture : part des prises en charge à moins de 300 m d'une station, avant / après les 15 propositions
# (jointure de distance `ST_DWithin`).

# %%
sedona.createDataFrame(gp[["lon", "lat"]].reset_index()).selectExpr("index AS id", f"ST_Transform(ST_Point(lon, lat), 'EPSG:4326', '{M}') AS g_m") \
      .createOrReplaceTempView("new_m")
sedona.sql("SELECT g_m FROM stands_m UNION ALL SELECT g_m FROM new_m").createOrReplaceTempView("all_m")
apres = sedona.sql("SELECT COUNT(DISTINCT t.trip_id) FROM trips_m t JOIN all_m s ON ST_DWithin(t.pk_m, s.g_m, 300)").first()[0]
couv = pd.DataFrame({"reseau": ["12 stations OSM existantes", "+ 15 stations proposées"],
                     "pct_demande_a_300m": [round(100 * cov[300] / tot, 1), round(100 * apres / tot, 1)]})
couv.to_csv(f"{TAB}/03_couverture_stations.csv", index=False); couv

# %%
gcells = gpd.GeoDataFrame(cells_nn, geometry="geometry", crs=4326)
g_st = gpd.GeoDataFrame(stands.select("name", "geometry").toPandas(), geometry="geometry", crs=4326)
fig, ax = plt.subplots(figsize=(11, 8))
from matplotlib.colors import LogNorm
gcells.assign(cj=gcells.n / 7).plot(ax=ax, column="cj", cmap="magma_r", norm=LogNorm(vmin=1, vmax=gcells.n.max() / 7), legend=True,
                                     legend_kwds={"label": "courses / jour / cellule H3 (échelle log)", "shrink": .6})
g_arr.boundary.plot(ax=ax, color="#1f3b73", linewidth=.8)
g_st.plot(ax=ax, color="#0077ff", marker="^", markersize=70, edgecolor="white", label="Stations OSM existantes")
gp.plot(ax=ax, color="#00c853", marker="*", markersize=220, edgecolor="black", label="Stations proposées")
ax.legend(loc="upper left"); ax.set_xlim(-7.76, -7.44); ax.set_ylim(33.49, 33.65); ax.set_axis_off()
ax.set_title("Points chauds H3 (r9) de la demande et implantation proposée de 15 stations de petits taxis")
plt.tight_layout(); plt.savefig(f"{FIG}/03_hotspots_stations.png", dpi=160, bbox_inches="tight"); plt.show()

# %% [markdown]
# ## 6. Estimation des coûts
# ### a) Prix et durée selon l'heure (effet congestion + majoration de nuit)

# %%
ph = sedona.sql("""SELECT hour, COUNT(*) n, AVG(prix_dh) prix, AVG(prix_dh/dist_route_km) prix_km, AVG(duree_min) duree,
                          AVG(dist_route_km/(duree_min/60)) vitesse FROM trips GROUP BY hour ORDER BY hour""").toPandas()
fig, ax = plt.subplots(figsize=(10, 3.8)); ax2 = ax.twinx()
ax.bar(ph.hour, ph.prix, color=["#3d405b" if (h >= 20 or h < 6) else "#81b29a" for h in ph.hour])
ax2.plot(ph.hour, ph.vitesse, color="#e07a5f", marker="o", label="Vitesse moyenne (km/h)")
ax.set_ylabel("Prix moyen (DH)"); ax2.set_ylabel("km/h"); ax.set_xticks(range(24)); ax.set_xlabel("Heure")
ax.set_title("Prix moyen par heure (foncé = tarif de nuit +50 %) et vitesse commerciale"); ax2.legend(loc="upper center")
plt.tight_layout(); plt.savefig(f"{FIG}/03_prix_horaire.png", dpi=160); plt.show()

# %% [markdown]
# ### b) Grille de prix médian entre arrondissements (jour, DH) — `percentile_approx`

# %%
grille = sedona.sql("""SELECT arr_o, arr_d, percentile_approx(prix_dh, 0.5) AS prix_median
                       FROM od WHERE hour BETWEEN 6 AND 19 GROUP BY arr_o, arr_d""").toPandas() \
               .pivot(index="arr_o", columns="arr_d", values="prix_median").loc[ordre, ordre]
grille.round(1).to_csv(f"{TAB}/03_grille_prix_median.csv")
fig, ax = plt.subplots(figsize=(10, 8.5)); im = ax.imshow(grille, cmap="YlGnBu")
for i in range(len(ordre)):
    for j in range(len(ordre)):
        ax.text(j, i, f"{grille.iloc[i, j]:.0f}", ha="center", va="center", fontsize=6.5, color="k" if grille.iloc[i, j] < 32 else "w")
ax.set_xticks(range(len(ordre)), ordre, rotation=90, fontsize=8); ax.set_yticks(range(len(ordre)), ordre, fontsize=8)
plt.colorbar(im, label="DH"); ax.set_title("Prix médian d'une course de jour entre arrondissements (DH)")
plt.tight_layout(); plt.savefig(f"{FIG}/03_grille_prix.png", dpi=160); plt.show()

# %% [markdown]
# ### c) Estimateur de coût pour un trajet quelconque (Sedona SQL)
# Prix = max(minimum, prise en charge + prix_km × distance réseau) × (1,5 la nuit), distance réseau =
# `ST_DistanceSphere` × 1,30, durée = distance / vitesse de l'heure + 2 min.

# %%
def estimer_cout(o, d, heure):
    v = vitesse_h[heure]
    return sedona.sql(f"""
        SELECT ROUND(ST_DistanceSphere(ST_Point({o[0]},{o[1]}), ST_Point({d[0]},{d[1]}))/1000 * {DETOUR}, 2) AS dist_route_km
    """).selectExpr("dist_route_km", f"{heure} AS hour", f"ROUND(dist_route_km / {v} * 60 + 2, 1) AS duree_min") \
       .selectExpr("*", f"{fare_sql()} AS prix_dh").first().asDict()

lieux = {"Casa Voyageurs": (cv.x, cv.y), "Casa Port": (cp.x, cp.y), "Place Mohammed V": PLACE_MV}
for nom, like in [("Morocco Mall", "%morocco mall%"), ("CHU Ibn Rochd", "%ibn rochd%"), ("Twin Center", "%twin center%")]:
    r = sedona.sql(f"SELECT lon, lat FROM poi WHERE lower(name) LIKE '{like}' LIMIT 1").collect()
    if r: lieux[nom] = (r[0].lon, r[0].lat)
lieux["Sidi Moumen (centre)"] = tuple(g_arr[g_arr.arrondissement == "Sidi Moumen"].to_crs(32629).centroid.to_crs(4326).iloc[0].coords[0])
trajets = [("Casa Voyageurs", "Morocco Mall"), ("Casa Port", "Twin Center"), ("Sidi Moumen (centre)", "Place Mohammed V"),
           ("Casa Voyageurs", "CHU Ibn Rochd")]
rows = []
for o, d in trajets:
    if o in lieux and d in lieux:
        for h in (8, 14, 23):
            rows.append({"origine": o, "destination": d, **estimer_cout(lieux[o], lieux[d], h)})
est = pd.DataFrame(rows); est.to_csv(f"{TAB}/03_estimations_trajets.csv", index=False); est

# %% [markdown]
# ### d) Sensibilité au tarif kilométrique (hypothèse la plus incertaine)

# %%
sens = []
for pk in [2.0, 2.5, 3.0, 3.5, 5.0, 8.0]:
    t = dict(TARIF, prix_km=pk)
    r = sedona.sql(f"SELECT percentile_approx({fare_sql(t=t)}, 0.5) med, AVG({fare_sql(t=t)}) moy, SUM({fare_sql(t=t)}) ca FROM trips").first()
    sens.append(dict(prix_km=pk, prix_median=round(r.med, 2), prix_moyen=round(r.moy, 2), ca_hebdo_M_dh=round(r.ca / 1e6, 2)))
sens = pd.DataFrame(sens); sens.to_csv(f"{TAB}/03_sensibilite_tarif.csv", index=False); sens

# %% [markdown]
# ### e) Économie d'un chauffeur : recette par km roulé et effet du dispatch sur la marge

# %%
r = sedona.sql("SELECT SUM(prix_dh) ca, SUM(dist_route_km) km, COUNT(*) n FROM trips").first()
km_charge_course = r.km / r.n
eco = []
for strat, appr in [("A — Maraude", disp.km_A_maraude.mean()), ("B — Séquentiel", disp.km_B_sequentiel.mean()), ("C — KNN", disp.km_C_knn.mean())]:
    km_tot = km_charge_course + appr
    eco.append(dict(strategie=strat, km_en_charge=round(km_charge_course, 2), km_a_vide=round(appr, 2),
                    taux_km_vide_pct=round(100 * appr / km_tot, 1), recette_par_km_roule=round(r.ca / r.n / km_tot, 2),
                    marge_par_course_dh=round(r.ca / r.n - km_tot * COUT_KM_EXPLOITATION, 2)))
eco = pd.DataFrame(eco); eco.to_csv(f"{TAB}/03_economie_chauffeur.csv", index=False); eco

# %% [markdown]
# ## 7. Cartes interactives (SedonaKepler / SedonaPyDeck)

# %%
from sedona.spark import SedonaKepler, SedonaPyDeck
arr_stats_sdf = sedona.createDataFrame(stat[["arrondissement", "courses_jour", "courses_jour_km2", "prix_moyen", "solde_taxis_jour"]]) \
                      .join(arr.select("arrondissement", "geometry"), "arrondissement")
hot_sdf = sedona.sql("SELECT CAST(h3 AS STRING) h3, n/7 AS courses_jour, ROUND(prix,2) AS prix_moyen, geometry FROM cells")
kmap = SedonaKepler.create_map(df=arr_stats_sdf, name="Demande par arrondissement")
SedonaKepler.add_df(kmap, hot_sdf, name="Points chauds H3 r9")
SedonaKepler.add_df(kmap, stands.select("name", "geometry"), name="Stations de taxis OSM")
SedonaKepler.add_df(kmap, sedona.createDataFrame(gp[["arrondissement", "courses_jour", "lon", "lat"]]).selectExpr("*", "ST_Point(lon, lat) AS geometry"), name="Stations proposées")
kmap.save_to_html(file_name=f"{MAPS}/carte_kepler_taxis_casablanca.html")
deck = SedonaPyDeck.create_choropleth_map(df=arr_stats_sdf, plot_col="courses_jour_km2", elevation_col="courses_jour_km2")
deck.to_html(f"{MAPS}/carte_pydeck_demande_3d.html")
print("Cartes interactives écrites dans", MAPS)
