# %% [markdown]
# # Notebook 2 — Simulation de la demande de petits taxis (2 millions de courses / semaine)
#
# **Pourquoi une simulation ?** Il n'existe pas de données ouvertes de courses de taxis pour Casablanca
# (pas d'équivalent du jeu « NYC TLC »). Nous construisons donc un **jeu de courses synthétique mais
# géographiquement réaliste**, entièrement fondé sur des données réelles :
#
# | Composante | Source réelle | Rôle |
# |---|---|---|
# | Lieux de résidence | Population Kontur (H3 r8, 2026) | origines/destinations « domicile » ∝ habitants |
# | Lieux d'activité | 6 097 POI OSM pondérés | origines/destinations « activité » ∝ attractivité |
# | Choix de destination | modèle gravitaire | probabilité ∝ poids × exp(−d / d₀) |
# | Temps | profils horaires semaine / week-end | pointes du matin et du soir |
# | Distance réseau | vol d'oiseau × coefficient de détour (1,30) | distance facturée |
# | Durée | vitesse commerciale selon l'heure (congestion) | durée de course |
# | Prix | barème compteur (hypothèses `TARIF`) | coût de la course |
#
# Toutes les hypothèses sont paramétrables (module `taxi_utils`) ; la graine aléatoire est fixée (reproductibilité).
# Les résultats doivent donc être lus comme des **ordres de grandeur et des tendances spatiales**, pas comme des
# observations.

# %%
import sys, time
sys.path.append("/opt/workspace/projet_taxi/src")
from taxi_utils import *
import numpy as np, pandas as pd, geopandas as gpd
import matplotlib.pyplot as plt
import pyarrow as pa, pyarrow.parquet as pq

sedona = get_sedona("02_simulation")
rng = np.random.default_rng(2026)
N_TRIPS = 2_000_000
SEMAINE = pd.Timestamp("2026-11-02")   # lundi 2 novembre 2026 -> dimanche 8 novembre 2026

# %% [markdown]
# ## 1. Pools d'origines / destinations

# %%
pop = gpd.GeoDataFrame(sedona.read.format("geoparquet").load(f"{PROC}/population_h3").toPandas(), geometry="geometry", crs=4326)
poi = sedona.read.format("geoparquet").load(f"{PROC}/poi").select("osm_id", "name", "categorie", "poids", "lon", "lat", "arrondissement").toPandas()
pop["lon"] = pop.geometry.centroid.x; pop["lat"] = pop.geometry.centroid.y   # (écart négligeable à l'échelle d'un hexagone de 0,7 km²)
H = pop[["lon", "lat"]].to_numpy(); wH = pop.population.to_numpy(); wH = wH / wH.sum()
A = poi[["lon", "lat"]].to_numpy(); wA = poi.poids.to_numpy(float); wA = wA / wA.sum()
print(f"Pool domicile : {len(H)} hexagones ({pop.population.sum():,.0f} hab.) | Pool activité : {len(A)} POI")

# %% [markdown]
# ## 2. Profils temporels
# Volume horaire (semaine / week-end), poids des jours, répartition des motifs de déplacement
# (D→A domicile→activité, A→D, A→A, D→D) et vitesse commerciale moyenne (km/h) selon l'heure.

# %%
prof_sem = np.array([0.8,0.5,0.35,0.3,0.4,0.9,2.5,5.5,7.5,6,5,5.2,6,5.8,5.2,5.5,6.2,7.2,7.5,6.5,5,3.8,2.8,1.6])
prof_we  = np.array([1.8,1.3,0.9,0.6,0.4,0.5,0.9,1.8,3,4.2,5.2,6,6.4,6.3,6,6,6.2,6.5,6.8,6.6,6,5,4,2.8])
poids_jour = np.array([1, 1, 1, 1, 1.05, 0.9, 0.7])   # lundi..dimanche
vitesse = np.array([32,33,34,34,32,28,22,15,13,16,19,19,18,18,19,18,16,14,13,15,19,23,27,30], float)

def motifs(h):
    if 6 <= h <= 10:  return [0.65, 0.10, 0.20, 0.05]
    if 11 <= h <= 15: return [0.30, 0.25, 0.40, 0.05]
    if 16 <= h <= 20: return [0.15, 0.55, 0.25, 0.05]
    return [0.25, 0.45, 0.20, 0.10]
MOTIFS = np.array(["D->A", "A->D", "A->A", "D->D"])

# tirage jour/heure
p_jh = np.array([[poids_jour[d] * (prof_we if d >= 5 else prof_sem)[h] for h in range(24)] for d in range(7)])
p_jh = (p_jh / p_jh.sum()).ravel()
jh = rng.choice(168, size=N_TRIPS, p=p_jh)
jour, heure = jh // 24, jh % 24
minute = rng.uniform(0, 60, N_TRIPS)
mot = np.empty(N_TRIPS, dtype=np.int8)
for h in range(24):
    m = heure == h
    mot[m] = rng.choice(4, size=m.sum(), p=motifs(h))

fig, ax = plt.subplots(figsize=(9, 3.5))
ax.plot(prof_sem / prof_sem.sum() * 100, label="Jour ouvrable", marker="o"); ax.plot(prof_we / prof_we.sum() * 100, label="Week-end", marker="o")
ax.set_xlabel("Heure"); ax.set_ylabel("% des courses de la journée"); ax.set_xticks(range(24)); ax.legend(); ax.grid(alpha=.3)
ax.set_title("Profils horaires de la demande (hypothèses)"); plt.tight_layout(); plt.savefig(f"{FIG}/02_profils_horaires.png", dpi=160); plt.show()

# %% [markdown]
# ## 3. Génération des origines et choix gravitaire des destinations
# Pour chaque course : l'origine est tirée dans le pool correspondant au motif. On tire 40 destinations
# candidates (∝ poids), puis on en choisit une avec une probabilité ∝ exp(−d/d₀), d₀ = 3 km ; les trajets de
# moins de 800 m (faits à pied) sont exclus. Le calcul est vectorisé par blocs de 200 000 courses.

# %%
D0, DMIN, C = 3.0, 0.8, 40
KM_LON, KM_LAT = 111.32 * np.cos(np.radians(33.57)), 110.57   # km par degré à Casablanca

def tirer(pool, w, n, jitter_km):
    idx = rng.choice(len(pool), size=n, p=w)
    r = jitter_km * np.sqrt(rng.uniform(0, 1, n)); a = rng.uniform(0, 2 * np.pi, n)
    return pool[idx, 0] + r * np.cos(a) / KM_LON, pool[idx, 1] + r * np.sin(a) / KM_LAT

t0 = time.time()
o = np.zeros((N_TRIPS, 2)); d = np.zeros((N_TRIPS, 2))
src_home = np.isin(mot, [0, 3]); dst_home = np.isin(mot, [1, 3])
o[src_home] = np.column_stack(tirer(H, wH, src_home.sum(), 0.35))
o[~src_home] = np.column_stack(tirer(A, wA, (~src_home).sum(), 0.04))
for is_home, pool, w, jit in [(True, H, wH, 0.35), (False, A, wA, 0.04)]:
    sel = np.where(dst_home == is_home)[0]
    for s in range(0, len(sel), 200_000):
        b = sel[s:s + 200_000]; n = len(b)
        cand = rng.choice(len(pool), size=(n, C), p=w)
        cx, cy = pool[cand, 0], pool[cand, 1]
        dist = np.hypot((cx - o[b, 0:1]) * KM_LON, (cy - o[b, 1:2]) * KM_LAT)
        u = np.where(dist < DMIN, 0, np.exp(-dist / D0)) + 1e-12
        k = (u.cumsum(1) / u.sum(1, keepdims=True) > rng.uniform(0, 1, (n, 1))).argmax(1)
        r = jit * np.sqrt(rng.uniform(0, 1, n)); a = rng.uniform(0, 2 * np.pi, n)
        d[b, 0] = cx[np.arange(n), k] + r * np.cos(a) / KM_LON
        d[b, 1] = cy[np.arange(n), k] + r * np.sin(a) / KM_LAT
print(f"Origines/destinations générées en {time.time()-t0:.1f}s")

# %% [markdown]
# ## 4. Distances, durées, prix

# %%
def haversine(lon1, lat1, lon2, lat2):
    lon1, lat1, lon2, lat2 = map(np.radians, (lon1, lat1, lon2, lat2))
    h = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * np.arcsin(np.sqrt(h))

dist_vol = haversine(o[:, 0], o[:, 1], d[:, 0], d[:, 1])
dist_route = dist_vol * DETOUR * rng.lognormal(0, 0.08, N_TRIPS)
v = vitesse[heure] * np.where(jour >= 5, 1.15, 1.0) * rng.lognormal(0, 0.15, N_TRIPS)
duree = dist_route / v * 60 + rng.uniform(1, 3, N_TRIPS)       # + prise en charge / dépose
nuit = (heure >= TARIF["nuit_debut"]) | (heure < TARIF["nuit_fin"])
prix = np.maximum(TARIF["minimum"], TARIF["prise_en_charge"] + TARIF["prix_km"] * dist_route) * np.where(nuit, 1 + TARIF["majoration_nuit"], 1)
pickup = SEMAINE + pd.to_timedelta(jour, "D") + pd.to_timedelta(heure, "h") + pd.to_timedelta(minute, "m")
trips = pd.DataFrame({
    "trip_id": np.arange(N_TRIPS, dtype=np.int64),
    "pickup_datetime": pickup.astype("datetime64[us]"),
    "dropoff_datetime": (pickup + pd.to_timedelta(duree, "m")).astype("datetime64[us]"),
    "jour_semaine": jour.astype(np.int8), "hour": heure.astype(np.int8),
    "pickup_lon": o[:, 0].round(6), "pickup_lat": o[:, 1].round(6),
    "dropoff_lon": d[:, 0].round(6), "dropoff_lat": d[:, 1].round(6),
    "motif": MOTIFS[mot], "passagers": rng.choice([1, 2, 3], N_TRIPS, p=[.68, .22, .10]).astype(np.int8),
    "dist_vol_km": dist_vol.round(3), "dist_route_km": dist_route.round(3),
    "duree_min": duree.round(2), "prix_dh": prix.round(2), "tarif_nuit": nuit,
})
trips = trips.sort_values("pickup_datetime").reset_index(drop=True)
trips["trip_id"] = np.arange(N_TRIPS, dtype=np.int64)
trips.describe().T.round(2)

# %% [markdown]
# ## 5. Écriture distribuée avec Sedona : création des géométries et sauvegarde GeoParquet

# %%
pq.write_table(pa.Table.from_pandas(trips, preserve_index=False), f"{INTERIM}/trips_raw.parquet")
raw = sedona.read.parquet(f"{INTERIM}/trips_raw.parquet")
raw.createOrReplaceTempView("raw")
t0 = time.time()
trips_geo = sedona.sql("""
    SELECT *, ST_Point(pickup_lon, pickup_lat) AS pickup_geom, ST_Point(dropoff_lon, dropoff_lat) AS dropoff_geom
    FROM raw""")
trips_geo.repartition(16).write.format("geoparquet").mode("overwrite").save(f"{PROC}/trips")
t = sedona.read.format("geoparquet").load(f"{PROC}/trips")
print(f"{t.count():,} courses écrites en GeoParquet ({time.time()-t0:.1f}s)"); t.printSchema()
t.select("trip_id", "pickup_datetime", "motif", "dist_route_km", "duree_min", "prix_dh", "pickup_geom").show(5, truncate=False)

# %% [markdown]
# ## 6. Contrôles de cohérence du jeu simulé

# %%
s = trips.sample(300_000, random_state=1)
fig, axs = plt.subplots(1, 3, figsize=(15, 3.8))
axs[0].hist(s.dist_route_km, bins=60, range=(0, 25), color="#1f77b4"); axs[0].set_title("Distance facturée (km)")
axs[1].hist(s.duree_min, bins=60, range=(0, 80), color="#ff7f0e"); axs[1].set_title("Durée (min)")
axs[2].hist(s.prix_dh, bins=60, range=(0, 100), color="#2ca02c"); axs[2].set_title("Prix (DH)")
for a in axs: a.grid(alpha=.3)
plt.tight_layout(); plt.savefig(f"{FIG}/02_distributions.png", dpi=160); plt.show()
resume = pd.DataFrame({
    "indicateur": ["Courses", "Distance médiane (km)", "Durée médiane (min)", "Prix médian (DH)", "Prix moyen (DH)",
                   "Part tarif de nuit (%)", "Chiffre d'affaires simulé (M DH / semaine)"],
    "valeur": [f"{N_TRIPS:,}", round(trips.dist_route_km.median(), 2), round(trips.duree_min.median(), 1),
               round(trips.prix_dh.median(), 2), round(trips.prix_dh.mean(), 2), round(100 * trips.tarif_nuit.mean(), 1),
               round(trips.prix_dh.sum() / 1e6, 2)]})
resume.to_csv(f"{TAB}/02_resume_simulation.csv", index=False); resume

# %%
fig, ax = plt.subplots(figsize=(10, 7.5))
hb = ax.hexbin(s.pickup_lon, s.pickup_lat, gridsize=90, bins="log", cmap="inferno", mincnt=1)
arr = gpd.GeoDataFrame(sedona.read.format("geoparquet").load(f"{PROC}/arrondissements").toPandas(), geometry="geometry", crs=4326)
arr.boundary.plot(ax=ax, color="white", linewidth=0.7)
plt.colorbar(hb, ax=ax, label="Prises en charge (échelle log, échantillon 300k)")
ax.set_title("Densité des prises en charge simulées"); ax.set_xlim(-7.76, -7.44); ax.set_ylim(33.49, 33.65)
ax.set_facecolor("black"); plt.tight_layout(); plt.savefig(f"{FIG}/02_densite_prises_en_charge.png", dpi=160, bbox_inches="tight"); plt.show()
