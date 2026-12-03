// Prevod S-JTSK (EPSG:5514) ↔ WGS84 pre mapu. proj4 je globálny (UMD z CDN).
import { CONFIG } from "./config.js";

proj4.defs("EPSG:5514", "+proj=krovak +lat_0=49.5 +lon_0=24.8333333333333 +alpha=30.2881397527778 +k=0.9999 " +
  "+x_0=0 +y_0=0 +ellps=bessel +towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0 +units=m +no_defs");
const tr = proj4("EPSG:5514", "WGS84");
const { dLon, dLat } = CONFIG.wgsShift;

export const toLngLat = ([x, y]) => { const [lon, lat] = tr.forward([x, y]); return [lon + dLon, lat + dLat]; };
export const toSJTSK = ([lon, lat]) => tr.inverse([lon - dLon, lat - dLat]);

// Rekurzívne prevedie súradnice GeoJSON geometrie.
export const geomToLngLat = (g) => {
  const conv = (c) => (typeof c[0] === "number" ? toLngLat(c) : c.map(conv));
  return { type: g.type, coordinates: conv(g.coordinates) };
};
export const fcToLngLat = (fc) => ({ ...fc, features: fc.features.map((f) => ({ ...f, geometry: geomToLngLat(f.geometry) })) });

// Kruh s polomerom r metrov okolo bodu v S-JTSK, ako polygón v WGS84.
export const circle = (x, y, r, n = 28) => {
  const ring = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; ring.push(toLngLat([x + r * Math.cos(a), y + r * Math.sin(a)])); }
  return { type: "Polygon", coordinates: [ring] };
};
