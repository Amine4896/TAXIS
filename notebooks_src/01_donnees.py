# %% [markdown]
# # Notebook 1 — Ingestion et préparation des données géographiques
# **Projet : Optimisation des petits taxis de Casablanca et estimation des coûts de course**
# Module Spatial Big Data — Apache Spark & Apache Sedona
#
# Objectifs de ce notebook :
# 1. Charger l'extrait OpenStreetMap complet du Maroc (format PBF, ~34 millions de nœuds) avec Sedona ;
# 2. Filtrer spatialement l'emprise du Grand Casablanca (requête de zone) ;
# 3. Construire les couches métier : POI (générateurs de demande), stations de taxis, gares/tram ;
# 4. Charger les limites des 16 arrondissements et la grille de population Kontur (H3) ;
# 5. Documenter chaque jeu de données (format, attributs, géométrie, SCR, nombre d'enregistrements) ;
# 6. Sauvegarder les couches au format GeoParquet pour les notebooks suivants.

# %%
import sys, time
sys.path.append("/opt/workspace/projet_taxi/src")
from taxi_utils import *
import pandas as pd
import geopandas as gpd
import matplotlib.pyplot as plt
from pyspark.sql import functions as F

sedona = get_sedona("01_donnees")
doc = []   # documentation des jeux de données

# %% [markdown]
# ## 1. OpenStreetMap — extrait Maroc (Geofabrik, format PBF)
# Sedona dispose d'un lecteur natif `osmpbf` : chaque élément OSM (nœud, chemin, relation) devient une ligne
# avec ses `tags` (dictionnaire clé/valeur), sa position (nœuds) et ses références (chemins).

# %%
t0 = time.time()
osm = sedona.read.format("osmpbf").load(f"{RAW}/morocco-latest.osm.pbf")
osm.printSchema()
kinds = osm.groupBy("kind").count().toPandas()
print(kinds, f"\nLecture + comptage : {time.time()-t0:.1f}s")
doc.append(dict(jeu="OpenStreetMap Maroc (Geofabrik)", format="OSM PBF (protobuf)", geometrie="Nœuds (points) / chemins / relations",
                scr="EPSG:4326", enregistrements=int(kinds["count"].sum()),
                attributs="id, kind, location(lon,lat), tags{map}, refs[], timestamp, version"))

# %% [markdown]
# ### 1.1 Requête de zone : nœuds situés dans l'emprise du Grand Casablanca
# On construit la géométrie `ST_Point(lon, lat)` puis on applique le prédicat `ST_Within` avec
# l'enveloppe `ST_PolygonFromEnvelope` de l'emprise d'étude.

# %%
osm.createOrReplaceTempView("osm")
xmin, ymin, xmax, ymax = BBOX
t0 = time.time()
q_nodes = sedona.sql(f"""
    SELECT id, tags, location.longitude AS lon, location.latitude AS lat
    FROM osm
    WHERE kind = 'node'
      AND ST_Within(ST_Point(location.longitude, location.latitude),
                    ST_PolygonFromEnvelope({xmin}, {ymin}, {xmax}, {ymax}))
""")
q_nodes.explain()
# Matérialisation (Parquet) : évite de relire le PBF de 245 Mo à chaque action et coupe la lignée Spark
q_nodes.write.mode("overwrite").parquet(f"{INTERIM}/osm_nodes_casa.parquet")
nodes_casa = sedona.read.parquet(f"{INTERIM}/osm_nodes_casa.parquet")
n_nodes_casa = nodes_casa.count()
print(f"{n_nodes_casa:,} nœuds dans l'emprise (sur {int(kinds.loc[kinds.kind=='node','count'].iloc[0]):,}) — {time.time()-t0:.1f}s")
nodes_casa.createOrReplaceTempView("nodes_casa")

# %% [markdown]
# ### 1.2 Construction des POI (points d'intérêt générateurs de demande de taxis)
# Chaque POI reçoit une **catégorie** et un **poids d'attractivité** (nombre relatif de déplacements attirés).
# Les grands équipements (hôpitaux, universités, centres commerciaux, gares) sont souvent dessinés en
# polygones (chemins OSM) : leur centroïde est reconstruit par une jointure Spark chemins → nœuds.

# %%
CATEGORIE_SQL = """
CASE
  WHEN tags['railway'] IN ('station','halt') OR tags['public_transport']='station' AND tags['train']='yes' THEN 'gare_train'
  WHEN tags['railway'] = 'tram_stop' THEN 'station_tram'
  WHEN tags['amenity'] IN ('hospital') OR tags['healthcare']='hospital' THEN 'hopital'
  WHEN tags['amenity'] IN ('clinic','doctors','dentist','pharmacy') OR tags['healthcare'] IS NOT NULL THEN 'sante'
  WHEN tags['amenity'] IN ('university','college') THEN 'universite'
  WHEN tags['amenity'] IN ('school','kindergarten') THEN 'ecole'
  WHEN tags['shop'] = 'mall' THEN 'centre_commercial'
  WHEN tags['shop'] IS NOT NULL OR tags['amenity']='marketplace' THEN 'commerce'
  WHEN tags['amenity'] IN ('cafe','restaurant','fast_food','bar') THEN 'restauration'
  WHEN tags['tourism'] IN ('hotel','guest_house','hostel','apartment','motel') THEN 'hotel'
  WHEN tags['tourism'] IN ('attraction','museum','gallery','zoo','theme_park') THEN 'tourisme'
  WHEN tags['office'] IS NOT NULL OR tags['amenity'] IN ('bank','post_office','townhall','courthouse','police','bureau_de_change','money_transfer') THEN 'services_bureaux'
  WHEN tags['leisure'] IN ('stadium','sports_centre','fitness_centre','park','marina','golf_course') OR tags['amenity'] IN ('cinema','theatre') THEN 'loisirs'
  ELSE NULL
END"""
POIDS = {"gare_train": 60, "centre_commercial": 40, "hopital": 25, "universite": 20, "tourisme": 6,
         "hotel": 8, "station_tram": 4, "ecole": 4, "sante": 1.5, "commerce": 1.5, "restauration": 2,
         "services_bureaux": 2.5, "loisirs": 3}
poids_sql = "CASE categorie " + " ".join(f"WHEN '{k}' THEN {v}" for k, v in POIDS.items()) + " END"

poi_nodes = sedona.sql(f"""
    SELECT id AS osm_id, 'node' AS osm_type, tags['name'] AS name, {CATEGORIE_SQL} AS categorie,
           COALESCE(tags['amenity'], tags['shop'], tags['tourism'], tags['railway'], tags['office'], tags['leisure'], tags['healthcare']) AS sous_type,
           lon, lat
    FROM nodes_casa
""").where("categorie IS NOT NULL")

# Chemins (polygones) : centroïde approché = moyenne des coordonnées des nœuds qui les composent
sedona.sql(f"""
    SELECT id AS osm_id, tags, refs FROM osm
    WHERE kind = 'way' AND (
      tags['amenity'] IN ('hospital','university','college','school','marketplace','taxi','cinema','theatre','clinic')
      OR tags['shop'] IN ('mall','supermarket','department_store') OR tags['tourism'] IN ('hotel','attraction','museum')
      OR tags['railway'] = 'station' OR tags['leisure'] IN ('stadium','sports_centre','park','marina'))
""").write.mode("overwrite").parquet(f"{INTERIM}/osm_ways_poi.parquet")
ways = sedona.read.parquet(f"{INTERIM}/osm_ways_poi.parquet")
way_xy = (ways.select("osm_id", F.explode("refs").alias("ref"))
              .join(nodes_casa.select(F.col("id").alias("ref"), "lon", "lat"), "ref")
              .groupBy("osm_id").agg(F.avg("lon").alias("lon"), F.avg("lat").alias("lat")))
ways.join(way_xy, "osm_id").cache().createOrReplaceTempView("ways_xy")
poi_ways = sedona.sql(f"""
    SELECT osm_id, 'way' AS osm_type, tags['name'] AS name, {CATEGORIE_SQL} AS categorie,
           COALESCE(tags['amenity'], tags['shop'], tags['tourism'], tags['railway'], tags['leisure']) AS sous_type, lon, lat
    FROM ways_xy""").where("categorie IS NOT NULL")
taxi_ways = sedona.sql("SELECT osm_id, 'way' AS osm_type, tags['name'] AS name, lon, lat FROM ways_xy WHERE tags['amenity']='taxi'")

poi = (poi_nodes.unionByName(poi_ways)
       .withColumn("poids", F.expr(poids_sql))
       .withColumn("geometry", F.expr("ST_Point(lon, lat)")))
poi.cache()
print("POI :", poi.count())
poi.groupBy("categorie").agg(F.count("*").alias("n"), F.first("poids").alias("poids")).orderBy(F.desc("n")).show(20)

# %% [markdown]
# ### 1.3 Stations de taxis (amenity = taxi) et gares / stations de tramway

# %%
stands = (sedona.sql("SELECT id AS osm_id, 'node' AS osm_type, tags['name'] AS name, lon, lat FROM nodes_casa WHERE tags['amenity']='taxi'")
          .unionByName(taxi_ways)
          .withColumn("geometry", F.expr("ST_Point(lon, lat)")))
stands.cache(); print("Stations de taxis OSM :", stands.count())
stands.show(30, truncate=60)

# Gares : dédoublonnage par nom (plusieurs nœuds par gare dans OSM)
gares = (poi.where("categorie = 'gare_train'")
         .withColumn("name", F.regexp_extract("name", r"^([^\u0600-\u06FF]+)", 1))
         .groupBy(F.trim("name").alias("name")).agg(F.avg("lon").alias("lon"), F.avg("lat").alias("lat"))
         .where("name <> ''")
         .withColumn("geometry", F.expr("ST_Point(lon, lat)")))
gares.show(30, truncate=False)

# %% [markdown]
# ## 2. Limites administratives — 16 arrondissements de Casablanca (OSM, relations admin_level = 10)
# Les relations OSM ont été assemblées en polygones par GDAL (`scripts/00_extract_osm.sh`), puis lues avec le
# lecteur GeoPackage de Sedona.

# %%
admin = sedona.read.format("geopackage").option("tableName", "admin").load(f"{INTERIM}/admin_casa.gpkg")
admin.printSchema()
sedona.udf.register("clean_name", clean_name)
admin.createOrReplaceTempView("admin")
arr = sedona.sql(f"""
    SELECT CAST(osm_id AS BIGINT) AS osm_id, clean_name(name) AS arrondissement,
           ST_MakeValid(geom) AS geometry,
           ST_Area(ST_Transform(geom, '{CRS_GEO}', '{CRS_METRIC}')) / 1e6 AS surface_km2
    FROM admin WHERE admin_level = '10'
""").cache()
arr.select("osm_id", "arrondissement", "surface_km2").orderBy("arrondissement").show(20, truncate=False)
arr.createOrReplaceTempView("arr")

# Zone de service des petits taxis = union des 16 arrondissements (agrégation spatiale ST_Union_Aggr)
zone = sedona.sql(f"""SELECT 'Casablanca (16 arrondissements)' AS nom, ST_Union_Aggr(geometry) AS geometry FROM arr""")
zone = zone.withColumn("surface_km2", F.expr(f"ST_Area(ST_Transform(geometry, '{CRS_GEO}', '{CRS_METRIC}'))/1e6")).cache()
zone.select("nom", "surface_km2").show(truncate=False)
doc.append(dict(jeu="Arrondissements de Casablanca (OSM)", format="GeoPackage (GDAL depuis PBF)", geometrie="MultiPolygon",
                scr="EPSG:4326", enregistrements=arr.count(), attributs="osm_id, name, admin_level, geom"))

# %% [markdown]
# ## 3. Population — grille hexagonale H3 (résolution 8, ~0,74 km²) Kontur Population 2026
# Les hexagones sont fournis en Web Mercator (EPSG:3857) : reprojection vers EPSG:4326 avec `ST_Transform`.

# %%
kontur = sedona.read.format("geopackage").option("tableName", "population").load(f"{RAW}/kontur_population_MA_20261201.gpkg")
n_kontur = kontur.count()
kontur.createOrReplaceTempView("kontur")
doc.append(dict(jeu="Kontur Population Maroc (H3 r8)", format="GeoPackage", geometrie="Polygon (hexagones H3)",
                scr="EPSG:3857", enregistrements=n_kontur, attributs="fid, h3, population, geom"))
pop = sedona.sql(f"""
    SELECT h3, population, ST_Transform(geom, '{CRS_KONTUR}', '{CRS_GEO}') AS geometry FROM kontur
""").where(f"ST_Intersects(geometry, ST_PolygonFromEnvelope({xmin},{ymin},{xmax},{ymax}))")
pop.createOrReplaceTempView("pop_bbox")
# Jointure spatiale centroïde d'hexagone -> arrondissement
pop_arr = sedona.sql("""
    SELECT p.h3, p.population, p.geometry, ST_Centroid(p.geometry) AS centroid, a.arrondissement
    FROM pop_bbox p JOIN arr a ON ST_Contains(a.geometry, ST_Centroid(p.geometry))
""").cache()
print("Hexagones habités dans les 16 arrondissements :", pop_arr.count())
pop_par_arr = pop_arr.groupBy("arrondissement").agg(F.sum("population").alias("population"), F.count("*").alias("hexagones"))
pop_par_arr = pop_par_arr.join(arr.select("arrondissement", "surface_km2"), "arrondissement") \
                         .withColumn("densite_hab_km2", F.round(F.col("population") / F.col("surface_km2")))
pp = pop_par_arr.orderBy(F.desc("population")).toPandas()
print(pp.to_string(index=False)); print("Population totale estimée :", int(pp.population.sum()))
pp.to_csv(f"{TAB}/population_par_arrondissement.csv", index=False)

# %% [markdown]
# **Validation** : le Recensement général de la population (RGPH) donne environ 3,2–3,4 millions d'habitants pour
# la préfecture de Casablanca : la grille Kontur est cohérente avec cet ordre de grandeur.

# %% [markdown]
# ## 4. Rattachement des POI et des stations à la zone de service, sauvegarde GeoParquet

# %%
poi.createOrReplaceTempView("poi"); stands.createOrReplaceTempView("stands"); gares.createOrReplaceTempView("gares")
poi_in = sedona.sql("SELECT p.*, a.arrondissement FROM poi p JOIN arr a ON ST_Contains(a.geometry, p.geometry)")
stands_in = sedona.sql("SELECT s.*, a.arrondissement FROM stands s LEFT JOIN arr a ON ST_Contains(a.geometry, s.geometry)")
gares_all = sedona.sql("SELECT g.*, a.arrondissement FROM gares g LEFT JOIN arr a ON ST_Contains(a.geometry, g.geometry)")
tram = poi.where("categorie='station_tram'")

def save(df, name):
    df.write.format("geoparquet").mode("overwrite").save(f"{PROC}/{name}")
    n = sedona.read.format("geoparquet").load(f"{PROC}/{name}").count()
    print(f"{name:<22} {n:>8,} lignes")
    return n

n_poi = save(poi_in, "poi")
save(stands_in, "taxi_stands")
save(gares_all, "gares")
save(arr, "arrondissements")
save(zone, "zone_service")
save(pop_arr.drop("centroid"), "population_h3")
doc.append(dict(jeu="POI Casablanca (dérivé OSM)", format="GeoParquet", geometrie="Point", scr="EPSG:4326",
                enregistrements=n_poi, attributs="osm_id, osm_type, name, categorie, sous_type, poids, arrondissement, geometry"))

# %% [markdown]
# ## 5. Réseau routier principal (contexte cartographique)

# %%
roads = gpd.read_file(f"{INTERIM}/roads_casa.gpkg")
doc.append(dict(jeu="Routes principales (OSM)", format="GeoPackage", geometrie="LineString", scr="EPSG:4326",
                enregistrements=len(roads), attributs="osm_id, name, highway, other_tags, geometry"))
roads.to_file(f"{PROC}/roads.gpkg", driver="GPKG")

# %% [markdown]
# ## 6. Documentation des jeux de données

# %%
docdf = pd.DataFrame(doc)
docdf.to_csv(f"{TAB}/jeux_de_donnees.csv", index=False)
docdf

# %% [markdown]
# ## 7. Carte de contexte

# %%
g_arr = gpd.GeoDataFrame(arr.select("arrondissement", "geometry").toPandas(), geometry="geometry", crs=4326)
g_pop = gpd.GeoDataFrame(pop_arr.select("population", "geometry").toPandas(), geometry="geometry", crs=4326)
g_st = gpd.GeoDataFrame(stands_in.select("name", "geometry").toPandas(), geometry="geometry", crs=4326)
g_ga = gpd.GeoDataFrame(gares_all.select("name", "geometry").toPandas(), geometry="geometry", crs=4326)
g_tram = gpd.GeoDataFrame(tram.select("geometry").toPandas(), geometry="geometry", crs=4326)
xb = g_arr.total_bounds

fig, ax = plt.subplots(figsize=(11, 9))
g_pop.plot(ax=ax, column="population", cmap="YlOrRd", legend=True, alpha=0.85,
           legend_kwds={"label": "Habitants par hexagone H3 (r8)", "shrink": 0.6})
roads.cx[xb[0]-0.01:xb[2]+0.01, xb[1]-0.01:xb[3]+0.01].plot(ax=ax, color="#555", linewidth=0.4, alpha=0.6)
g_arr.boundary.plot(ax=ax, color="#1f3b73", linewidth=1.2)
for _, r in g_arr.iterrows():
    c = r.geometry.representative_point(); ax.annotate(r.arrondissement, (c.x, c.y), fontsize=7, ha="center", color="#1f3b73")
g_tram.plot(ax=ax, color="#2a9d8f", markersize=4, label="Stations de tramway")
g_ga.plot(ax=ax, color="black", marker="s", markersize=40, label="Gares ONCF")
g_st.plot(ax=ax, color="#0077ff", marker="^", markersize=60, edgecolor="white", label="Stations de taxis (OSM)")
ax.set_xlim(xb[0]-0.01, xb[2]+0.01); ax.set_ylim(xb[1]-0.01, xb[3]+0.01)
ax.set_title("Casablanca — population (Kontur H3), arrondissements, gares, tram et stations de taxis")
ax.legend(loc="lower left"); ax.set_xlabel("Longitude"); ax.set_ylabel("Latitude")
plt.tight_layout(); plt.savefig(f"{FIG}/01_carte_contexte.png", dpi=170, bbox_inches="tight"); plt.show()

# %%
print("Notebook 1 terminé.")
