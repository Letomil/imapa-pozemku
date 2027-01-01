# iMapa pozemku

Webová appka (PWA) s mapou záhrady a denníkom ku každej rastline. Beží na GitHub Pages, dáta a fotky sú na zdieľanom Google Disku za prihlásením cez Google.

Repozitár obsahuje len kód. Údaje o konkrétnom pozemku (hranice, model domu, ortofotá, `garden.json`) sa sem neukladajú.

## Appka

`index.html` a `app/` (bez zostavovania, knižnice MapLibre a proj4 z CDN). Po prihlásení cez Google nájde na Disku `garden.json` a podklady k nemu. Úpravy sa najprv uložia v telefóne a potom sa zapíšu na Disk. Keď medzitým zapísal niekto iný, appka jeho verziu najprv načíta a vloží do nej len vlastné zmenené záznamy (novšia úprava záznamu vyhrá). Raz za hodinu sa robí záloha do `zaloha/` (posledných 60).

Klik na dom alebo tlačidlo „Dom“ otvorí stránku domu so sledovanými veličinami (elektrina, plyn, soľ a ďalšie, ktoré si používateľ pridá). Pri merači sa zapisuje stav a spotreba sa dopočíta, pri dávke pridané množstvo. K meraču sa dá zapísať aj faktúra (obdobie, suma, konečný stav). Grafy ukážu spotrebu, náklady a cenu po obdobiach faktúr a spotrebu po mesiacoch; bežiace obdobie a dopočítané mesiace sú označené ako odhad.

Klik na záhradku alebo fóliovník (objekty typu `zahon` a `foliovnik`) otvorí ich plán, tlačidlo „Záhradka“ pri viacerých plánoch ponúkne výber. Ťuknutím alebo ťahaním sa vyberú políčka a rastliny, jedným zápisom sa dá zasadiť, zozbierať, okopať či pridať poznámka pre celý výber. Zápis ide k zvolenému dňu. V 3D pohľade sa rastliny kreslia podľa zápisov aj s odhadom rastu. Plodiny si pridáva používateľ, sú v dátach, nie v kóde.

Skúška bez Disku: `node tools/serve.mjs` a otvoriť `http://localhost:8080/?demo`, číta z lokálneho `data/` a ukladá do prehliadača.

## Dáta

Na zdieľanom Disku: `garden.json` (mapa: miesto, druhy, referenčné body, merania, objekty, rastliny), `log/RRRR.json` (denník po rokoch), `dom.json` (veličiny, odpočty a faktúry domu, vznikne pri prvom zápise), `zahradky.json` (plodiny, výsadby a zápisy záhradiek), `photos/` a `podklady/`. Schéma je v [`schema/`](schema/), kontrola: `node tools/validate.mjs garden.json log/2026.json dom.json zahradky.json`.

## Nástroje (`tools/`)

Skripty pre Node.js na prípravu podkladov. Inštalácia: `cd tools && npm install`.

| Skript | Čo robí |
| --- | --- |
| `step_info.mjs <subor.stp>` | Vypíše telesá zo STEP a ich rozmery v mm |
| `step_tree.mjs <subor.stp>` | Vypíše strom zostavy STEP |
| `step_footprint.mjs <subor.stp> <vystup.svg>` | Pôdorys telies ako SVG |
| `fit_house.mjs` | Osadí model domu do S-JTSK podľa rohov strechy z ortofota, zapíše `data/georef.json` |
| `overlay_check.mjs` | Kontrolný náhľad: ortofoto, hranice KN a osadený model |
| `step_to_gltf.mjs` | Prevod modelu domu zo STEP na `house_step.glb` a `house_step_footprint.geojson` (podklad pre `house_roofs.mjs`) |
| `house_roofs.mjs` | Z mračna bodov a `data/house_roofs.json` pripraví dom s rovnými strechami `house.glb` (3D) a `house_footprint.geojson` (2D pôdorys, dvor zvlášť) a vypíše odchýlku od skenu |
| `sample_dmr.mjs [krok] [buffer]` | Výšky terénu DMR 6.0 v mriežke nad pozemkom cez službu ZBGIS |
| `laz_extract.mjs <priecinok> [buffer]` | Z LAZ súborov LLS vyberie body nad pozemkom |
| `tree_detect.mjs [min_vyska] [okno]` | Kandidáti na stromy z mračna bodov (výška porastu, vrcholy, koruny) |
| `render_trees.mjs [od] [do]` | Kontrolný obrázok úseku pozemku: ortofoto, hranice a kandidáti |
| `init_garden.mjs` | Prvý `garden.json` z podkladov fázy 0 (prepisuje, len raz) |
| `home_calc.test.mjs` | Testy výpočtu spotreby, rokov, mesiacov a faktúr: `node --test tools/home_calc.test.mjs` |
| `bed_feature.mjs [--demo]` | Pripraví záznam záhradky z modelu domu do `data/zahon.json`; s `--demo` ho vloží do lokálneho `data/garden.json` |
| `beds_calc.test.mjs` | Testy záhradiek (mriežka, výber, rast): `node --test tools/beds_calc.test.mjs` |
| `validate.mjs [garden.json] [log...] [dom.json] [zahradky.json]` | Kontrola voči schéme a odkazov medzi záznamami |
| `remote_zip.mjs list\|get` | Výpis a rozbalenie jedného súboru z veľkého ZIP na serveri bez stiahnutia celého archívu |

Súradnice pozemku čítajú skripty z `data/site.local.json`, ktorý v repozitári nie je.

## Zdroje dát

Ortofoto, terén a hranice parciel: © ÚGKK SR, licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
