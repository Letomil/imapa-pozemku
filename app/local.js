// Ukážkový zdroj pre vývoj na localhoste (?demo): číta ./data/, ukladá do localStorage prehliadača.
const KEY = "demo-garden";

export class LocalSource {
  key = "demo";
  user = "Demo";

  async open() {}

  async loadJson(path) { return (await this.find(path)).json(); }
  async loadBinary(path) { return (await this.find(path)).arrayBuffer(); }

  async find(path) {
    const name = path.split("/").pop();
    for (const p of [`data/${path}`, `data/${name}`, `data/raw/${name}`]) {
      const r = await fetch(p);
      if (r.ok) return r;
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

// Ďalší súbor v ukážke (napr. dom.json), ukladá sa len do prehliadača. seed: na začiatku skúsi načítať data/<name>.
export class LocalFile {
  user = "Demo";
  constructor(name, empty, seed = false) { this.key = `demo-${name.replace(/\.json$/, "")}`; Object.assign(this, { name, empty, seed }); }
  read() { return JSON.parse(localStorage.getItem(this.key) || "null"); }
  async loadGarden() {
    const saved = this.read(), r = !saved && this.seed && await fetch(`data/${this.name}`);
    return saved || { data: r?.ok ? await r.json() : this.empty(), version: 0 };
  }
  async remoteVersion() { return this.read()?.version || 0; }
  async saveGarden(data) {
    await new Promise((r) => setTimeout(r, 300));
    const version = (this.read()?.version || 0) + 1;
    localStorage.setItem(this.key, JSON.stringify({ data, version }));
    return version;
  }
}
