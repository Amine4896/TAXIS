# Optimisation des petits taxis de Casablanca et estimation des coûts de course
Mini-projet Spatial Big Data — Apache Spark 4.0.1 & Apache Sedona (Docker `apache/sedona:latest`)

## Arborescence
```
projet_taxi/
├── data/
│   ├── raw/          morocco-latest.osm.pbf (Geofabrik), kontur_population_MA_20261201.gpkg, geoBoundaries-MAR-ADM2.geojson
│   ├── interim/      admin_casa.gpkg, roads_casa.gpkg (GDAL), extraits Parquet OSM, trips_raw.parquet
│   └── processed/    couches GeoParquet : poi, taxi_stands, gares, arrondissements, zone_service, population_h3, trips, roads.gpkg
├── src/taxi_utils.py            paramètres (chemins, SCR, tarif, hypothèses) + session Sedona + chronométrage
├── notebooks_src/*.py           sources des notebooks (format « percent »)
├── notebooks/*.ipynb            notebooks EXÉCUTÉS (avec sorties)
│   ├── 01_donnees.ipynb              ingestion OSM (34 M nœuds), arrondissements, population H3, documentation
│   ├── 02_simulation_demande.ipynb   2 M de courses simulées (modèle gravitaire population × POI)
│   ├── 03_analyses_spatiales.ipynb   requêtes de zone, distance, KNN (dispatch), jointures, coûts, cartes
│   ├── 04_performance.ipynb          expériences de performance (cache, index, partitionnement, KNN)
│   └── 05_optimisation_requete_zone.ipynb  requête de zone : littéral vs jointure broadcast (×13)
├── outputs/figures | tables | maps   figures PNG, tableaux CSV, cartes interactives Kepler / PyDeck (HTML)
├── scripts/                          00_extract_osm.sh (GDAL), build_nb.py, run_nb.sh, nb_outputs.py
└── livrables/                        rapport technique (.docx) et présentation de soutenance (.pptx)
```

## Reproduire
1. `docker start sedona-tp1` (le dossier `C:\SpatialBigData\TP1\workspace` est monté sur `/opt/workspace`).
2. Données brutes dans `data/raw` (liens dans le rapport, section Données).
3. `docker exec sedona-tp1 bash /opt/workspace/projet_taxi/scripts/00_extract_osm.sh`
4. Pour chaque notebook N : `docker exec sedona-tp1 bash /opt/workspace/projet_taxi/scripts/run_nb.sh <nom>`
   (ou ouvrir les notebooks dans JupyterLab : http://localhost:8888/lab).

## Avertissement
Les courses de taxis sont **simulées** (aucune donnée ouverte de courses n'existe pour Casablanca) à partir de données
réelles (OSM, population Kontur). Le barème tarifaire est une hypothèse paramétrable (`TARIF` dans `src/taxi_utils.py`).
