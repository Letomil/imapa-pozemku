# iMapa pozemku

Webová appka (PWA) s mapou záhrady a denníkom ku každej rastline. Kód je na GitHub Pages, dáta a fotky na zdieľanom Google Disku za prihlásením. Podrobnosti sú v `README.md`.

## Spustenie a skúšanie
- `node tools/serve.mjs`, potom `http://localhost:8080/?demo` (číta lokálne `data/`, ukladá len do prehliadača). V `.claude/launch.json` je to konfigurácia `imapa`.
- Skúšaj na šírke mobilu, cieľom je Android a Chrome. Po skúške zmaž testovacie záznamy z prehliadača.
- Kontrola dát: `node tools/validate.mjs <garden.json> [log...]` (predtým `cd tools && npm install`).
- Testy výpočtu spotreby: `node --test tools/home_calc.test.mjs`. Výpočet polohy (`app/survey.js`) testy zatiaľ nemá.
- Prihlásenie a zápis na Disk sa v ukážke overiť nedajú, len na zverejnenej stránke s účtom používateľa.

## Pravidlá
- **Repozitár je verejný.** Nepatria doň súradnice, čísla parciel, model domu, ortofotá, mená, e-maily ani kľúče. Také údaje sú v `data/` a na Disku, `.gitignore` ich vynecháva. Pred commitom to over.
- Commit a push len po výslovnom súhlase. Push do `main` hneď zverejní appku.
- `garden.json` a `dom.json` na Disku sú živé dáta rodiny: neprepisuj ich priamo. `tools/init_garden.mjs` vytvára `garden.json` nanovo, už ho nespúšťaj.
- Bez frameworku, zostavovania a backendu. Pri zmene architektúry najprv predlož možnosti s kompromismi.

## Dáta
- Súradnice sú v S-JTSK (EPSG:5514) v metroch, výšky v Bpv, na zobrazenie sa prepočítavajú.
- Nič sa nemaže: záznam dostane stav, dátum konca alebo `voided`. Surové merania sa ukladajú tiež.
- Každý záznam má UUID a `updatedAt`, pri zlučovaní vyhrá novšia úprava.
- Zmena schémy v `schema/` potrebuje súhlas. Ak nie je spätne kompatibilná, zvýš verziu a pridaj migráciu.

## Plán
Kroky a ich stav sú v `~/.claude/velin/plany/imapapozemku.md` (mimo repozitára). Značku, poznámku a dátum „Aktualizované“ mení len hlavná session po kontrole výsledku. Kódy krokov sa nemenia.
