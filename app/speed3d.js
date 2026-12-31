// Zrýchlenie 3D pohľadu (IM18). Načíta sa len s view3d.js a po vypnutí 3D sa všetko vráti.
// Siaha na vnútorné časti MapLibre 4.7.1 (terrain, transform.coveringTiles, _moving): pri zmene verzie to treba skontrolovať.

// Sieť terénu: MapLibre delí každú dlaždicu na 128 × 128 dielov, výšky však majú bod len asi každé 3 m, takže 64 stačí
// a povrch ostane rovnaký. Terén sa v snímke kreslí trikrát (obraz, hĺbka, súradnice), preto na tom záleží.
const MESH = 64;

// Volať po map.setTerrain(). Vráti funkciu, ktorá zmeny zruší.
export function tuneTerrain(map, demSource) {
  const { terrain, transform } = map, heights = new Map(), covers = new Map();
  let camera = null;
  terrain.meshSize = MESH;
  // Každý zdroj mapy si v každej snímke počíta tie isté viditeľné dlaždice a pri nich stovky ráz výšky.
  // Výsledok sa preto pamätá: výšky do načítania ďalšej dlaždice terénu, dlaždice kým sa kamera nepohne.
  const minMax = terrain.getMinMaxElevation, covering = transform.coveringTiles;
  terrain.getMinMaxElevation = function (tileID) {
    let r = heights.get(tileID.key);
    if (!r) { if (heights.size > 5000) heights.clear(); heights.set(tileID.key, (r = minMax.call(this, tileID))); }
    return r;
  };
  transform.coveringTiles = function (o) {
    if (camera !== this.modelViewProjectionMatrix) { covers.clear(); camera = this.modelViewProjectionMatrix; } // pri každej zmene kamery je to nové pole
    const key = [o.tileSize, o.minzoom, o.maxzoom, !!o.roundZoom, !!o.reparseOverscaled, !!o.terrain].join();
    if (!covers.has(key)) covers.set(key, covering.call(this, o));
    return covers.get(key).map((t) => t.clone()); // zdroje si k dlaždiciam zapisujú vlastné údaje
  };
  const onData = (e) => { if (e.sourceId === demSource) { heights.clear(); covers.clear(); } };
  map.on("data", onData);
  return () => {
    map.off("data", onData);
    delete terrain.getMinMaxElevation;
    delete transform.coveringTiles;
  };
}

// Mierka vľavo dole si pri každom pohybe pýta polohu bodu na teréne. Grafika pri tom musí dokresliť všetko rozrobené,
// čo bolo v 3D najväčšie brzdenie. V 3D sa preto mierka prepočíta až po zastavení.
export function calmScale(map, scale) {
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = setTimeout(scale._onMove, 250); };
  map.off("move", scale._onMove);
  map.on("move", later);
  return () => { clearTimeout(timer); map.off("move", later); map.on("move", scale._onMove); scale._onMove(); };
}

// Rozlíšenie počas pohybu. Zníži sa, len keď telefón nestíha 30 snímok/s, a po zastavení je obraz znova ostrý.
// Keď nepomôže ani najnižší stupeň (brzdí procesor, nie grafika), vráti sa plné rozlíšenie a znižovanie sa už neskúša.
const STEPS = [1, 0.75, 0.55], SLOW_MS = 35, SAMPLE = 15, GAIN = 0.85, REST_MS = 400;
export function createSharpness(map) {
  let level = 0, wanted = 0, applied = 1, lowest = 1, full = 0, decided = false, gaps = [];
  let moved = -1e9, drawn = false, last = 0, frame = 0;
  const share = (i) => Math.min(1, Math.max(1, devicePixelRatio * STEPS[i]) / devicePixelRatio); // nikdy menej než 1 bod na bod stránky

  function apply(i) {
    const s = share(i);
    level = i;
    gaps = [];
    if (s === applied) return;
    applied = s;
    const moving = map._moving;
    map._moving = true; // inak by zmena veľkosti prerušila ťahanie prstom
    try { map.setPixelRatio(s === 1 ? null : devicePixelRatio * s); } finally { map._moving = moving; }
    map.redraw(); // hneď, inak by plátno na okamih ostalo prázdne
  }

  function judge(gap) {
    gaps.push(gap);
    if (gaps.length > SAMPLE) gaps.shift();
    if (decided || gaps.length < SAMPLE || !map.areTilesLoaded()) return;
    const usual = gaps.slice().sort((a, b) => a - b).slice(0, -2), mean = usual.reduce((a, b) => a + b, 0) / usual.length; // bez dvoch najdlhších zaváhaní
    gaps = [];
    if (level === 0) full = mean;
    if (mean <= SLOW_MS) return;
    if (level + 1 < STEPS.length && share(level + 1) < share(level)) { apply((wanted = level + 1)); return; }
    decided = true;
    if (level > 0 && mean > full * GAIN) apply((wanted = 0));
  }

  // Meria sa odstup snímok, len kým sa kreslí bez prestávky: pomalý prst nie je pomalý telefón.
  function tick(now) {
    const gap = now - last, busy = drawn, moving = performance.now() - moved < REST_MS;
    last = now;
    drawn = false;
    if (!moving) { frame = 0; apply(0); return; }
    frame = requestAnimationFrame(tick);
    if (level !== wanted) apply(wanted);
    else if (busy && gap < 500) judge(gap);
    lowest = Math.min(lowest, applied);
  }
  const onMove = () => { moved = performance.now(); if (!frame) { last = moved; drawn = false; frame = requestAnimationFrame(tick); } };
  const onRender = () => { drawn = true; };
  map.on("move", onMove);
  map.on("render", onRender);

  return {
    get lowest() { return lowest; }, // najnižší podiel plného rozlíšenia od posledného reset()
    reset() { wanted = 0; full = 0; decided = false; apply(0); lowest = 1; },
    stop() { map.off("move", onMove); map.off("render", onRender); cancelAnimationFrame(frame); frame = 0; apply(0); },
  };
}
