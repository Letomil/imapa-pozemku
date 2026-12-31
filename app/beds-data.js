// Záhradky: prázdny súbor, druhy zápisov a tvary rastlín. Zoznam plodín je v dátach (zahradky.json), kód pozná len tvary.
export const emptyBeds = () => ({ schemaVersion: 1, beds: [], crops: [], plantings: [], events: [] });
// Objekty mapy, ktoré majú plán s políčkami. part: kategória ich častí v modeli domu.
const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
export const BED_TYPES = {
  zahon: { name: "Záhradka", icon: "🌱", part: "zahradka" },
  foliovnik: { name: "Fóliovník", icon: svg("M3 20.5V12a9 9 0 0 1 18 0v8.5M1.5 20.5h21M3 12.5h18M9 20.5V3.6M15 20.5V3.6"), part: "foliovnik" },
};
export const BED_COLS = ["beds", "crops", "plantings", "events"];

export const EVENTS = {
  zber: { name: "Zber", action: "Zozbierať", icon: "🧺" },
  okopanie: { name: "Okopanie", action: "Okopať", icon: "⛏️" },
  hnojenie: { name: "Hnojenie", action: "Pohnojiť", icon: "💪" },
  poznamka: { name: "Poznámka", action: "Poznámka", icon: "📝" },
  zalievanie: { name: "Zalievanie", action: "Zaliať", icon: "💧" },
  postrek: { name: "Postrek", action: "Postriekať", icon: "🧴" },
  rylovanie: { name: "Rýľovanie", action: "Rýľovať", icon: "🍂" },
  vyska: { name: "Odmeraná výška", action: "Výška", icon: "📏" },
  koniec: { name: "Koniec rastliny", action: "Vyhynula", icon: "🥀" },
};
export const REASONS = { vyhynula: "Vyhynula", ine: "Iný dôvod" };

// Predvolené hodnoty novej plodiny podľa tvaru. Používateľ ich môže zmeniť.
export const SHAPES = {
  vysoka: { name: "Vysoká", hint: "rastie do výšky", height_m: 1.6, spread_m: 0.5, days: 100, leafColor: "#5f9140" },
  trs: { name: "Trs", hint: "menší kríček", height_m: 0.5, spread_m: 0.45, days: 90, leafColor: "#5d9a45" },
  plaziva: { name: "Plazivá", hint: "rozlieza sa po zemi", height_m: 0.35, spread_m: 2, days: 105, leafColor: "#5b8f3c" },
  nizka: { name: "Nízka", hint: "listy zo zeme", height_m: 0.25, spread_m: 0.14, days: 60, leafColor: "#78ab4e", perCell: true },
};
export const LIVES = { jednorocna: "Jedna sezóna", ozimna: "Sadí sa na jeseň a prezimuje", trvalka: "Trvalka, rastie každý rok" };
export const FRUIT_COLORS = ["#d63a2b", "#ef8a1d", "#f2c230", "#5b3a78", "#4f8a34", "#e9e2c4"];

export const CELL_SIZES = [1, 0.75, 0.5, 0.4, 0.33, 0.25];
export const DEFAULT_CELL = 0.5;
