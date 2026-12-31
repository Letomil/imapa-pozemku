// Tlačidlo Späť v telefóne: zavrie vždy to, čo je navrchu (karta, menu, zameranie, panel záhradky), až na samotnej mape opustí appku.
// Každá otvorená vrstva má v histórii prehliadača jeden záznam { depth }. O zosúladenie sa stará len sync(): keď sa jedna vrstva
// zavrie a iná hneď otvorí, história sa nezmení, a po zavretí tlačidlom sa nadbytočný záznam odstráni.
const stack = [];
let leaving = false, planned = false, after = null; // after: čo sa má urobiť, keď vlastný krok späť dobehne
const depth = () => history.state?.depth || 0;
const steps = () => history.state?.steps || 0; // koľko záznamov je stránka nad mapou; 0 je mapa alebo stránka otvorená priamo adresou
function goBack(n, then = null) { leaving = true; after = then; history.go(-n); }

function sync() {
  planned = false;
  if (leaving) return; // vlastný krok späť ešte nedobehol, dorovná sa po ňom
  if (depth() > stack.length) goBack(depth() - stack.length);
  else while (depth() < stack.length) history.pushState({ depth: depth() + 1, steps: steps() }, "");
}
const plan = () => { if (!planned) { planned = true; queueMicrotask(sync); } };

window.addEventListener("popstate", () => {
  if (leaving) { leaving = false; const then = after; after = null; then?.(); }
  else while (stack.length > depth() && stack.at(-1).tryClose());
  plan(); // vrstva, ktorú si používateľ nechal, dostane záznam naspäť
});

// hide(): schová vrstvu. dirty(): je v nej niečo neuložené? Vtedy sa pred náhodným zavretím opýta otázkou ask.
export function createLayer(hide, { dirty = () => false, ask = "Zahodiť neuložené zmeny?" } = {}) {
  const layer = {
    dirty,
    get isOpen() { return stack.includes(layer); },
    open() { if (!layer.isOpen) { stack.push(layer); plan(); } },
    // Zrušiť a Uložiť zavrú hneď.
    close() { if (!layer.isOpen) return; stack.splice(stack.indexOf(layer), 1); hide(); plan(); },
    // Späť, krížik a klik inam sa pri neuloženej zmene opýtajú. Vráti, či je vrstva zavretá.
    tryClose() { if (layer.isOpen && dirty() && !confirm(ask)) return false; layer.close(); return true; },
  };
  return layer;
}

export const unsaved = () => stack.some((l) => l.dirty());
export function closeLayers() { while (stack.length) if (!stack.at(-1).tryClose()) return false; return true; }

// Prechod na stránku (#dom, #zahradka/<id>). Záznam zavretej vrstvy sa ním nahradí, aby po ňom neostal zvyšok.
export function goTo(hash, { replace = false } = {}) {
  if (leaving) { after = () => goTo(hash, { replace }); return; }
  if (!closeLayers() || location.hash === `#${hash}`) return;
  const instead = replace || depth() > 0, n = steps() + (instead ? depth() : 1);
  if (instead) location.replace(`#${hash}`); else location.hash = hash;
  history.replaceState({ steps: n }, "");
}

// Šípka ← na stránke: vráti sa v histórii na mapu, takže po stránke nič neostane. Ak sa stránka otvorila priamo adresou,
// nie je sa kam vrátiť a mapa ju nahradí.
export function goToMap() {
  if (leaving) { after = goToMap; return; }
  if (!location.hash || !closeLayers()) return;
  const n = steps() + depth();
  if (n) goBack(n, goToMap); else location.replace("#"); // po návrate overí, či je naozaj na mape
}

plan(); // po obnovení stránky vrstvy nie sú, záznamy po nich áno
