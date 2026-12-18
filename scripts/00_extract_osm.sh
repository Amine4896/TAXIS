#!/usr/bin/env bash
# Étape 0 - Pré-extraction OSM (GDAL) : assemblage des polygones (relations OSM)
# Les relations multipolygones OSM doivent être reconstruites (ways + nodes) :
# c'est le rôle du driver OSM de GDAL. Le reste du projet (filtrage massif des
# points, jointures, KNN...) est fait avec Apache Sedona.
set -e
PBF=/tmp/morocco-latest.osm.pbf
[ -f "$PBF" ] || cp /opt/workspace/projet_taxi/data/raw/morocco-latest.osm.pbf "$PBF"
OUT=/opt/workspace/projet_taxi/data/interim
BBOX="-7.82 33.33 -7.38 33.68"   # Grand Casablanca + aéroport Mohammed V
cd /tmp

# 1) Limites administratives (préfectures / arrondissements / communes)
ogr2ogr -overwrite -f GPKG /tmp/admin_casa.gpkg "$PBF" multipolygons \
  -spat $BBOX -where "boundary='administrative'" -nln admin \
  --config OSM_MAX_TMPFILE_SIZE 1000
cp /tmp/admin_casa.gpkg $OUT/

# 2) Bâtiments -> centroïdes (proxy de la population / génération de demande)
ogr2ogr -overwrite -f GPKG /tmp/buildings_casa.gpkg "$PBF" \
  -sql "SELECT osm_id, osm_way_id, building, ST_Centroid(geometry) AS geometry, ST_Area(geometry) AS area_deg2 FROM multipolygons WHERE building IS NOT NULL" \
  -dialect SQLITE -spat $BBOX -nln buildings --config OSM_MAX_TMPFILE_SIZE 1000
cp /tmp/buildings_casa.gpkg $OUT/

# 3) Réseau routier principal (pour cartes et contexte)
ogr2ogr -overwrite -f GPKG /tmp/roads_casa.gpkg "$PBF" lines \
  -spat $BBOX -where "highway IN ('motorway','trunk','primary','secondary','tertiary','motorway_link','trunk_link','primary_link')" \
  -nln roads --config OSM_MAX_TMPFILE_SIZE 1000
cp /tmp/roads_casa.gpkg $OUT/
ls -la $OUT
