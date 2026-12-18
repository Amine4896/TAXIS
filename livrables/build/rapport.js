// Génération du rapport technique (docx) — Projet Spatial Big Data : petits taxis de Casablanca
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, ImageRun, PageBreak, TableOfContents, Footer, Header, PageNumber,
  LevelFormat, TabStopType,
} = require("docx");

const ROOT = path.resolve(__dirname, "..", "..");
const FIG = path.join(ROOT, "outputs", "figures");
const TAB = path.join(ROOT, "outputs", "tables");
const SRC = path.join(ROOT, "notebooks_src");
const OUT = path.join(ROOT, "livrables", "Rapport_Technique_Taxis_Casablanca.docx");

const NAVY = "1F3B73", ACCENT = "E76F51", GREY = "F2F4F7", CODEBG = "F5F6F8";
const W = 9026; // largeur utile A4 (DXA) avec marges 1"

// ---------------------------------------------------------------- utilitaires
function runs(text, base = {}) {
  // **gras**, *italique*, `code`
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const t = m[0];
    if (t.startsWith("**")) out.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }));
    else if (t.startsWith("`")) out.push(new TextRun({ text: t.slice(1, -1), font: "Consolas", size: 19, color: "7A2E1D", ...base }));
    else out.push(new TextRun({ text: t.slice(1, -1), italics: true, ...base }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), ...base }));
  return out;
}
const P = (t, o = {}) => new Paragraph({ children: runs(t), spacing: { after: 120, line: 276 }, alignment: AlignmentType.JUSTIFIED, ...o });
const H1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)], pageBreakBefore: true });
const H2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(t)] });
const H3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(t)] });
const B = (t, lvl = 0) => new Paragraph({ numbering: { reference: "puces", level: lvl }, children: runs(t), spacing: { after: 60, line: 264 } });
let NI = 1;
const N = (t) => new Paragraph({ numbering: { reference: "numeros", level: 0, instance: NI }, children: runs(t), spacing: { after: 60, line: 264 } });

let figNo = 0, tabNo = 0;
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
function FIGURE(name, caption, widthIn = 6.2) {
  const file = path.join(FIG, name);
  const { w, h } = pngSize(file);
  const wp = Math.round(widthIn * 96), hp = Math.round(wp * h / w);
  figNo++;
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 60 }, keepNext: true,
      children: [new ImageRun({ type: "png", data: fs.readFileSync(file), transformation: { width: wp, height: hp },
        altText: { title: caption, description: caption, name: name } })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 },
      children: [new TextRun({ text: `Figure ${figNo} — `, bold: true, size: 19, color: NAVY }), new TextRun({ text: caption, italics: true, size: 19 })] }),
  ];
}
const border = { style: BorderStyle.SINGLE, size: 4, color: "C9CED6" };
const borders = { top: border, bottom: border, left: border, right: border };
function TABLE(header, rows, widths, caption, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const fs_ = opts.size || 18;
  const mk = (cells, isHead) => new TableRow({ tableHeader: isHead, children: cells.map((c, i) => new TableCell({
    borders, width: { size: widths[i], type: WidthType.DXA },
    shading: { fill: isHead ? NAVY : (opts.zebra === false ? "FFFFFF" : "FFFFFF"), type: ShadingType.CLEAR, color: "auto" },
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    children: [new Paragraph({ alignment: (i > 0 && !isHead && /^[-+−]?[\d\s.,%]+$/.test(String(c))) ? AlignmentType.RIGHT : AlignmentType.LEFT,
      children: [new TextRun({ text: String(c), bold: isHead, color: isHead ? "FFFFFF" : "1A1A1A", size: fs_ })] })],
  })) });
  tabNo++;
  return [
    new Paragraph({ keepNext: true, spacing: { before: 120, after: 60 },
      children: [new TextRun({ text: `Tableau ${tabNo} — `, bold: true, size: 19, color: NAVY }), new TextRun({ text: caption, italics: true, size: 19 })] }),
    new Table({ width: { size: total, type: WidthType.DXA }, columnWidths: widths, rows: [mk(header, true), ...rows.map(r => mk(r, false))] }),
    new Paragraph({ spacing: { after: 120 }, children: [] }),
  ];
}
function CODE(code, title) {
  const lines = code.replace(/\r/g, "").replace(/\s+$/, "").split("\n");
  const out = [];
  if (title) out.push(new Paragraph({ keepNext: true, spacing: { before: 120, after: 40 }, children: [new TextRun({ text: title, bold: true, size: 18, color: ACCENT })] }));
  lines.forEach((l, i) => out.push(new Paragraph({
    shading: { fill: CODEBG, type: ShadingType.CLEAR, color: "auto" },
    spacing: { after: 0, line: 240 }, keepLines: true, keepNext: i < lines.length - 1 && lines.length < 25,
    indent: { left: 120, right: 120 },
    children: [new TextRun({ text: l.length ? l : " ", font: "Consolas", size: 16, color: l.trim().startsWith("#") ? "2E7D32" : "1A1A1A" })],
  })));
  out.push(new Paragraph({ spacing: { after: 140 }, children: [] }));
  return out;
}
function csv(name) {
  const txt = fs.readFileSync(path.join(TAB, name), "utf8").trim().split(/\r?\n/);
  const parse = (line) => { const r = []; let cur = "", q = false;
    for (const ch of line) { if (ch === '"') q = !q; else if (ch === "," && !q) { r.push(cur); cur = ""; } else cur += ch; }
    r.push(cur); return r; };
  return { head: parse(txt[0]), rows: txt.slice(1).map(parse) };
}
const fmt = (x, d = 0) => { const n = Number(x); if (!isFinite(n)) return x;
  return n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/\u202f/g, " "); };
const cell = (txt) => txt;
function srcBlock(file) { return fs.readFileSync(path.join(SRC, file), "utf8"); }

// ---------------------------------------------------------------- données
const TXT = fs.existsSync(path.join(__dirname, "perf_texts.json")) ? JSON.parse(fs.readFileSync(path.join(__dirname, "perf_texts.json"), "utf8")) : {};
const PT = (k) => P(TXT[k] || "(analyse à compléter)");
const disp = csv("03_dispatch.csv");
const D = disp.rows.map(r => Object.fromEntries(disp.head.map((h, i) => [h, r[i]])));
const stat = csv("03_stats_arrondissements.csv");
const S = stat.rows.map(r => Object.fromEntries(stat.head.map((h, i) => [h, r[i]])));
const PERF = fs.existsSync(path.join(TAB, "04_e3_join.csv"));

// ---------------------------------------------------------------- contenu
const C = [];

// ---- Page de titre
C.push(new Paragraph({ spacing: { before: 1400 }, alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: "SPATIAL BIG DATA — MINI-PROJET", size: 24, color: ACCENT, bold: true })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 300, after: 200 },
  children: [new TextRun({ text: "Optimisation des petits taxis de Casablanca et estimation des coûts de course", size: 48, bold: true, color: NAVY })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 },
  children: [new TextRun({ text: "Traitement géospatial distribué et analyse de performance avec Apache Sedona et Apache Spark", size: 26, italics: true, color: "444444" })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Rapport technique — Livrable 1", size: 24, bold: true })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 600 }, children: [new TextRun({ text: "Réalisé par :", size: 22, color: "555555" })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Imane JARDINI", size: 26, bold: true })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Mohammed Amine HAFID", size: 26, bold: true })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 400 }, children: [new TextRun({ text: "Encadrant : Pr SASSITE", size: 22 })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200 }, children: [new TextRun({ text: "Technologies : Apache Spark 4.0.1 · Apache Sedona 1.9 · Python / PySpark · Docker", size: 20, color: "555555" })] }));
C.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200 }, children: [new TextRun({ text: "Décembre 2026", size: 22 })] }));

// ---- Sommaire
C.push(new Paragraph({ pageBreakBefore: true, children: [new TextRun({ text: "Sommaire", bold: true, size: 32, color: NAVY })], spacing: { after: 200 } }));
C.push(new TableOfContents("Sommaire", { hyperlink: true, headingStyleRange: "1-2" }));
C.push(P("*Clic droit sur le sommaire puis « Mettre à jour les champs » si les numéros de page n'apparaissent pas.*"));

// ---- Résumé
C.push(H1("Résumé"));
C.push(P("Casablanca compte environ 3 millions d'habitants répartis sur 16 arrondissements ; les petits taxis y assurent une part essentielle des déplacements, mais la ville ne dispose d'aucun outil public pour objectiver **où** et **quand** se concentre la demande, ni pour mesurer les **kilomètres parcourus à vide** par les taxis en maraude. Ce projet construit, avec Apache Sedona et Apache Spark, une chaîne complète de traitement géospatial distribué qui répond à quatre questions opérationnelles : (1) où se situe la demande et comment se déséquilibre l'offre au cours de la journée ; (2) une affectation spatiale des courses (taxi libre le plus proche, jointure KNN) réduit-elle les kilomètres à vide ; (3) où implanter de nouvelles stations de taxis ; (4) combien coûte une course selon l'origine, la destination et l'heure."));
C.push(P("Les données sont réelles pour la géographie — extrait OpenStreetMap du Maroc (**37 millions d'objets**, dont 34,3 millions de nœuds), limites des 16 arrondissements, grille de population Kontur H3 (2,9 millions d'habitants localisés) — et **simulées** pour les courses : en l'absence de données ouvertes de taxis à Casablanca, 2 millions de courses sur une semaine ont été générées par un modèle gravitaire population × points d'intérêt, documenté et reproductible."));
C.push(P(`Principaux résultats : Sidi Belyout et Maârif concentrent 31 % des prises en charge ; le centre reçoit un excédent de taxis le matin et devient déficitaire le soir, alors que Sidi Moumen est très déficitaire le matin. Les 12 stations de taxis recensées dans OSM ne couvrent que **4,3 %** de la demande à 300 m ; 15 stations proposées portent ce taux à **14,5 %**. Un dispatch « taxi libre le plus proche » par lot (jointure \`ST_KNN\` + affectation gloutonne) réduit les kilomètres d'approche de **55 à 83 %** par rapport à la maraude, soit environ 1,3 km à vide évité par course. Le prix médian simulé d'une course est de 20,8 DH. Côté performance, les mesures (médianes, nouveau plan à chaque exécution) montrent que la stratégie choisie par l'optimiseur prime : le *broadcast index join* joint 2 millions de points aux 16 arrondissements en 1,7 s contre 33 à 55 s en partitionnement spatial, \`ST_KNN\` est 27 à 348 fois plus rapide qu'un produit cartésien, et réécrire une requête de zone en jointure la rend 13 fois plus rapide.`));

// ---- 1. Introduction
C.push(H1("1. Introduction"));
C.push(H2("1.1 Contexte"));
C.push(P("Les petits taxis (rouges à Casablanca) sont le mode de transport à la demande dominant de la métropole. Leur exploitation repose sur la **maraude** : le chauffeur circule à vide jusqu'à être hélé. Ce fonctionnement, sans coordination spatiale, entraîne des kilomètres à vide, des temps d'attente élevés aux heures de pointe dans certains quartiers et une offre excédentaire dans d'autres. Parallèlement, l'usager ne dispose d'aucune estimation fiable du prix d'un trajet avant de monter dans le véhicule."));
C.push(P("Ces questions sont intrinsèquement **géographiques** (proximité client–taxi, couverture des stations, flux entre quartiers) et **massives** (des centaines de milliers de courses par jour, des millions d'objets cartographiques). Elles relèvent donc précisément du traitement de données spatiales distribuées enseigné dans le module, et de l'outillage Apache Sedona, qui étend Spark avec des types géométriques, des prédicats spatiaux, des index et des jointures spatiales optimisées."));
C.push(H2("1.2 Motivation et apport"));
C.push(B("Transformer des données ouvertes hétérogènes (OSM, population H3) en indicateurs utiles à une autorité de régulation ou à un opérateur de dispatch ;"));
C.push(B("Quantifier le gain d'une affectation spatiale par rapport à la maraude, avec un protocole comparatif explicite ;"));
C.push(B("Fournir un estimateur de coût de course et une grille tarifaire indicative entre arrondissements ;"));
C.push(B("Évaluer expérimentalement les choix d'implémentation (index, partitionnement, broadcast, cache) sur des volumes de 100 000 à 2 millions de points."));

// ---- 2. Problem definition
C.push(H1("2. Définition du problème"));
C.push(H2("2.1 Question de recherche"));
C.push(P("**Où et quand se concentre la demande de petits taxis à Casablanca, comment réduire les kilomètres parcourus à vide grâce à une affectation spatiale des courses, où implanter de nouvelles stations, et combien coûte une course selon l'origine, la destination et l'heure ?**"));
C.push(H2("2.2 Objectifs"));
C.push(N("Construire les couches géographiques de référence de Casablanca à partir de données ouvertes (OSM, population)."));
C.push(N("Produire un jeu de courses réaliste à l'échelle de la ville (2 millions de courses / semaine)."));
C.push(N("Caractériser la demande dans l'espace (arrondissements, cellules H3, pôles d'échanges) et dans le temps."));
C.push(N("Évaluer des stratégies d'affectation des taxis (maraude, séquentiel, KNN par lot) et chiffrer les kilomètres à vide évités."));
C.push(N("Proposer l'implantation de nouvelles stations et mesurer le gain de couverture."));
C.push(N("Estimer le coût d'une course (grille OD, estimateur ponctuel, sensibilité au tarif) et l'économie d'un chauffeur."));
C.push(N("Mesurer et expliquer les performances des opérations spatiales dans Sedona."));
C.push(H2("2.3 Opérations spatiales mobilisées"));
C.push(...TABLE(["Composante de l'énoncé", "Fonctions Sedona", "Usage dans le projet"], [
  ["5.1 Requêtes de zone", "ST_Contains, ST_Within, ST_Intersects, ST_PolygonFromEnvelope, ST_Buffer", "Extraction de l'emprise OSM ; demande dans Sidi Belyout et l'hyper-centre ; trajets traversant le centre"],
  ["5.2 Requêtes de distance", "ST_DWithin, ST_Distance, ST_DistanceSphere, ST_DistanceSpheroid, ST_Transform", "Demande à moins de 300 m des gares ; couverture des stations ; comparaison des unités"],
  ["5.3 NN / KNN", "ORDER BY ST_DistanceSphere LIMIT k, jointure ST_KNN", "Stations les plus proches d'un pôle ; dispatch taxi le plus proche ; distance cellule → station"],
  ["5.4 Jointures spatiales", "ST_Contains (jointure), ST_H3CellIDs, ST_H3ToGeom, ST_Union_Aggr", "Courses ⋈ arrondissements, matrice OD, population par arrondissement, points chauds H3"],
  ["5.5 Performance", "Broadcast index join, RangeJoin KDB-tree / Quadtree, index R-tree / Quadtree (RDD), cache, partitions", "Expériences E1 à E5 (section 7)"],
], [2000, 3300, 3726], "Correspondance entre les exigences techniques et les opérations réalisées"));
C.push(H2("2.4 Résultats attendus"));
C.push(B("Cartes et tableaux de la demande par arrondissement et par cellule H3, et du solde de taxis par période ;"));
C.push(B("Comparaison chiffrée des stratégies de dispatch (km à vide, temps d'attente, coût) ;"));
C.push(B("Liste géolocalisée de 15 stations proposées et gain de couverture ;"));
C.push(B("Grille de prix médian entre arrondissements et estimateur de coût ;"));
C.push(B("Mesures de performance reproductibles et analyse des plans d'exécution."));

// ---- 3. Datasets
C.push(H1("3. Données"));
C.push(H2("3.1 Sources et description"));
const jd = csv("jeux_de_donnees.csv");
const jdRows = jd.rows.map(r => [r[0], r[1], r[2], r[3], fmt(r[4]), r[5]]);
jdRows.push(["Courses de petits taxis (simulées, cf. 3.3)", "GeoParquet", "Point ×2 (prise en charge, dépose)", "EPSG:4326", fmt(2000000),
  "trip_id, pickup/dropoff_datetime, hour, jour_semaine, motif, passagers, dist_vol_km, dist_route_km, duree_min, prix_dh, tarif_nuit, pickup_geom, dropoff_geom"]);
C.push(...TABLE(["Jeu de données", "Format", "Géométrie", "SCR", "Enreg.", "Attributs principaux"], jdRows,
  [1750, 1250, 1300, 900, 1000, 2826], "Jeux de données utilisés : format, géométrie, système de coordonnées et volume", { size: 16 }));
C.push(B("**OpenStreetMap Maroc** — extrait Geofabrik `morocco-latest.osm.pbf` (245 Mo), lu directement par le lecteur `osmpbf` de Sedona. Source des points d'intérêt, des stations de taxis (`amenity=taxi`), des gares, des stations de tramway, du réseau routier et des limites administratives (relations `admin_level=10`)."));
C.push(B("**Kontur Population** (version 2026-12-01, HDX) — population estimée par hexagone H3 de résolution 8 (~0,74 km²), dérivée de GHSL, Facebook HRSL et des bâtiments OSM ; projection Web Mercator EPSG:3857."));
C.push(B("**Limites des 16 arrondissements** — relations OSM assemblées en polygones par GDAL (`scripts/00_extract_osm.sh`), lues par le lecteur `geopackage` de Sedona."));
C.push(H2("3.2 Pourquoi ces données sont adaptées"));
C.push(B("**Couverture et finesse** : OSM fournit 803 148 nœuds dans l'emprise de Casablanca, dont 6 097 POI catégorisés (commerces, santé, éducation, gares, centres commerciaux...) qui sont les générateurs de déplacements en taxi."));
C.push(B("**Population fiable et récente** : la somme Kontur sur les 16 arrondissements (2,90 millions) est cohérente avec le recensement (≈ 3,2–3,4 millions pour la préfecture), l'écart venant des hexagones de bordure rattachés par leur centroïde."));
C.push(B("**Volume réellement « big data »** : le PBF national (37 millions d'objets) justifie l'usage de Spark ; le filtrage spatial y est distribué sur 8 tâches."));
C.push(B("**Limite assumée** : les stations de taxis sont peu cartographiées dans OSM (12 objets dont plusieurs stations de grands taxis) ; ce constat est lui-même un résultat (section 6.4)."));
C.push(...TABLE(["Arrondissement", "Population", "Hexagones H3", "Surface (km²)", "Densité (hab./km²)"],
  csv("population_par_arrondissement.csv").rows.map(r => [r[0], fmt(r[1]), r[2], fmt(r[3], 1), fmt(r[4])]),
  [2600, 1600, 1500, 1600, 1726], "Population par arrondissement (jointure spatiale centroïde d'hexagone ⋈ arrondissement)"));
C.push(H2("3.3 Courses de taxis : méthode de simulation"));
C.push(P("Il n'existe pas, pour Casablanca, de données ouvertes de courses de taxis (équivalent du jeu « NYC TLC »). Plutôt que de transposer un jeu étranger sans lien avec la géographie locale, nous avons généré un **jeu synthétique géographiquement ancré**, dont chaque composante repose sur une donnée réelle ou une hypothèse explicite (module `taxi_utils.py`) :"));
C.push(...TABLE(["Composante", "Modélisation", "Paramètres"], [
  ["Volume et temps", "2 000 000 courses du lundi 2 au dimanche 8 novembre 2026 ; profils horaires semaine / week-end (pointes 8h et 18h)", "Poids des jours : semaine 1,0 ; samedi 0,9 ; dimanche 0,7"],
  ["Motif", "Domicile→Activité, Activité→Domicile, Activité→Activité, Domicile→Domicile selon l'heure", "Ex. 6–10h : 65 % D→A"],
  ["Origines « domicile »", "Hexagone tiré ∝ population Kontur, point aléatoire dans un disque de 350 m", "272 hexagones, 2,9 M hab."],
  ["Origines « activité »", "POI tiré ∝ poids d'attractivité", "Gare 60, centre commercial 40, hôpital 25, université 20, hôtel 8..."],
  ["Destination", "Modèle gravitaire : 40 candidats tirés ∝ poids, choix ∝ exp(−d/d₀) ; trajets < 800 m exclus", "d₀ = 3 km"],
  ["Distance facturée", "Vol d'oiseau (haversine) × coefficient de détour × bruit log-normal", "Détour 1,30 ; σ = 0,08"],
  ["Durée", "Distance / vitesse commerciale de l'heure (+15 % le week-end) + 1 à 3 min", "13 km/h (18h) à 34 km/h (3h)"],
  ["Prix (hypothèse)", "max(7,50 ; 7,50 + 2,50 × km) × 1,5 la nuit (20h–6h)", "Sensibilité 2 à 8 DH/km (section 6.5)"],
], [1800, 4600, 2626], "Hypothèses du générateur de courses (graine aléatoire fixée : 2026)", { size: 17 }));
C.push(P("**Important** : les résultats quantitatifs sur la demande sont donc à lire comme des **ordres de grandeur et des structures spatiales** cohérentes avec la géographie réelle, et non comme des observations. Le barème tarifaire officiel n'ayant pas pu être confirmé par une source réglementaire (les sources disponibles — guides de voyage, presse — citent une prise en charge de 7,50 DH et une majoration de nuit de 50 %), le tarif kilométrique est traité comme une hypothèse et soumis à une analyse de sensibilité."));
C.push(...TABLE(["Indicateur", "Valeur"], csv("02_resume_simulation.csv").rows, [5000, 4026], "Statistiques descriptives du jeu de courses simulé"));
C.push(...FIGURE("02_distributions.png", "Distributions de la distance facturée, de la durée et du prix (échantillon de 300 000 courses)"));
C.push(H2("3.4 Systèmes de coordonnées (SCR)"));
C.push(B("**EPSG:4326 (WGS84 géographique)** : stockage de toutes les couches (OSM, GeoParquet)."));
C.push(B("**EPSG:3857 (Web Mercator)** : SCR natif de la grille Kontur, reprojetée en 4326 par `ST_Transform`."));
C.push(B("**EPSG:32629 (UTM zone 29N)** : SCR métrique utilisé pour toutes les distances, tampons et KNN (Casablanca est à −7,6° E, au centre du fuseau 29). La projection nationale Lambert Nord Maroc (EPSG:26191, datum Merchich) est une alternative ; UTM a été retenu car il partage le datum WGS84 des données et évite une transformation de datum."));

// ---- 4. Methodology
C.push(H1("4. Méthodologie"));
C.push(H2("4.1 Architecture et chaîne de traitement"));
C.push(P("L'ensemble s'exécute dans le conteneur Docker `apache/sedona:latest` du module (Spark 4.0.1 en mode `local[*]`, 8 cœurs, 2 Go de mémoire driver/exécuteur, JupyterLab). Le dossier Windows `C:\\SpatialBigData\\TP1\\workspace` est monté sur `/opt/workspace`. La chaîne est découpée en cinq notebooks exécutés de bout en bout :"));
C.push(...TABLE(["Étape", "Notebook / script", "Entrées → sorties", "Opérations clés"], [
  ["0. Pré-extraction", "00_extract_osm.sh (GDAL)", "PBF → admin_casa.gpkg, roads_casa.gpkg", "Assemblage des relations OSM en polygones"],
  ["1. Données", "01_donnees.ipynb", "PBF, Kontur, admin → GeoParquet (poi, stations, gares, arrondissements, population_h3)", "Lecture osmpbf, ST_Within (emprise), jointure chemins→nœuds, ST_Transform, ST_Union_Aggr, jointure population"],
  ["2. Simulation", "02_simulation_demande.ipynb", "population, POI → trips (2 M, GeoParquet)", "Modèle gravitaire vectorisé, ST_Point, écriture GeoParquet"],
  ["3. Analyses", "03_analyses_spatiales.ipynb", "trips + couches → tableaux, figures, cartes Kepler/PyDeck", "Range, DWithin, KNN, jointures, H3, estimation des coûts"],
  ["4. Performance", "04_performance.ipynb", "trips (sous-échantillons) → mesures, plans", "Cache, index, partitionnement, broadcast, KNN vs naïf"],
  ["5. Optimisation", "05_optimisation_requete_zone.ipynb", "trips → mesures, plans", "Requête de zone : littéral vs pré-filtre vs jointure broadcast"],
], [1350, 2100, 2900, 2676], "Chaîne de traitement du projet", { size: 17 }));
C.push(H2("4.2 Démarche analytique")); NI = 2;
C.push(N("**Préparer** : filtrer l'extrait national sur l'emprise du Grand Casablanca (requête de zone), catégoriser et pondérer les POI, rattacher chaque objet à son arrondissement (jointure spatiale)."));
C.push(N("**Simuler** la demande à partir de la population et des POI (section 3.3)."));
C.push(N("**Décrire** la demande : requêtes de zone sur le centre, requêtes de distance autour des gares, jointures par arrondissement et par cellule H3, solde arrivées − départs par période (indicateur de rééquilibrage de la flotte)."));
C.push(N("**Optimiser** : (a) dispatch — comparer maraude, séquentiel et lot KNN ; (b) implantation — sélectionner des cellules H3 très demandées et éloignées (> 500 m, distance calculée par KNN) des stations existantes."));
C.push(N("**Estimer les coûts** : prix et durée par heure, grille OD médiane, estimateur ponctuel, sensibilité au tarif kilométrique, économie du chauffeur selon la stratégie."));
C.push(N("**Mesurer les performances** et analyser les plans d'exécution Spark."));
C.push(H2("4.3 Choix techniques justifiés"));
C.push(B("**GeoParquet** comme format pivot : colonnes de géométrie typées, métadonnées d'emprise (bbox) utilisables pour le filtrage, lecture colonne par colonne."));
C.push(B("**Matérialisation intermédiaire** des extraits OSM en Parquet : coupe la lignée Spark et évite de relire le PBF (voir difficultés, section 8.3)."));
C.push(B("**Distances en mètres** : toutes les opérations métriques sont faites après `ST_Transform` vers UTM 29N ; `ST_DistanceSphere` sert de contrôle (écart < 0,2 %)."));
C.push(B("**KNN + glouton** pour le dispatch : la jointure `ST_KNN` réduit le problème d'affectation de N×M paires à N×k candidats, sur lesquels une heuristique gloutonne garantit qu'un taxi ne sert qu'un client."));

// ---- 5. Implementation
C.push(H1("5. Implémentation"));
C.push(P("Cette section présente le code essentiel, commenté. Le code complet des cinq notebooks figure en **annexe A** ; les notebooks exécutés (avec leurs sorties) sont fournis dans `projet_taxi/notebooks/`."));
C.push(H2("5.1 Paramètres communs et session Sedona"));
C.push(...CODE(`# src/taxi_utils.py (extrait)
CRS_GEO, CRS_METRIC, CRS_KONTUR = "EPSG:4326", "EPSG:32629", "EPSG:3857"
TARIF = {"prise_en_charge": 7.50, "prix_km": 2.50, "minimum": 7.50,
         "majoration_nuit": 0.50, "nuit_debut": 20, "nuit_fin": 6}
COUT_KM_EXPLOITATION = 1.10   # DH/km (carburant + entretien), hypothèse
DETOUR = 1.30                 # distance réseau / vol d'oiseau

def fare_sql(dist_col="dist_route_km", hour_col="hour", t=TARIF):
    nuit = f"({hour_col} >= {t['nuit_debut']} OR {hour_col} < {t['nuit_fin']})"
    return (f"ROUND(GREATEST({t['minimum']}, {t['prise_en_charge']} + {t['prix_km']} * {dist_col})"
            f" * CASE WHEN {nuit} THEN {1 + t['majoration_nuit']} ELSE 1.0 END, 2)")

def get_sedona(app, shuffle_partitions=16):
    from sedona.spark import SedonaContext
    config = (SedonaContext.builder().appName(app)
              .config("spark.sql.shuffle.partitions", str(shuffle_partitions))
              .config("spark.sql.adaptive.enabled", "true").getOrCreate())
    sedona = SedonaContext.create(config)       # enregistre types et fonctions ST_*
    return sedona`, "Module taxi_utils.py"));
C.push(H2("5.2 Ingestion OpenStreetMap et requête de zone sur 34 millions de nœuds"));
C.push(...CODE(`osm = sedona.read.format("osmpbf").load(f"{RAW}/morocco-latest.osm.pbf")
osm.createOrReplaceTempView("osm")
# Requête de zone : nœuds du Grand Casablanca (ST_Within + enveloppe)
q_nodes = sedona.sql(f"""
    SELECT id, tags, location.longitude AS lon, location.latitude AS lat
    FROM osm
    WHERE kind = 'node'
      AND ST_Within(ST_Point(location.longitude, location.latitude),
                    ST_PolygonFromEnvelope({xmin}, {ymin}, {xmax}, {ymax}))""")
q_nodes.write.mode("overwrite").parquet(f"{INTERIM}/osm_nodes_casa.parquet")  # matérialisation
# -> 803 148 nœuds sur 34 273 423 en 28 s`, "Notebook 1 — lecture du PBF et filtrage spatial"));
C.push(...CODE(`# Catégorisation des POI par une expression CASE sur la map de tags OSM
CATEGORIE_SQL = """CASE
  WHEN tags['railway'] IN ('station','halt') THEN 'gare_train'
  WHEN tags['railway'] = 'tram_stop' THEN 'station_tram'
  WHEN tags['amenity'] = 'hospital' OR tags['healthcare']='hospital' THEN 'hopital'
  WHEN tags['shop'] = 'mall' THEN 'centre_commercial'
  ...  ELSE NULL END"""
# Polygones OSM (hôpitaux, universités, centres commerciaux...) : centroïde approché
way_xy = (ways.select("osm_id", F.explode("refs").alias("ref"))           # 1 ligne par nœud du chemin
              .join(nodes_casa.select(F.col("id").alias("ref"), "lon", "lat"), "ref")
              .groupBy("osm_id").agg(F.avg("lon").alias("lon"), F.avg("lat").alias("lat")))`, "Notebook 1 — construction des POI (nœuds et chemins)"));
C.push(...CODE(`arr = sedona.sql(f"""
    SELECT CAST(osm_id AS BIGINT) AS osm_id, clean_name(name) AS arrondissement,
           ST_MakeValid(geom) AS geometry,
           ST_Area(ST_Transform(geom, '{CRS_GEO}', '{CRS_METRIC}')) / 1e6 AS surface_km2
    FROM admin WHERE admin_level = '10'""")
zone = sedona.sql("SELECT ST_Union_Aggr(geometry) AS geometry FROM arr")   # zone de service
# Population : reprojection Web Mercator -> WGS84 puis jointure centroïde ⋈ arrondissement
pop = sedona.sql(f"SELECT h3, population, ST_Transform(geom,'{CRS_KONTUR}','{CRS_GEO}') AS geometry FROM kontur")
pop_arr = sedona.sql("""SELECT p.h3, p.population, p.geometry, a.arrondissement
    FROM pop_bbox p JOIN arr a ON ST_Contains(a.geometry, ST_Centroid(p.geometry))""")`, "Notebook 1 — arrondissements, zone de service et population"));
C.push(H2("5.3 Génération des courses (modèle gravitaire vectorisé)"));
C.push(...CODE(`for s in range(0, len(sel), 200_000):                # blocs de 200 000 courses
    b = sel[s:s + 200_000]; n = len(b)
    cand = rng.choice(len(pool), size=(n, C), p=w)     # 40 destinations candidates ∝ poids
    cx, cy = pool[cand, 0], pool[cand, 1]
    dist = np.hypot((cx - o[b, 0:1]) * KM_LON, (cy - o[b, 1:2]) * KM_LAT)
    u = np.where(dist < DMIN, 0, np.exp(-dist / D0)) + 1e-12   # impédance exponentielle
    k = (u.cumsum(1) / u.sum(1, keepdims=True) > rng.uniform(0, 1, (n, 1))).argmax(1)
    d[b, 0], d[b, 1] = cx[np.arange(n), k], cy[np.arange(n), k]
# ... puis Sedona : géométries et écriture GeoParquet
trips_geo = sedona.sql("""SELECT *, ST_Point(pickup_lon, pickup_lat) AS pickup_geom,
                                    ST_Point(dropoff_lon, dropoff_lat) AS dropoff_geom FROM raw""")
trips_geo.repartition(16).write.format("geoparquet").save(f"{PROC}/trips")`, "Notebook 2 — choix gravitaire des destinations et écriture GeoParquet"));
C.push(H2("5.4 Requêtes de zone et de distance"));
C.push(...CODE(`# ST_Contains : prises en charge dans Sidi Belyout
sedona.sql(f"""SELECT COUNT(*), AVG(prix_dh) FROM trips
               WHERE ST_Contains(ST_GeomFromWKT('{wkt_sb}'), pickup_geom)""")
# ST_Within : hyper-centre = tampon de 1 km (construit en mètres puis reprojeté)
hyper = sedona.sql(f"""SELECT ST_Transform(ST_Buffer(ST_Transform(ST_Point(-7.6187, 33.5928),
                       'EPSG:4326','{M}'), 1000), '{M}', 'EPSG:4326')""").first()[0]
# ST_Intersects : segments O→D qui traversent le centre sans y commencer ni finir
sedona.sql(f"""SELECT COUNT(*) FROM trips, h
   WHERE ST_Intersects(ST_MakeLine(pickup_geom, dropoff_geom), h.g)
     AND NOT ST_Within(pickup_geom, h.g) AND NOT ST_Within(dropoff_geom, h.g)""")
# ST_DWithin : jointure de distance courses ⋈ gares (géométries en UTM 29N, rayon 300 m)
sedona.sql("""SELECT g.name, COUNT(*) FROM trips_m t JOIN gares_m g
              ON ST_DWithin(t.pk_m, g.g_m, 300) GROUP BY g.name""")`, "Notebook 3 — requêtes de zone (5.1) et de distance (5.2)"));
C.push(H2("5.5 Plus proches voisins et dispatch"));
C.push(...CODE(`# NN simple : 5 stations les plus proches d'un pôle
sedona.sql(f"""SELECT name, ST_DistanceSphere(geometry, ST_GeomFromWKT('{g.wkt}')) AS d
               FROM stands ORDER BY d LIMIT 5""")
# Jointure KNN : 5 taxis libres les plus proches de chaque client de la fenêtre
cand = sedona.sql("""SELECT r.req_id, x.taxi_id, ST_Distance(r.g, x.g2) AS d
                     FROM req r JOIN taxi x ON ST_KNN(r.g, x.g2, 5, false)""").toPandas()
# Affectation gloutonne : paires triées par distance, un taxi sert au plus un client
used_r, used_t, dist = set(), set(), []
for r_, t_, d_ in cand.sort_values("d").itertuples(index=False):
    if r_ in used_r or t_ in used_t: continue
    used_r.add(r_); used_t.add(t_); dist.append(d_)`, "Notebook 3 — NN et dispatch KNN (5.3)"));
C.push(H2("5.6 Jointures spatiales, H3 et implantation de stations"));
C.push(...CODE(`pk_arr = sedona.sql("""SELECT t.trip_id, t.hour, t.prix_dh, a.arrondissement AS arr_o
                       FROM trips t JOIN arr a ON ST_Contains(a.geometry, t.pickup_geom)""")
dp_arr = sedona.sql("""SELECT t.trip_id, a.arrondissement AS arr_d
                       FROM trips t JOIN arr a ON ST_Contains(a.geometry, t.dropoff_geom)""")
od = pk_arr.join(dp_arr, "trip_id")                       # base de la matrice OD
# Agrégation H3 (résolution 9) puis KNN cellule -> station existante la plus proche
sedona.sql("""SELECT ST_H3CellIDs(pickup_geom, 9, false)[0] AS h3, COUNT(*) AS n
              FROM trips GROUP BY 1""").createOrReplaceTempView("h3c")
cells_nn = sedona.sql("""SELECT c.h3, c.n, ST_Distance(c.c_m, s.g_m) AS d_station
                         FROM cells c JOIN stands_m s ON ST_KNN(c.c_m, s.g_m, 1, false)""")`, "Notebook 3 — jointures (5.4)"));
C.push(H2("5.7 Estimation du coût d'un trajet"));
C.push(...CODE(`def estimer_cout(o, d, heure):
    v = vitesse_h[heure]
    return sedona.sql(f"""SELECT ROUND(ST_DistanceSphere(ST_Point({o[0]},{o[1]}),
                          ST_Point({d[0]},{d[1]}))/1000 * {DETOUR}, 2) AS dist_route_km""") \\
        .selectExpr("dist_route_km", f"{heure} AS hour",
                    f"ROUND(dist_route_km / {v} * 60 + 2, 1) AS duree_min") \\
        .selectExpr("*", f"{fare_sql()} AS prix_dh").first().asDict()`, "Notebook 3 — estimateur de coût"));
C.push(H2("5.8 Visualisation (SedonaKepler et SedonaPyDeck)"));
C.push(...CODE(`from sedona.spark import SedonaKepler, SedonaPyDeck
kmap = SedonaKepler.create_map(df=arr_stats_sdf, name="Demande par arrondissement")
SedonaKepler.add_df(kmap, hot_sdf, name="Points chauds H3 r9")
SedonaKepler.add_df(kmap, stands.select("name", "geometry"), name="Stations de taxis OSM")
kmap.save_to_html(file_name=f"{MAPS}/carte_kepler_taxis_casablanca.html")
deck = SedonaPyDeck.create_choropleth_map(df=arr_stats_sdf, plot_col="courses_jour_km2",
                                          elevation_col="courses_jour_km2")      # carte 3D
deck.to_html(f"{MAPS}/carte_pydeck_demande_3d.html")`, "Notebook 3 — cartes interactives"));

// ---- 6. Results
C.push(H1("6. Résultats"));
C.push(...FIGURE("01_carte_contexte.png", "Zone d'étude : population Kontur (H3 r8), 16 arrondissements, gares ONCF, tramway et stations de taxis OSM"));
C.push(H2("6.1 Requêtes de zone : un centre très attractif"));
C.push(B("**Sidi Belyout** (10,2 km²) concentre **311 934 prises en charge** sur la semaine, soit 15,6 % du total, pour un prix moyen de 21,04 DH (trajets courts : 4,6 km en moyenne)."));
C.push(B("L'**hyper-centre** (disque de 1 km autour de la place Mohammed V, 3,1 km², soit 1,4 % de la surface) génère **195 187 prises en charge (9,8 %)** ; les courses y sont plus courtes (17,8 min contre 21,4 min ailleurs)."));
C.push(B("**108 068 trajets (5,4 %)** traversent l'hyper-centre sans y commencer ni y finir : ils ajoutent de la congestion au centre et pourraient être détournés par les boulevards périphériques."));
C.push(H2("6.2 Requêtes de distance : les gares, pôles majeurs"));
C.push(...TABLE(["Gare", "Prises en charge (300 m)", "Prix moyen (DH)", "Distance moy. (km)"],
  csv("03_demande_gares.csv").rows.map(r => [r[0], fmt(r[1]), fmt(r[2], 2), fmt(r[3], 2)]),
  [3000, 2200, 1900, 1926], "Demande de taxis à moins de 300 m des gares (jointure ST_DWithin, semaine simulée)"));
C.push(P("Casa-Voyageurs et Casa-Port dominent. Les gares périphériques (Ennassim, Sidi Maârouf) génèrent des courses plus longues et plus chères (≈ 28–29 DH). Le profil horaire de Casa-Voyageurs suit les pointes de 8h et 18h (figure suivante)."));
C.push(...FIGURE("03_casa_voyageurs_horaire.png", "Prises en charge à moins de 300 m de Casa-Voyageurs, jour ouvrable moyen", 5.8));
C.push(P("**Unités de distance.** La distance Casa-Voyageurs → Casa-Port vaut 0,02398 avec `ST_Distance` sur des coordonnées géographiques (des degrés, inutilisables), contre 2 291 m (`ST_DistanceSphere`), 2 294 m (`ST_DistanceSpheroid`) et 2 294 m en UTM 29N : la projection métrique est exacte à 0,1 % près et permet d'utiliser les index et `ST_DWithin` en mètres."));
C.push(H2("6.3 Plus proches voisins et optimisation du dispatch"));
C.push(P("La requête NN montre l'inégalité de l'accès aux stations : la gare Casa-Voyageurs dispose de deux stations à 157 et 170 m, mais la station la plus proche du **CHU Ibn Rochd**, premier hôpital de la ville, est à **1 477 m**."));
const dispRows = D.map(d => [d.fenetre.replace("Mon", "Lun").replace("Tue", "Mar").replace("Thu", "Jeu").replace("Sat", "Sam"),
  fmt(d.demandes), fmt(d.taxis_libres), fmt(d.km_A_maraude, 2), fmt(d.km_B_sequentiel, 2), fmt(d.km_C_knn, 2),
  fmt(d.min_A_maraude, 1), fmt(d.min_C_knn, 1), fmt(d.gain_C_vs_A_pct, 1) + " %", fmt(d.gain_C_vs_B_pct, 1) + " %"]);
C.push(...TABLE(["Fenêtre (15 min)", "Clients", "Taxis libres", "km vide A", "km vide B", "km vide C", "Attente A (min)", "Attente C (min)", "Gain C/A", "Gain C/B"],
  dispRows, [1250, 750, 800, 800, 800, 800, 950, 950, 950, 976],
  "Comparaison des stratégies d'affectation (A : maraude, B : séquentiel plus proche, C : lot KNN + glouton)", { size: 16 }));
C.push(...FIGURE("03_dispatch.png", "Distance d'approche à vide et temps d'attente selon la stratégie et la période"));
C.push(B("Le **lot KNN** réduit les kilomètres d'approche de **55 à 83 %** par rapport à la maraude : de 2,14 km à 0,80 km à vide par course en moyenne, et l'attente du client de 12,6 à 5,2 min à la pointe du lundi matin."));
C.push(B("Face au séquentiel « plus proche », le gain est faible quand les taxis sont abondants (4–10 % en journée et la nuit) mais atteint **39 % à la pointe du matin**, lorsque les taxis libres sont rares (4 015 pour 5 834 clients) : l'affectation par lot évite qu'un client « vole » un taxi dont un autre client avait davantage besoin."));
const ex = csv("03_dispatch_extrapolation.csv").rows;
C.push(B(`Extrapolé au volume simulé (${fmt(ex[3][1])} courses/jour), cela représente ≈ ${fmt(ex[4][1])} km à vide évités par jour (≈ ${fmt(ex[5][1])} DH de coût d'exploitation, hypothèse 1,10 DH/km). Plus robuste que ce total, qui dépend du volume simulé : **≈ 1 340 km à vide évités pour 1 000 courses**.`));
C.push(B("Coût de calcul : la jointure `ST_KNN` traite une fenêtre de pointe (≈ 6 000 × 4 000 points) en 1,4 à 2,8 s, y compris la planification Spark ; le KNN réduit l'espace de recherche à 5 candidats par client au lieu de 4 000. À ce volume, une force brute vectorisée en mémoire est aussi rapide (0,4–1,7 s) ; l'intérêt de Sedona apparaît quand le nombre de paires explose (expérience E4)."));
C.push(H2("6.4 Jointures spatiales : demande, déséquilibres, flux et stations"));
const statRows = S.map(s => [s.arrondissement, fmt(s.courses_jour), fmt(s.courses_jour_1000hab, 0), fmt(s.courses_jour_km2), fmt(s.prix_moyen, 2), fmt(s.dist_moy_km, 2), fmt(s.solde_taxis_jour)]);
C.push(...TABLE(["Arrondissement", "Courses/jour", "Pour 1000 hab.", "Par km²", "Prix moy. (DH)", "Dist. moy. (km)", "Solde taxis/jour"],
  statRows, [1900, 1150, 1150, 1050, 1200, 1250, 1326], "Indicateurs de demande par arrondissement (jointure courses ⋈ arrondissements)", { size: 17 }));
C.push(...FIGURE("03_choroplethes_arrondissements.png", "Densité de demande et solde de taxis (arrivées − départs) par arrondissement"));
C.push(B("**Sidi Belyout et Maârif** totalisent 31 % des prises en charge avec plus de 3 500 courses/jour/km² ; Anfa présente le ratio le plus élevé par habitant (326 pour 1 000) car elle combine peu de résidents et des pôles attractifs."));
C.push(B("**Solde de taxis** : Maârif reçoit plus de taxis qu'il n'en consomme toute la journée (+9 000/jour), alors que Sidi Moumen et Hay Hassani sont déficitaires. Par période (notebook 3, tableau `03_solde_par_periode`), Sidi Belyout est excédentaire le matin (+5 218) puis déficitaire le soir (−3 658), et Sidi Moumen est très déficitaire le matin (−5 247) : un **rééquilibrage horaire** de la flotte (repositionnement à vide vers l'est le matin, vers le centre le soir) est la principale piste d'optimisation de l'offre."));
C.push(B("**Flux** : seules 20,5 % des courses restent dans leur arrondissement d'origine ; la matrice OD est dominée par les échanges centre ↔ Maârif ↔ Aïn Chock / Hay Hassani."));
C.push(...FIGURE("03_matrice_od.png", "Matrice origine-destination des courses entre arrondissements (% du total)", 5.4));
C.push(H3("Points chauds H3 et implantation de stations"));
C.push(P("L'agrégation des prises en charge sur 1 938 cellules H3 de résolution 9, suivie d'une jointure KNN vers la station la plus proche, montre qu'une cellule active se trouve **en médiane à 2,4 km** d'une station cartographiée. Les 15 cellules les plus demandées situées à plus de 500 m de toute station (et distantes de 800 m entre elles) sont proposées comme nouvelles stations : 6 dans Maârif, 5 dans Sidi Belyout, puis Roches Noires, Mers Sultan, Al Fida, Aïn Sebaâ, Aïn Chock et Sidi Bernoussi."));
C.push(...TABLE(["Réseau de stations", "Part de la demande à moins de 300 m"], csv("03_couverture_stations.csv").rows.map(r => [r[0], fmt(r[1], 1) + " %"]),
  [5000, 4026], "Gain de couverture des 15 stations proposées (jointure ST_DWithin)"));
C.push(...FIGURE("03_hotspots_stations.png", "Points chauds H3 (r9) de la demande et 15 stations proposées"));
C.push(H2("6.5 Estimation des coûts"));
C.push(...FIGURE("03_prix_horaire.png", "Prix moyen par heure (tarif de nuit +50 %) et vitesse commerciale simulée", 6.0));
C.push(P("Le prix moyen passe de ≈ 22 DH le jour à ≈ 33 DH la nuit sous l'effet de la majoration ; aux heures de pointe le prix ne varie pas (compteur kilométrique) mais la durée augmente fortement (vitesse divisée par 2,5) : le coût **en temps** pour l'usager est maximal à 8h et 18h."));
C.push(...FIGURE("03_grille_prix.png", "Grille indicative du prix médian d'une course de jour entre arrondissements (DH)", 5.6));
const est = csv("03_estimations_trajets.csv").rows;
C.push(...TABLE(["Origine", "Destination", "Dist. réseau (km)", "Heure", "Durée (min)", "Prix (DH)"],
  est.map(r => [r[0], r[1], fmt(r[2], 2), r[3] + " h", fmt(r[4], 1), fmt(r[5], 2)]),
  [2200, 2000, 1300, 900, 1200, 1426], "Estimateur de coût : exemples de trajets à 8h, 14h et 23h", { size: 17 }));
C.push(...TABLE(["Tarif kilométrique (DH/km)", "Prix médian (DH)", "Prix moyen (DH)", "Chiffre d'affaires hebdo. (M DH)"],
  csv("03_sensibilite_tarif.csv").rows.map(r => [fmt(r[0], 1), fmt(r[1], 2), fmt(r[2], 2), fmt(r[3], 2)]),
  [2600, 2000, 2000, 2426], "Sensibilité du prix au tarif kilométrique (hypothèse la plus incertaine)"));
C.push(P("Le prix médian varie de 18 DH (2 DH/km) à 49 DH (8 DH/km, valeur citée par certains sites touristiques) : la **structure spatiale** des coûts (grille OD) reste identique, seule l'échelle change. Le chiffre d'affaires simulé dépend linéairement du tarif."));
const eco = csv("03_economie_chauffeur.csv").rows;
C.push(...TABLE(["Stratégie", "km en charge / course", "km à vide / course", "Taux de km à vide", "Recette par km roulé (DH)", "Marge par course (DH)"],
  eco.map(r => [r[0], fmt(r[1], 2), fmt(r[2], 2), fmt(r[3], 1) + " %", fmt(r[4], 2), fmt(r[5], 2)]),
  [1700, 1450, 1400, 1400, 1550, 1526], "Économie d'un chauffeur selon la stratégie d'affectation (coût d'exploitation 1,10 DH/km)", { size: 17 }));
C.push(P("Avec le dispatch KNN, le taux de kilomètres à vide passe de 27,8 % à 12,6 %, la recette par kilomètre roulé de 3,04 à 3,68 DH et la marge par course de 14,9 à 16,4 DH (+10 %) : l'optimisation spatiale profite à la fois à l'usager (attente) et au chauffeur (coûts)."));
C.push(P("**Cartes interactives** : `outputs/maps/carte_kepler_taxis_casablanca.html` (SedonaKepler : arrondissements, points chauds H3, stations existantes et proposées) et `carte_pydeck_demande_3d.html` (SedonaPyDeck : choroplèthe 3D de la densité de demande)."));

// ---- 7. Performance
C.push(H1("7. Analyse de performance"));
C.push(P("Environnement de mesure : conteneur Docker (WSL2) sur un PC portable Intel Core i5, Spark 4.0.1 en mode `local[*]` (8 cœurs logiques), 2 Go de mémoire driver/exécuteur, Sedona 1.9. Protocole : une exécution de préchauffage puis 3 exécutions, **médiane** retenue ; les entrées sont mises en cache sauf mention contraire. Les temps incluent la planification et l'ordonnancement Spark, non négligeables pour des requêtes de quelques secondes."));
if (PERF) {
  const e1 = csv("04_e1_initialisation.csv").rows;
  C.push(H2("7.1 E1 — Initialisation et première requête"));
  C.push(...TABLE(["Étape", "Secondes"], e1.map(r => [r[0], fmt(r[1], 2)]), [7000, 2026], "Coût d'initialisation et effet de la première exécution"));
  C.push(PT("E1"));
  C.push(H2("7.2 E2 — Requête de zone : taille, cache, format et index"));
  const e2a = csv("04_e2a_range.csv").rows;
  C.push(...TABLE(["Taille", "Mode", "Temps médian (s)", "Résultat"], e2a.map(r => [fmt(r[0]), r[1], fmt(r[2], 3), fmt(r[3])]),
    [1500, 4300, 1600, 1626], "Requête ST_Contains (Sidi Belyout) selon la taille et le mode d'accès"));
  C.push(PT("E2A"));
  const e2b = csv("04_e2b_rdd_index.csv").rows;
  C.push(...TABLE(["Taille", "Index", "Construction index (s)", "Requête (s)", "Résultat"], e2b.map(r => [fmt(r[0]), r[1], fmt(r[2], 2), fmt(r[3], 3), fmt(r[4])]),
    [1600, 1500, 2200, 1800, 1926], "API RDD : requête de zone avec et sans index spatial"));
  C.push(PT("E2B"));
  C.push(H3("Optimisation : réécrire la requête de zone en jointure (notebook 5)"));
  C.push(...TABLE(["Écriture de la requête", "Temps médian (s)", "Résultat", "Accélération"],
    csv("05_optim_requete_zone.csv").rows.map(r => [r[0], fmt(r[1], 2), fmt(r[2]), "×" + fmt(r[3], 1)]),
    [4900, 1400, 1400, 1326], "Même requête de zone sur 2 M points (Sidi Belyout), trois écritures"));
  C.push(...FIGURE("05_optim_requete_zone.png", "Requête de zone : polygone littéral, pré-filtre par l'emprise et jointure broadcast", 5.8));
  C.push(PT("E2C"));
  C.push(H2("7.3 E3 — Jointure spatiale points ⋈ arrondissements"));
  const e3 = csv("04_e3_join.csv");
  const cfgs = [...new Set(e3.rows.map(r => r[0]))];
  const sizes = [...new Set(e3.rows.map(r => r[1]))];
  const e3rows = sizes.map(sz => [fmt(sz), ...cfgs.map(c => { const r = e3.rows.find(x => x[0] === c && x[1] === sz); return r ? fmt(r[2], 2) : "—"; })]);
  C.push(...TABLE(["Points", ...cfgs], e3rows, [1300, ...cfgs.map(() => Math.floor(7726 / cfgs.length))],
    "Temps médian (s) de la jointure ST_Contains selon la stratégie de jointure", { size: 16 }));
  C.push(...FIGURE("04_e3_jointure.png", "Passage à l'échelle de la jointure spatiale selon la configuration", 5.8));
  C.push(PT("E3"));
  C.push(...TABLE(["Protocole de mesure (jointure 2 M points, KDB-tree)", "Temps médian (s)"],
    csv("04_e3_piege_mesure.csv").rows.map(r => [r[0], fmt(r[1], 3)]), [6500, 2526], "Piège de mesure : réutilisation des sorties de shuffle"));
  C.push(PT("PIEGE"));
  C.push(...CODE(fs.readFileSync(path.join(TAB, "04_plans_execution.txt"), "utf8").split(/={30} /).filter(s => s.startsWith("E3")).map(s => {
    const lines = s.split("\n"); return "== " + lines[0] + "\n" + lines.slice(1, 9).map(l => l.slice(0, 120)).join("\n");
  }).join("\n"), "Extraits des plans physiques (500 000 points)"));
  C.push(H2("7.4 E4 — Jointure KNN : ST_KNN vs approche naïve"));
  const e4 = csv("04_e4_knn.csv").rows;
  C.push(...TABLE(["Requêtes", "Objets", "Paires (naïf)", "ST_KNN (s)", "Naïf (s)", "Accélération"],
    e4.map(r => [fmt(r[0]), fmt(r[1]), fmt(r[2]), fmt(r[3], 2), r[4] === "" ? "non exécuté" : fmt(r[4], 2), r[5] === "" ? "—" : "×" + fmt(r[5], 1)]),
    [1400, 1400, 1700, 1500, 1500, 1526], "KNN (k = 5) : jointure Sedona vs produit cartésien + fonction de fenêtre"));
  C.push(PT("E4"));
  C.push(H2("7.5 E5 — Nombre de partitions"));
  C.push(...FIGURE("04_e2_e4_e5.png", "E2 (requête de zone en cache), E5 (effet du nombre de partitions) et E4 (KNN, échelle log)"));
  const e5 = csv("04_e5_partitions.csv").rows;
  C.push(...TABLE(["Partitions", "Temps médian (s)"], e5.map(r => [r[0], fmt(r[1], 2)]), [4500, 4526], "Jointure 2 M points (partitionnement KDB-tree) selon le nombre de partitions"));
  C.push(PT("E5"));
  C.push(H2("7.6 Synthèse"));
  C.push(PT("SYNTH"));
}

// ---- 8. Discussion
C.push(H1("8. Discussion"));
C.push(H2("8.1 Interprétation"));
C.push(B("La demande de taxis à Casablanca est **monocentrique** (Sidi Belyout – Maârif) mais l'offre est **mal répartie dans le temps** : les taxis s'accumulent au centre le matin et manquent dans les quartiers résidentiels de l'est et du sud-ouest. Les leviers d'optimisation sont donc spatio-temporels (repositionnement, dispatch) plus que volumétriques."));
C.push(B("L'affectation par **proximité** (KNN) est le levier le plus puissant : elle divise par 2,7 les kilomètres à vide par rapport à la maraude. L'affectation **par lot** n'apporte un gain notable sur le « plus proche » séquentiel qu'en situation de pénurie, ce qui justifie de la réserver aux heures de pointe."));
C.push(B("Le réseau de stations cartographié est très insuffisant (4,3 % de la demande à 300 m) ; même 15 stations bien placées ne couvrent que 14,5 % de la demande : à Casablanca, la station complète la maraude et le dispatch sans s'y substituer."));
C.push(B("Le coût d'une course est surtout déterminé par la distance (grille OD) et par la majoration de nuit ; la congestion pèse sur le **temps** de l'usager et sur la productivité du chauffeur, pas sur le prix compteur."));
C.push(H2("8.2 Limites"));
C.push(B("**Courses simulées** : volumes, motifs et profils horaires sont des hypothèses ; seules la géographie de la demande (population, POI) et la méthode sont réelles. Une validation avec des données d'opérateur (applications de VTC/taxi, compteurs) est indispensable avant toute décision."));
C.push(B("**Distance réseau approchée** par un coefficient de détour uniforme (1,30) ; un calcul d'itinéraire sur le graphe routier OSM (pgRouting, OSRM) affinerait les distances, en particulier autour du port et des autoroutes urbaines."));
C.push(B("**Dispatch simplifié** : offre = taxis libérés dans les 15 min précédentes, glouton plutôt qu'optimal (algorithme hongrois), pas de taxis en circulation hors de ces points ni de partage de course (pratique courante des petits taxis casablancais)."));
C.push(B("**Tarif** non confirmé par un texte officiel ; d'où l'analyse de sensibilité."));
C.push(B("**OSM incomplet** pour les stations de taxis et inégal pour les POI selon les quartiers (biais possible vers les quartiers mieux cartographiés)."));
C.push(B("**Performance** mesurée sur un seul nœud (mode local) : les effets du partitionnement spatial et des échanges réseau seraient plus marqués sur un vrai cluster."));
C.push(H2("8.3 Difficultés techniques rencontrées"));
C.push(...TABLE(["Difficulté", "Diagnostic", "Solution"], [
  ["API Overpass d'OSM indisponible (erreurs 406 / base absente sur tous les miroirs)", "Service tiers saturé", "Téléchargement de l'extrait national Geofabrik (PBF) et lecture directe par Sedona — plus « big data » et reproductible"],
  ["Requête combinée PBF (chemins + jointure nœuds) bloquée > 10 min", "Interface Spark : étape de scan du PBF très lente dans le plan combiné (union + jointures + cache), alors que chaque scan isolé prend ≈ 12 s", "Matérialisation Parquet des nœuds de l'emprise et des chemins utiles : tout le notebook 1 s'exécute en ≈ 3 min"],
  ["Relations OSM (polygones administratifs) non assemblées par le lecteur osmpbf", "Le lecteur fournit les références, pas les géométries", "Pré-extraction GDAL (driver OSM) vers GeoPackage, relu par Sedona"],
  ["UDF Python : ModuleNotFoundError sur les exécuteurs", "Le module local n'était pas distribué", "sparkContext.addPyFile(taxi_utils.py)"],
  ["Conteneurs arrêtés par Docker Desktop pendant une extraction", "Redémarrage du moteur Docker", "Calcul sur le disque interne du conteneur (/tmp), relance du conteneur"],
  ["Première référence de dispatch (FIFO global) irréaliste : 8,9 km à vide par course", "Affectation sans contrainte spatiale, non représentative de la maraude", "Remplacée par une maraude locale (< 2 km) et un séquentiel « plus proche » : comparaison honnête"],
  ["Premiers chronométrages aberrants (jointure de 2 M points en 0,04 s)", "Ré-exécuter le même DataFrame réutilise les fichiers de shuffle (étapes « skipped ») : seule l'agrégation finale était mesurée", "Nouveau plan construit à chaque exécution ; le piège est démontré dans le notebook 4"],
  ["Unités de distance en degrés", "ST_Distance sur EPSG:4326", "ST_Transform vers UTM 29N pour toute opération métrique"],
], [2700, 3000, 3326], "Difficultés techniques et solutions", { size: 16 }));

// ---- 9. Conclusion
C.push(H1("9. Conclusion et perspectives"));
C.push(P("Ce projet a montré qu'Apache Sedona permet de bâtir, sur un simple poste de travail, une chaîne complète d'analyse géospatiale distribuée : ingestion d'un extrait OSM national de 37 millions d'objets, construction de couches de référence, simulation de 2 millions de courses, puis requêtes de zone, de distance, KNN et jointures spatiales à l'échelle de la ville, avec des mesures de performance reproductibles."));
C.push(P("Sur le plan géographique, quatre enseignements se dégagent pour les petits taxis de Casablanca : (1) une demande concentrée sur Sidi Belyout et Maârif ; (2) un déséquilibre horaire de l'offre qui appelle un repositionnement de la flotte ; (3) un dispatch par proximité qui réduirait les kilomètres à vide d'environ 60 % par rapport à la maraude et augmenterait la marge des chauffeurs d'environ 10 % ; (4) un réseau de stations à compléter en priorité dans le centre et Maârif. Un estimateur de coût et une grille de prix entre arrondissements complètent l'analyse au bénéfice de l'usager."));
C.push(H2("Perspectives"));
C.push(B("Remplacer la simulation par des données réelles d'opérateur ou de compteurs, et calibrer le modèle gravitaire sur ces données ;"));
C.push(B("Calculer les distances sur le graphe routier OSM et intégrer des vitesses observées (congestion par tronçon) ;"));
C.push(B("Résoudre l'affectation de manière optimale (algorithme hongrois sur les candidats KNN) et simuler le repositionnement dynamique de la flotte ;"));
C.push(B("Étendre l'étude aux grands taxis (lignes fixes) et au rabattement vers le tramway et les gares ;"));
C.push(B("Déployer la chaîne sur un cluster Spark multi-nœuds pour évaluer le partitionnement spatial à plus grande échelle (plusieurs mois de courses)."));
C.push(H2("Sources"));
C.push(B("OpenStreetMap contributors, extrait Maroc, Geofabrik GmbH — download.geofabrik.de (licence ODbL)."));
C.push(B("Kontur Population dataset, version 2026-12-01 — Humanitarian Data Exchange (data.humdata.org), licence CC BY 4.0."));
C.push(B("Apache Sedona — sedona.apache.org ; Apache Spark — spark.apache.org."));
C.push(B("Tarifs des petits taxis : guides et presse (Welcome Pickups, GoByTaxi, Le Matin, 2013) — valeurs non officielles, utilisées comme hypothèses."));

// ---- Annexes
C.push(H1("Annexe A — Code source complet des notebooks"));
C.push(P("Les cellules sont séparées par les marqueurs `# %%` ; les cellules de texte (markdown) sont précédées de `# %% [markdown]`."));
for (const f of ["01_donnees.py", "02_simulation_demande.py", "03_analyses_spatiales.py", "04_performance.py", "05_optimisation_requete_zone.py"]) {
  C.push(H2(f.replace(".py", ".ipynb")));
  C.push(...CODE(srcBlock(f)));
}
C.push(H2("taxi_utils.py"));
C.push(...CODE(fs.readFileSync(path.join(ROOT, "src", "taxi_utils.py"), "utf8")));
C.push(H2("00_extract_osm.sh"));
C.push(...CODE(fs.readFileSync(path.join(ROOT, "scripts", "00_extract_osm.sh"), "utf8")));
C.push(H1("Annexe B — Arborescence et reproduction"));
C.push(...CODE(fs.readFileSync(path.join(ROOT, "README.md"), "utf8")));

// ---------------------------------------------------------------- document
const doc = new Document({
  creator: "Imane JARDINI, Mohammed Amine HAFID", title: "Optimisation des petits taxis de Casablanca et estimation des coûts", description: "Rapport technique — Spatial Big Data",
  styles: {
    default: { document: { run: { font: "Calibri", size: 22 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: "Calibri", size: 34, bold: true, color: NAVY }, paragraph: { spacing: { before: 240, after: 200 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: "Calibri", size: 27, bold: true, color: NAVY }, paragraph: { spacing: { before: 280, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: "Calibri", size: 23, bold: true, color: ACCENT }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: { config: [
    { reference: "puces", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } },
                                   { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1080, hanging: 270 } } } }] },
    { reference: "numeros", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] },
  ] },
  features: { updateFields: true },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1300, bottom: 1300, left: 1440, right: 1440 } }, titlePage: true },
    headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: "Petits taxis de Casablanca — Spatial Big Data (Apache Sedona)", size: 16, color: "888888" })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "888888" })] })] }) },
    children: C,
  }],
});
Packer.toBuffer(doc).then(b => { fs.writeFileSync(OUT, b); console.log("OK", OUT, figNo, "figures", tabNo, "tableaux"); });
