// Nastavenia appky. Nič tu neprezrádza polohu pozemku.
export const CONFIG = {
  // OAuth klient z Rodokmeňovca (rovnaký pôvod letomil.github.io)
  googleClientId: "372262737077-d0ev6s6vu5pmmraggss6s7ur6rkvjeq0.apps.googleusercontent.com",
  scope: "https://www.googleapis.com/auth/drive",
  gardenFile: "garden.json",
  homeFile: "dom.json",
  bedsFile: "zahradky.json",
  folderName: "iMapaParcely",
  backupFolder: "zaloha",
  backupEveryMin: 60,
  backupKeep: 60,
  // Podklady ÚGKK (dlaždice Web Mercator). Ortofoto_hres = to isté ortofoto v dvojnásobnom rozlíšení.
  bases: {
    foto: { name: "Foto", tiles: "Ortofoto_hres", tileSize: 512, maxzoom: 19 },
    foto2: { name: "Staršie foto", tiles: "Ortofoto_2cyklus", tileSize: 256, maxzoom: 19 },
    relief: { name: "Reliéf LiDAR 2023", tiles: "LLS_DMP2_cache", tileSize: 256, maxzoom: 18 },
    plan: { name: "Plán s vrstevnicami" },
  },
  tileUrl: (s) => `https://zbgis.skgeodesy.sk/zbgis/rest/services/${s}/MapServer/tile/{z}/{y}/{x}`,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  // proj4 so 7 parametrami sa líši od transformácie ÚGKK (WFS katastra) o ~0,8 m.
  // Posun zmeraný 3. 12. 2026 na západnom Slovensku; inde treba zmerať znova.
  wgsShift: { dLon: -1.07e-5, dLat: -1.7e-6 },
};

export const STATUS = {
  kandidat: { name: "kandidát (z mračna bodov)", color: "#ffd54f" },
  zivy: { name: "živý", color: "#66bb6a" },
  presadeny: { name: "presadený", color: "#42a5f5" },
  vyrubany: { name: "vyrúbaný", color: "#9e9e9e" },
  uhynuty: { name: "uhynutý", color: "#8d6e63" },
};

export const FEATURE_COLOR = {
  dom: "#e57373", letna_kuchyna: "#ba68c8", sopa: "#9575cd", terasa: "#a1887f", pergola: "#bcaaa4",
  schody: "#90a4ae", zumpa: "#4db6ac", spevnena_plocha: "#b0bec5", foliovnik: "#e0f7fa", parenisko: "#c5e1a5",
  zahon: "#8bc34a", chodnik: "#d7ccc8", plot: "#795548", potrubie: "#29b6f6", stol: "#ffcc80", ine: "#eeeeee",
};

// Smer k slnku v 3D pohľade (x východ, y sever, z hore). Tieň domu je v house.glb: po zmene spustiť tools/house_roofs.mjs.
export const SUN = [-0.5, -0.45, 0.85];
