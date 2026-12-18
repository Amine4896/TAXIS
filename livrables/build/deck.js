// Présentation de soutenance — Petits taxis de Casablanca (pptxgenjs, deck structuré)
const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");
const { applyTheme } = require("./apply_theme.js");

const ROOT = path.resolve(__dirname, "..", "..");
const FIG = path.join(ROOT, "outputs", "figures");
const TAB = path.join(ROOT, "outputs", "tables");
const OUT = path.join(ROOT, "livrables", "Soutenance_Taxis_Casablanca.pptx");
const TXT = fs.existsSync(path.join(__dirname, "perf_texts.json")) ? JSON.parse(fs.readFileSync(path.join(__dirname, "perf_texts.json"), "utf8")) : {};

// Palette : rouge des petits taxis casablancais, nuit, ambre (lumineux de toit)
const THEME = {
  name: "Taxi Casablanca", headFontFace: "Cambria", bodyFontFace: "Calibri",
  colors: { dk1: "1D2433", lt1: "FFFFFF", dk2: "3A4256", lt2: "EEF1F5", accent1: "B5121B", accent2: "F2A541", accent3: "2A7F8E",
            accent4: "8A93A6", accent5: "5B6B8C", accent6: "D9534F", hlink: "2A7F8E", folHlink: "5B6B8C" },
};
const HEX = THEME.colors;

function csv(name) {
  const f = path.join(TAB, name);
  if (!fs.existsSync(f)) return null;
  const t = fs.readFileSync(f, "utf8").trim().split(/\r?\n/);
  const parse = (l) => { const r = []; let c = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { r.push(c); c = ""; } else c += ch; } r.push(c); return r; };
  const head = parse(t[0]);
  return t.slice(1).map(parse).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const fr = (x, d = 0) => Number(x).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/\u202f/g, " ");
function pngSize(file) { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }

(async () => {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  pres.title = "Optimisation des petits taxis de Casablanca et estimation des coûts";
  pres.author = "Imane JARDINI, Mohammed Amine HAFID";
  const C = pres.SchemeColor;

  // ---------------- layouts
  pres.defineSlideMaster({
    title: "TITRE", background: { color: HEX.dk1 },
    objects: [
      { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.0, w: 11.7, h: 1.9, fontSize: 40, bold: true, color: C.background1, valign: "bottom", align: "left", fontFace: THEME.headFontFace }, text: "" } },
      { placeholder: { options: { name: "body", type: "body", x: 0.8, y: 4.05, w: 11.7, h: 1.2, fontSize: 18, color: C.accent2, valign: "top", align: "left" }, text: "" } },
    ],
  });
  pres.defineSlideMaster({
    title: "SECTION", background: { color: HEX.accent1 },
    objects: [
      { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.6, w: 11.7, h: 1.4, fontSize: 40, bold: true, color: C.background1, valign: "middle" }, text: "" } },
      { placeholder: { options: { name: "body", type: "body", x: 0.8, y: 4.0, w: 11.7, h: 0.9, fontSize: 18, color: C.background1, valign: "top" }, text: "" } },
    ],
  });
  pres.defineSlideMaster({
    title: "CONTENU", background: { color: HEX.lt1 },
    objects: [
      { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.35, w: 12.1, h: 0.85, fontSize: 32, bold: true, color: C.text1, valign: "middle", align: "left" }, text: "" } },
      { text: { text: "Petits taxis de Casablanca — Spatial Big Data", options: { x: 0.6, y: 7.05, w: 7, h: 0.3, fontSize: 10, color: HEX.accent4 } } },
    ],
    slideNumber: { x: 12.2, y: 7.0, w: 0.6, h: 0.35, fontSize: 10, color: HEX.accent4, align: "right" },
  });

  let section = "";
  const sec = (t) => { pres.addSection({ title: t }); section = t; };
  const slide = (master, title) => { const s = pres.addSlide({ masterName: master, sectionTitle: section }); if (title) s.addText(title, { placeholder: "title" }); return s; };
  const txt = (s, text, o) => s.addText(text, { isTextBox: true, fontSize: 16, color: C.text1, valign: "top", margin: 0, ...o });
  const img = (s, name, x, y, w, h) => {
    const f = path.join(FIG, name); const { w: pw, h: ph } = pngSize(f); const r = pw / ph;
    let W = w, H = w / r; if (H > h) { H = h; W = h * r; }
    s.addImage({ path: f, x: x + (w - W) / 2, y: y + (h - H) / 2, w: W, h: H, altText: name });
  };
  const stat = (s, x, y, w, big, label, color = C.accent1) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h: 1.55, fill: { color: C.background2 }, line: { color: C.background2 }, rectRadius: 0.12, objectName: "carte " + label });
    s.addText(big, { isTextBox: true, x: x + 0.2, y: y + 0.12, w: w - 0.4, h: 0.8, fontSize: 34, bold: true, color, fontFace: THEME.headFontFace, margin: 0, valign: "middle" });
    s.addText(label, { isTextBox: true, x: x + 0.2, y: y + 0.92, w: w - 0.4, h: 0.55, fontSize: 13, color: C.text2, margin: 0, valign: "top" });
  };
  const bullets = (s, items, o) => s.addText(items.map((t, i) => ({ text: t, options: { bullet: { indent: 18 }, breakLine: i < items.length - 1, paraSpaceAfter: 8 } })),
    { isTextBox: true, fontSize: 16, color: C.text1, valign: "top", margin: 0, ...o });
  const badge = (s, n, x, y) => {
    s.addShape(pres.shapes.OVAL, { x, y, w: 0.55, h: 0.55, fill: { color: C.accent1 }, line: { color: C.accent1 }, objectName: "pastille " + n });
    s.addText(String(n), { isTextBox: true, x, y, w: 0.55, h: 0.55, fontSize: 16, bold: true, color: C.background1, align: "center", valign: "middle", margin: 0 });
  };
  const chartBase = { catAxisLabelColor: HEX.dk2, valAxisLabelColor: HEX.dk2, catAxisLabelFontFace: "+mn-lt", valAxisLabelFontFace: "+mn-lt",
    catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, valGridLine: { color: "D9DDE4", size: 0.5 }, catGridLine: { style: "none" },
    dataLabelFontFace: "+mn-lt", dataLabelFontSize: 10, dataLabelColor: HEX.dk1, legendFontFace: "+mn-lt", legendFontSize: 11,
    titleFontFace: "+mn-lt", titleFontSize: 13, titleColor: HEX.dk1 };

  // ================= 1. Titre
  sec("Introduction");
  let s = slide("TITRE");
  s.addText("Optimisation des petits taxis de Casablanca et estimation des coûts de course", { placeholder: "title" });
  s.addText("Mini-projet Spatial Big Data — Apache Sedona & Apache Spark", { placeholder: "body" });
  txt(s, "Imane JARDINI  ·  Mohammed Amine HAFID\nEncadrant : Pr SASSITE  ·  Décembre 2026", { x: 0.8, y: 5.7, w: 9, h: 0.9, color: C.background2, fontSize: 15 });
  s.addNotes("Présentation (orateur 1). Sujet : transport — optimisation des petits taxis et estimation des coûts, appliqué à Casablanca. Plan : problème, données, méthode, résultats des 5 composantes techniques, performance, conclusion.");

  // ================= 2. Problème
  s = slide("CONTENU", "Le problème : des taxis qui roulent à vide");
  bullets(s, [
    "Les petits taxis fonctionnent en maraude : le chauffeur circule à vide jusqu'à être hélé",
    "Aucune coordination spatiale : attente longue dans certains quartiers, taxis en surnombre dans d'autres",
    "L'usager ne connaît pas le prix d'un trajet avant de monter",
    "Questions géographiques et massives : proximité client–taxi, couverture, flux entre 16 arrondissements",
  ], { x: 0.6, y: 1.5, w: 6.4, h: 3.6 });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 7.5, y: 1.5, w: 5.2, h: 3.9, fill: { color: C.text1 }, line: { color: C.text1 }, rectRadius: 0.15, objectName: "question" });
  txt(s, "Question de recherche", { x: 7.85, y: 1.75, w: 4.5, h: 0.45, color: C.accent2, bold: true, fontSize: 16 });
  txt(s, "Où et quand se concentre la demande, comment réduire les kilomètres à vide par une affectation spatiale, où implanter de nouvelles stations, et combien coûte une course selon l'origine, la destination et l'heure ?",
    { x: 7.85, y: 2.3, w: 4.5, h: 2.9, color: C.background1, fontSize: 19, fontFace: THEME.headFontFace, italic: true });
  s.addNotes("Contexte : la maraude génère des km à vide et une offre mal répartie. Ce sont des questions de proximité et de couverture, donc spatiales, et de volume, donc Big Data.");

  // ================= 3. Démarche
  s = slide("CONTENU", "Démarche en 4 notebooks Sedona");
  const steps = [["Données", "OSM Maroc (37 M objets), arrondissements, population H3 → GeoParquet"],
                 ["Simulation", "2 M courses / semaine, modèle gravitaire population × POI"],
                 ["Analyses", "Zone, distance, KNN, jointures, H3, coûts, cartes Kepler"],
                 ["Performance", "Cache, index, partitionnement, broadcast, KNN vs naïf"]];
  steps.forEach(([t, d], i) => {
    const x = 0.6 + i * 3.1;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.8, w: 2.8, h: 3.4, fill: { color: C.background2 }, line: { color: C.background2 }, rectRadius: 0.12, objectName: "étape " + t });
    badge(s, i + 1, x + 0.25, 2.05);
    txt(s, t, { x: x + 0.25, y: 2.8, w: 2.35, h: 0.5, fontSize: 20, bold: true, fontFace: THEME.headFontFace });
    txt(s, d, { x: x + 0.25, y: 3.35, w: 2.35, h: 1.7, fontSize: 14, color: C.text2 });
    if (i < 3) s.addShape(pres.shapes.RIGHT_TRIANGLE, { x: x + 2.85, y: 3.35, w: 0.2, h: 0.3, rotate: 90, fill: { color: C.accent1 }, line: { color: C.accent1 }, objectName: "flèche" });
  });
  txt(s, "Environnement : Docker apache/sedona · Spark 4.0.1 local[*] (8 cœurs, 2 Go) · Sedona 1.9 · JupyterLab · calculs métriques en UTM 29N (EPSG:32629)",
    { x: 0.6, y: 5.65, w: 12.1, h: 0.6, fontSize: 14, color: C.text2, italic: true });
  s.addNotes("La chaîne complète est reproductible : 4 notebooks exécutés de bout en bout dans le conteneur du cours, plus un script GDAL pour assembler les polygones OSM.");

  // ================= 4. Données
  sec("Données");
  s = slide("CONTENU", "Des données réelles pour la géographie");
  stat(s, 0.6, 1.5, 2.9, "37 M", "objets OSM Maroc lus par Sedona (PBF)");
  stat(s, 3.7, 1.5, 2.9, "803 k", "nœuds dans l'emprise de Casablanca (28 s)");
  stat(s, 6.8, 1.5, 2.9, "6 097", "points d'intérêt pondérés (POI)");
  stat(s, 9.9, 1.5, 2.8, "2,9 M", "habitants localisés (Kontur H3)");
  const jd = csv("jeux_de_donnees.csv");
  const rows = [["Jeu", "Format", "Géométrie", "SCR", "Enreg."].map(t => ({ text: t, options: { bold: true, color: HEX.lt1, fill: { color: HEX.dk1 } } }))];
  jd.forEach(r => rows.push([r.jeu, r.format, r.geometrie, r.scr, fr(r.enregistrements)]));
  rows.push(["Courses de petits taxis (simulées)", "GeoParquet", "Point ×2", "EPSG:4326", "2 000 000"]);
  s.addTable(rows, { x: 0.6, y: 3.3, w: 12.1, colW: [3.9, 2.7, 2.6, 1.3, 1.6], fontSize: 12, color: HEX.dk1, border: { type: "solid", pt: 0.5, color: "D9DDE4" }, rowH: 0.36, fontFace: "Calibri" });
  s.addNotes("OSM : extrait Geofabrik du Maroc lu directement avec le lecteur osmpbf de Sedona. Arrondissements : relations OSM admin_level 10, assemblées par GDAL. Population : Kontur 2026, hexagones H3 en Web Mercator reprojetés.");

  // ================= 5. Simulation
  s = slide("CONTENU", "Courses simulées, ancrées dans la géographie réelle");
  bullets(s, [
    "Aucune donnée ouverte de courses à Casablanca : simulation documentée et reproductible",
    "Origines ∝ population (H3) ou attractivité des POI (gare 60, mall 40, hôpital 25…)",
    "Destination gravitaire : probabilité ∝ poids × exp(−d / 3 km)",
    "Distance réseau = vol d'oiseau × 1,30 ; vitesse selon l'heure (13 à 34 km/h)",
    "Prix : max(7,50 ; 7,50 + 2,50 DH/km) × 1,5 la nuit — hypothèse testée en sensibilité",
  ], { x: 0.6, y: 1.5, w: 5.9, h: 4.0, fontSize: 15 });
  img(s, "02_densite_prises_en_charge.png", 6.7, 1.3, 6.1, 5.5);
  txt(s, "2 M courses · médiane 4,7 km · 17,6 min · 20,8 DH", { x: 0.6, y: 5.8, w: 5.9, h: 0.5, fontSize: 16, bold: true, color: C.accent1 });
  s.addNotes("Point de vigilance pour le jury : les courses sont simulées. Tout ce qui est géographique est réel ; les volumes sont des ordres de grandeur. On le dit clairement dans le rapport.");

  // ================= 6. Range queries
  sec("Résultats");
  s = slide("CONTENU", "Requêtes de zone : un centre très attractif");
  stat(s, 0.6, 1.5, 3.8, "15,6 %", "des prises en charge dans Sidi Belyout (ST_Contains)");
  stat(s, 0.6, 3.25, 3.8, "9,8 %", "dans l'hyper-centre de 1 km, soit 1,4 % de la surface (ST_Within)");
  stat(s, 0.6, 5.0, 3.8, "5,4 %", "de trajets qui traversent le centre sans s'y arrêter (ST_Intersects)", C.accent3);
  img(s, "01_carte_contexte.png", 4.7, 1.3, 8.1, 5.6);
  s.addNotes("Trois prédicats de la composante 5.1 : ST_Contains avec le polygone de Sidi Belyout, ST_Within avec un tampon de 1 km construit en mètres, ST_Intersects entre le segment origine-destination et le centre.");

  // ================= 7. Distance
  s = slide("CONTENU", "Requêtes de distance : gares et couverture des stations");
  const gd = csv("03_demande_gares.csv");
  s.addChart(pres.charts.BAR, [{ name: "Prises en charge < 300 m", labels: gd.map(r => r.gare), values: gd.map(r => Number(r.prises_en_charge)) }],
    { x: 0.6, y: 1.4, w: 7.2, h: 5.3, barDir: "bar", chartColors: [HEX.accent1], showValue: true, dataLabelPosition: "outEnd", dataLabelFormatCode: "#,##0",
      showTitle: true, title: "Prises en charge à moins de 300 m des gares (semaine, ST_DWithin)", showLegend: false, catAxisOrientation: "maxMin", ...chartBase, valAxisHidden: true });
  stat(s, 8.3, 1.5, 4.4, "4,3 %", "de la demande à moins de 300 m d'une des 12 stations de taxis OSM");
  stat(s, 8.3, 3.25, 4.4, "1 477 m", "entre le CHU Ibn Rochd et la station la plus proche (requête NN)", C.accent3);
  txt(s, "Distances en mètres après ST_Transform vers UTM 29N : 2 294 m contre 0,024 « degré » avec ST_Distance sur WGS84.", { x: 8.3, y: 5.1, w: 4.4, h: 1.2, fontSize: 14, color: C.text2, italic: true });
  s.addNotes("Composante 5.2. Jointure de distance ST_DWithin entre 2 M courses et les gares, en mètres. Casa-Voyageurs et Casa-Port dominent. Couverture des stations très faible : c'est un constat sur OSM et une piste d'optimisation.");

  // ================= 8. KNN dispatch
  s = slide("CONTENU", "KNN : affecter le taxi libre le plus proche");
  const dp = csv("03_dispatch.csv");
  const lab = dp.map(r => r.fenetre.replace("Mon", "Lun").replace("Tue", "Mar").replace("Thu", "Jeu").replace("Sat", "Sam"));
  s.addChart(pres.charts.BAR, [
    { name: "A — Maraude", labels: lab, values: dp.map(r => Number(r.km_A_maraude)) },
    { name: "B — Séquentiel plus proche", labels: lab, values: dp.map(r => Number(r.km_B_sequentiel)) },
    { name: "C — Lot KNN + glouton", labels: lab, values: dp.map(r => Number(r.km_C_knn)) },
  ], { x: 0.6, y: 1.4, w: 7.6, h: 5.3, barDir: "col", barGrouping: "clustered", chartColors: [HEX.accent4, HEX.accent2, HEX.accent1],
       showValue: true, dataLabelPosition: "outEnd", dataLabelFormatCode: "0.0", showTitle: true, title: "km à vide par course (fenêtres de 15 min)",
       showLegend: true, legendPos: "b", ...chartBase, valAxisHidden: true });
  stat(s, 8.6, 1.5, 4.1, "−60 %", "de km à vide : 2,14 → 0,80 km par course (C vs maraude)");
  stat(s, 8.6, 3.25, 4.1, "12,6 → 5,2", "minutes d'attente à la pointe du lundi 8h", C.accent3);
  txt(s, "ST_KNN(client, taxi, 5) réduit N×M paires à N×5 candidats ; l'affectation par lot gagne 39 % sur le « plus proche » séquentiel quand les taxis manquent.",
    { x: 8.6, y: 5.0, w: 4.1, h: 1.6, fontSize: 14, color: C.text2 });
  s.addNotes("Composante 5.3. Trois stratégies sur les mêmes clients : maraude (taxi quelconque à moins de 2 km), séquentiel plus proche, et lot KNN + glouton. Le gain du lot est maximal en situation de pénurie (lundi 8h : 4 015 taxis pour 5 834 clients).");

  // ================= 9. Joins arrondissements
  s = slide("CONTENU", "Jointures spatiales : demande et déséquilibre de l'offre");
  img(s, "03_choroplethes_arrondissements.png", 0.4, 1.3, 12.5, 4.3);
  bullets(s, [
    "Sidi Belyout + Maârif = 31 % des prises en charge (> 3 500 courses/jour/km²)",
    "Matin : excédent de taxis au centre (+5 218), déficit à Sidi Moumen (−5 247) → repositionner la flotte",
    "Seulement 20,5 % des courses restent dans leur arrondissement",
  ], { x: 0.6, y: 5.7, w: 12.1, h: 1.3, fontSize: 15 });
  s.addNotes("Composante 5.4. Deux jointures ST_Contains (prise en charge et dépose) entre 2 M courses et 16 arrondissements : 1,98 M de courses localisées en 7 s. Le solde arrivées moins départs mesure où les taxis s'accumulent ou manquent.");

  // ================= 10. Stations
  s = slide("CONTENU", "Où implanter de nouvelles stations ?");
  img(s, "03_hotspots_stations.png", 0.4, 1.3, 8.2, 5.6);
  stat(s, 8.9, 1.5, 3.8, "2,4 km", "distance médiane d'une cellule H3 active à la station la plus proche (KNN)");
  stat(s, 8.9, 3.25, 3.8, "4,3 → 14,5 %", "demande couverte à 300 m avec 15 stations proposées", C.accent3);
  txt(s, "Méthode : agrégation H3 r9 (ST_H3CellIDs), KNN cellule → station, puis sélection gloutonne (> 500 m d'une station, 800 m entre stations).",
    { x: 8.9, y: 5.0, w: 3.8, h: 1.7, fontSize: 13, color: C.text2 });
  s.addNotes("Les propositions se concentrent dans Maârif et Sidi Belyout, plus quelques pôles à l'est. Même avec 15 stations la couverture reste partielle : la station complète la maraude et le dispatch.");

  // ================= 11. Coûts
  s = slide("CONTENU", "Estimation des coûts de course");
  img(s, "03_grille_prix.png", 0.4, 1.25, 6.4, 5.7);
  const est = csv("03_estimations_trajets.csv").filter(r => r.hour === "8" || r.hour === "23");
  const er = [["Trajet", "Heure", "km", "Durée", "Prix"].map(t => ({ text: t, options: { bold: true, color: HEX.lt1, fill: { color: HEX.dk1 } } }))];
  est.forEach(r => er.push([`${r.origine} → ${r.destination}`, r.hour + " h", fr(r.dist_route_km, 1), fr(r.duree_min, 0) + " min", fr(r.prix_dh, 2) + " DH"]));
  s.addTable(er, { x: 7.0, y: 1.4, w: 5.8, colW: [2.9, 0.65, 0.65, 0.8, 0.8], fontSize: 11, color: HEX.dk1, border: { type: "solid", pt: 0.5, color: "D9DDE4" }, rowH: 0.3, fontFace: "Calibri" });
  txt(s, "Prix = distance (grille OD) × majoration de nuit (+50 %) ; la congestion allonge la durée (×2,2 à 8h) sans changer le prix compteur. Sensibilité : prix médian de 18 DH (2 DH/km) à 49 DH (8 DH/km).",
    { x: 7.0, y: 4.55, w: 5.8, h: 1.5, fontSize: 14, color: C.text2 });
  s.addNotes("Grille de prix médian entre arrondissements (percentile_approx sur la jointure OD), estimateur ponctuel en Sedona SQL (ST_DistanceSphere × 1,30, vitesse de l'heure, barème). Le tarif kilométrique est l'hypothèse la plus incertaine, d'où l'analyse de sensibilité.");

  // ================= 12. Économie chauffeur
  s = slide("CONTENU", "Ce que le dispatch change pour le chauffeur");
  const eco = csv("03_economie_chauffeur.csv");
  s.addChart(pres.charts.BAR, [{ name: "Taux de km à vide (%)", labels: eco.map(r => r.strategie), values: eco.map(r => Number(r.taux_km_vide_pct)) }],
    { x: 0.6, y: 1.4, w: 6.0, h: 5.2, barDir: "col", chartColors: [HEX.accent4, HEX.accent2, HEX.accent1], showValue: true, dataLabelPosition: "outEnd", dataLabelFormatCode: "0.0",
      showTitle: true, title: "Part des kilomètres parcourus à vide (%)", showLegend: false, ...chartBase, valAxisHidden: true });
  stat(s, 7.1, 1.5, 5.6, "3,04 → 3,68 DH", "recette par kilomètre roulé (maraude → KNN)");
  stat(s, 7.1, 3.25, 5.6, "+10 %", "de marge par course : 14,9 → 16,4 DH (coût 1,10 DH/km)", C.accent3);
  txt(s, "L'optimisation spatiale profite à l'usager (attente) et au chauffeur (coûts) ; ≈ 1 340 km à vide évités pour 1 000 courses.", { x: 7.1, y: 5.0, w: 5.6, h: 1.2, fontSize: 15, color: C.text2 });
  s.addNotes("Économie d'un chauffeur : la baisse des km à vide augmente la recette par km roulé. Les montants absolus dépendent des hypothèses de coût et de tarif ; le sens et l'ordre de grandeur sont robustes.");

  // ================= 13-14. Performance
  sec("Performance");
  s = slide("CONTENU", "Performance : la jointure spatiale passe à l'échelle");
  const e3 = csv("04_e3_join.csv");
  if (e3) {
    const cfgs = [...new Set(e3.map(r => r.configuration))];
    const sizes = [...new Set(e3.map(r => r.taille))];
    s.addChart(pres.charts.LINE, cfgs.map(c => ({ name: c, labels: sizes.map(z => fr(Number(z) / 1000) + " k"),
      values: sizes.map(z => { const r = e3.find(x => x.configuration === c && x.taille === z); return r ? Number(r.median_s) : null; }) })),
      { x: 0.6, y: 1.4, w: 7.6, h: 5.3, chartColors: [HEX.accent1, HEX.accent3, HEX.accent2, HEX.accent4], lineSize: 2.5, lineDataSymbolSize: 7,
        showTitle: true, title: "Temps médian (s) — points ⋈ 16 arrondissements", showLegend: true, legendPos: "b", ...chartBase });
  }
  bullets(s, (TXT.SLIDE_PERF1 || ["(résultats à compléter)"]), { x: 8.6, y: 1.5, w: 4.1, h: 5.2, fontSize: 15 });
  s.addNotes(TXT.NOTES_PERF1 || "Analyse des plans : BroadcastIndexJoin vs RangeJoin.");

  s = slide("CONTENU", "Performance : KNN, index, cache et partitions");
  const e4 = csv("04_e4_knn.csv");
  if (e4) {
    const e4p = e4.filter(r => r.naif_s !== "");
    s.addChart(pres.charts.BAR, [
      { name: "Produit cartésien + fenêtre", labels: e4p.map(r => `${fr(r.requetes / 1000)}k × ${fr(r.objets / 1000)}k`), values: e4p.map(r => Number(r.naif_s)) },
      { name: "ST_KNN (Sedona)", labels: e4p.map(r => `${fr(r.requetes / 1000)}k × ${fr(r.objets / 1000)}k`), values: e4p.map(r => Number(r.st_knn_s)) },
    ], { x: 0.6, y: 1.4, w: 6.2, h: 5.3, barDir: "col", barGrouping: "clustered", chartColors: [HEX.accent4, HEX.accent1], showValue: true, dataLabelPosition: "outEnd",
         dataLabelFormatCode: "0.0", showTitle: true, title: "KNN (k = 5) : temps médian (s, échelle log)", showLegend: true, legendPos: "b", ...chartBase, valAxisLogScaleBase: 10, valAxisMinVal: 0.1, catAxisCrossesAt: 0.1, valAxisCrossesAt: 0.1 });
  }
  bullets(s, (TXT.SLIDE_PERF2 || ["(résultats à compléter)"]), { x: 7.2, y: 1.5, w: 5.5, h: 5.2, fontSize: 15 });
  s.addNotes(TXT.NOTES_PERF2 || "KNN, index, cache, partitions.");

  s = slide("CONTENU", "Optimiser par l'écriture : ×13 sans aucun réglage");
  img(s, "05_optim_requete_zone.png", 0.6, 1.4, 7.4, 3.2);
  txt(s, "Même requête de zone (311 934 points sur 2 M) : le polygone littéral est testé ligne par ligne ; placé dans une table et joint, il est indexé une seule fois (BroadcastIndexJoin).",
    { x: 0.6, y: 4.85, w: 7.4, h: 1.4, fontSize: 15, color: C.text2 });
  stat(s, 8.5, 1.5, 4.2, "10,5 → 0,8 s", "requête de zone réécrite en jointure (×13)");
  stat(s, 8.5, 3.25, 4.2, "0,04 s ≠ 38 s", "piège : ré-exécuter le même DataFrame réutilise les shuffles", C.accent3);
  txt(s, "Toutes nos mesures reconstruisent un plan à chaque exécution et rapportent la médiane de 3 runs.", { x: 8.5, y: 5.0, w: 4.2, h: 1.2, fontSize: 14, color: C.text2, italic: true });
  s.addNotes("Notebook 5. Deux enseignements méthodologiques : la façon d'écrire la requête détermine le plan choisi par l'optimiseur ; et un chronométrage doit contrôler les effets de cache et de réutilisation des shuffles, sinon on se trompe d'un facteur 1 000.");

  // ================= 15. Limites
  sec("Conclusion");
  s = slide("CONTENU", "Limites et difficultés rencontrées");
  const lim = [["Courses simulées", "Volumes et motifs hypothétiques ; à valider avec des données d'opérateur"],
               ["Distance approchée", "Coefficient de détour 1,30 au lieu d'un itinéraire sur le graphe routier"],
               ["Tarif non officiel", "Prise en charge 7,50 DH confirmée par la presse ; tarif au km testé en sensibilité"],
               ["Un seul nœud Spark", "Effets du partitionnement plus marqués sur un vrai cluster"]];
  lim.forEach(([t, d], i) => {
    const y = 1.5 + i * 1.3; badge(s, i + 1, 0.6, y + 0.05);
    txt(s, t, { x: 1.4, y, w: 4.6, h: 0.45, fontSize: 18, bold: true, fontFace: THEME.headFontFace });
    txt(s, d, { x: 1.4, y: y + 0.45, w: 4.8, h: 0.75, fontSize: 14, color: C.text2 });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 6.8, y: 1.5, w: 5.9, h: 5.0, fill: { color: C.background2 }, line: { color: C.background2 }, rectRadius: 0.12, objectName: "difficultés" });
  txt(s, "Difficultés techniques résolues", { x: 7.1, y: 1.7, w: 5.3, h: 0.45, fontSize: 18, bold: true, color: C.accent1, fontFace: THEME.headFontFace });
  bullets(s, ["API Overpass hors service → extrait PBF national lu par Sedona",
              "Plan Spark trop lourd sur le PBF (> 10 min) → matérialisation Parquet (3 min)",
              "Relations OSM non assemblées → pré-extraction GDAL puis lecteur GeoPackage",
              "Chronos faussés par la réutilisation des shuffles → nouveau plan à chaque mesure",
              "Référence de dispatch irréaliste (FIFO global) → maraude locale"], { x: 7.1, y: 2.3, w: 5.3, h: 4.0, fontSize: 14 });
  s.addNotes("Être transparent sur les limites. Les difficultés techniques montrent la démarche de diagnostic : interface Spark, plans d'exécution, matérialisation.");

  // ================= 16. Conclusion
  s = slide("TITRE");
  s.addText("Conclusion", { placeholder: "title" });
  s.addText("Sedona rend possible, sur un simple poste, une analyse spatiale complète de la ville", { placeholder: "body" });
  const concl = ["Demande concentrée sur Sidi Belyout et Maârif, offre déséquilibrée selon l'heure",
                 "Dispatch KNN : −60 % de km à vide, attente divisée par 2,4 à la pointe",
                 "15 stations proposées : couverture de 4,3 % à 14,5 %",
                 "Grille de coûts et estimateur de course pour l'usager"];
  s.addText(concl.map((t, i) => ({ text: t, options: { bullet: { indent: 18 }, breakLine: i < concl.length - 1, paraSpaceAfter: 6 } })),
    { isTextBox: true, x: 0.8, y: 5.35, w: 8.2, h: 1.9, fontSize: 15, color: C.background1, margin: 0, valign: "top" });
  txt(s, "Perspectives : données réelles, itinéraires sur graphe, affectation optimale, cluster multi-nœuds", { x: 9.3, y: 5.35, w: 3.4, h: 1.8, fontSize: 14, color: C.accent2, italic: true });
  s.addNotes("Conclusion (orateur 2). Rappeler les quatre résultats et les perspectives. Merci, questions.");

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log("OK", OUT);
})();
