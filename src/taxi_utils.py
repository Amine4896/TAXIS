"""
Module commun du projet « Optimisation des petits taxis de Casablanca et estimation des coûts ».
Chemins, paramètres tarifaires (hypothèses documentées), session Sedona, outils de mesure.
"""
import os
import time
import statistics

ROOT = "/opt/workspace/projet_taxi"
RAW = f"{ROOT}/data/raw"
INTERIM = f"{ROOT}/data/interim"
PROC = f"{ROOT}/data/processed"
FIG = f"{ROOT}/outputs/figures"
MAPS = f"{ROOT}/outputs/maps"
TAB = f"{ROOT}/outputs/tables"
for _d in (PROC, FIG, MAPS, TAB):
    os.makedirs(_d, exist_ok=True)

# Emprise d'étude : Grand Casablanca (lon_min, lat_min, lon_max, lat_max), EPSG:4326
BBOX = (-7.82, 33.33, -7.38, 33.68)

# Systèmes de coordonnées
CRS_GEO = "EPSG:4326"      # WGS84 géographique (données OSM, stockage)
CRS_METRIC = "EPSG:32629"  # WGS84 / UTM zone 29N : calculs en mètres (Casablanca ~ -7.6° E)
CRS_KONTUR = "EPSG:3857"   # Web Mercator (grille de population Kontur)

# ---------------------------------------------------------------------------
# Tarification « petit taxi » (compteur). HYPOTHÈSES paramétrables :
#  - prise en charge / minimum de 7,50 DH (valeur citée par la presse et les guides) ;
#  - tarif kilométrique : hypothèse de travail 2,50 DH/km (analyse de sensibilité 2 -> 8 DH/km) ;
#  - majoration de nuit de 50 % (20h -> 6h).
# À confirmer auprès de la Wilaya / du barème officiel des compteurs.
# ---------------------------------------------------------------------------
TARIF = {
    "prise_en_charge": 7.50,
    "prix_km": 2.50,
    "minimum": 7.50,
    "majoration_nuit": 0.50,
    "nuit_debut": 20,
    "nuit_fin": 6,
}
# Coût d'exploitation d'un kilomètre roulé (carburant ~0,80 + entretien/usure ~0,30 DH/km) : hypothèse
COUT_KM_EXPLOITATION = 1.10
# Coefficient de détour réseau / vol d'oiseau (valeurs usuelles en milieu urbain : 1,2 - 1,4)
DETOUR = 1.30


def fare_sql(dist_col="dist_route_km", hour_col="hour", t=TARIF):
    """Expression Spark SQL du prix d'une course (DH) selon le barème TARIF."""
    nuit = f"({hour_col} >= {t['nuit_debut']} OR {hour_col} < {t['nuit_fin']})"
    return (f"ROUND(GREATEST({t['minimum']}, {t['prise_en_charge']} + {t['prix_km']} * {dist_col})"
            f" * CASE WHEN {nuit} THEN {1 + t['majoration_nuit']} ELSE 1.0 END, 2)")


def fare_py(dist_km, hour, t=TARIF):
    nuit = hour >= t["nuit_debut"] or hour < t["nuit_fin"]
    f = max(t["minimum"], t["prise_en_charge"] + t["prix_km"] * dist_km)
    return round(f * (1 + t["majoration_nuit"]) if nuit else f, 2)


def get_sedona(app="projet_taxi_casa", shuffle_partitions=16):
    from sedona.spark import SedonaContext
    t0 = time.time()
    config = (SedonaContext.builder()
              .appName(app)
              .config("spark.sql.shuffle.partitions", str(shuffle_partitions))
              .config("spark.sql.adaptive.enabled", "true")
              .getOrCreate())
    sedona = SedonaContext.create(config)
    sedona.sparkContext.setLogLevel("ERROR")
    sedona.sparkContext.addPyFile(f"{ROOT}/src/taxi_utils.py")  # module disponible pour les UDF Python
    print(f"Spark {sedona.version} | master={sedona.sparkContext.master} | "
          f"parallélisme={sedona.sparkContext.defaultParallelism} | init={time.time() - t0:.1f}s")
    return sedona


def timeit(fn, repeat=3, warmup=False):
    """Exécute fn() `repeat` fois ; renvoie (médiane, liste des temps, dernier résultat)."""
    if warmup:
        fn()
    times, res = [], None
    for _ in range(repeat):
        t0 = time.perf_counter()
        res = fn()
        times.append(time.perf_counter() - t0)
    return statistics.median(times), times, res


def clean_name(n):
    """'Arrondissement d'Anfa ⴰⴱⵏⵏⵣ ⴰⵏⴼⴰ مقاطعة أنفا' -> 'Anfa'."""
    import re
    if n is None:
        return None
    n = re.split(r"[\u0600-\u06FF\u2D30-\u2D7F]", n)[0].strip()
    for p in ("Arrondissement d'", "Arrondissement de ", "Arrondissement des ", "Arrondissement du ",
              "Arrondissement d’"):
        if n.startswith(p):
            n = n[len(p):]
    return n.strip()
