// Ukážkový zdroj pre vývoj na localhoste (?demo): číta ./data/, ukladá do localStorage prehliadača.
const KEY = "demo-garden";

export class LocalSource {
  key = "demo";
  user = "Demo";

  async open() {}

  async loadJson(path) {
    const name = path.split("/").pop();
    for (const p of [`data/${path}`, `data/${name}`, `data/raw/${name}`]) {
      const r = await fetch(p);
      if (r.ok) return r.json();
    }
    throw new Error(`Chýba ${path}`);
  }

  async loadGarden() {
    const saved = localStorage.getItem(KEY);
    if (saved) { const s = JSON.parse(saved); this.v = s.version; return { data: s.data, version: s.version }; }
    this.v = 1;
    return { data: await this.loadJson("garden.json"), version: 1 };
  }

  async remoteVersion() { return this.v; }

  async saveGarden(data) {
    await new Promise((r) => setTimeout(r, 300));
    this.v += 1;
    localStorage.setItem(KEY, JSON.stringify({ data, version: this.v }));
    return this.v;
  }
}
