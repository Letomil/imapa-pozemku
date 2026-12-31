// Tlačidlo Späť v telefóne: zavrie vždy to, čo je navrchu (karta, menu, zameranie, panel záhradky), až na samotnej mape opustí appku.
// Každá otvorená vrstva má v histórii prehliadača jeden záznam { depth }. O zosúladenie sa stará len sync(): keď sa jedna vrstva
// zavrie a iná hneď otvorí, história sa nezmení, a po zavretí tlačidlom sa nadbytočný záznam odstráni.
const stack = [];
let leaving = false, planned = false;
const depth = () => history.state?.depth || 0;

function sync() {
  planned = false;
  if (leaving) return; // vlastný krok späť ešte nedobehol, dorovná sa po ňom
  if (depth() > stack.length) { leaving = true; history.go(stack.length - depth()); }
  else while (depth() < stack.length) history.pushState({ depth: depth() + 1 }, "");
}
const plan = () => { if (!planned) { planned = true; queueMicrotask(sync); } };

window.addEventListener("popstate", () => {
  if (leaving) leaving = false;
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

// Prechod na stránku (#dom, #zahradka/<id>) alebo na mapu. Záznam zavretej vrstvy sa ním nahradí, aby po ňom neostal zvyšok.
export function goTo(hash, { replace = false } = {}) {
  if (location.hash === (hash && `#${hash}`)) return closeLayers();
  if (!closeLayers()) return false;
  if (replace || depth()) location.replace(`#${hash}`); else location.hash = hash;
  return true;
}

plan(); // po obnovení stránky vrstvy nie sú, záznamy po nich áno
