// Google Disk: prihlásenie (GIS token) a práca so súbormi. Podľa Rodokmeňovca.
import { CONFIG } from "./config.js";

const API = "https://www.googleapis.com/drive/v3";
const UP = "https://www.googleapis.com/upload/drive/v3";
let token = null, tokenExp = 0;

export class AuthError extends Error {}

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = res;
    s.onerror = () => rej(new Error("Google prihlásenie sa nenačítalo"));
    document.head.append(s);
  });
}

// Treba volať z kliknutia (otvára okno Google).
export async function signIn() {
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: CONFIG.scope,
      callback: (r) => {
        if (r.error) return reject(new AuthError(r.error));
        token = r.access_token;
        tokenExp = Date.now() + (r.expires_in - 60) * 1000;
        resolve();
      },
      error_callback: (e) => reject(new AuthError(e.type || "prihlásenie zrušené")),
    });
    client.requestAccessToken({ prompt: "" });
  });
}

export const signedIn = () => token && Date.now() < tokenExp;

async function api(url, opts = {}) {
  if (!signedIn()) throw new AuthError("Prihlásenie vypršalo");
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (r.status === 401) { token = null; throw new AuthError("Prihlásenie vypršalo"); }
  if (!r.ok) throw new Error(`Disk ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}
const qs = (o) => new URLSearchParams({ supportsAllDrives: "true", ...o }).toString();
const esc = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function list(q, fields = "id,name,mimeType,parents,createdTime", orderBy) {
  const out = [];
  let pageToken;
  do {
    const p = { q, fields: `nextPageToken,files(${fields})`, pageSize: "1000", includeItemsFromAllDrives: "true" };
    if (orderBy) p.orderBy = orderBy;
    if (pageToken) p.pageToken = pageToken;
    const j = await (await api(`${API}/files?${qs(p)}`)).json();
    out.push(...j.files);
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

export const me = async () => (await (await api(`${API}/about?fields=user(displayName,emailAddress)`)).json()).user;
export const meta = async (id, fields) => (await api(`${API}/files/${id}?${qs({ fields })}`)).json();
export const version = async (id) => Number((await meta(id, "version")).version);
export const readJson = async (id) => (await api(`${API}/files/${id}?${qs({ alt: "media" })}`)).json();

export async function writeJson(id, data) {
  const r = await api(`${UP}/files/${id}?${qs({ uploadType: "media", fields: "id,version" })}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data, null, 1),
  });
  return Number((await r.json()).version);
}

// Vytvorí súbor aj s obsahom naraz, aby po výpadku neostal prázdny.
export async function createJson(name, parent, data) {
  const b = `imapa${crypto.randomUUID()}`;
  const part = (json) => `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n`;
  const r = await api(`${UP}/files?${qs({ uploadType: "multipart", fields: "id,version" })}`, {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${b}` },
    body: `${part(JSON.stringify({ name, parents: [parent], mimeType: "application/json" }))}${part(JSON.stringify(data, null, 1))}--${b}--`,
  });
  const f = await r.json();
  return { id: f.id, version: Number(f.version) };
}

export async function copy(id, name, parent) {
  const r = await api(`${API}/files/${id}/copy?${qs({ fields: "id" })}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, parents: [parent] }),
  });
  return (await r.json()).id;
}

export async function createFolder(name, parent) {
  const r = await api(`${API}/files?${qs({ fields: "id" })}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, parents: [parent], mimeType: "application/vnd.google-apps.folder" }),
  });
  return (await r.json()).id;
}

export const trash = (id) => api(`${API}/files/${id}?${qs({})}`, {
  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }),
});

export const child = async (parent, name) =>
  (await list(`'${parent}' in parents and name='${esc(name)}' and trashed=false`))[0];

// Zdroj dát na Disku: nájde garden.json a cesty (podklady/...) rieši relatívne k jeho priečinku.
export class DriveSource {
  key = "drive";

  async open() {
    this.user = (await me()).displayName;
    const files = await list(`name='${CONFIG.gardenFile}' and trashed=false`);
    if (!files.length) throw new Error(`Na Disku som nenašiel ${CONFIG.gardenFile}. Je priečinok ${CONFIG.folderName} zdieľaný s týmto účtom?`);
    let pick = files[0];
    if (files.length > 1) {
      for (const f of files) {
        const parent = f.parents?.[0] && (await meta(f.parents[0], "name")).name;
        if (parent === CONFIG.folderName) { pick = f; break; }
      }
    }
    this.fileId = pick.id;
    this.folderId = pick.parents[0];
    this.paths = new Map();
  }

  async resolve(path) {
    if (this.paths.has(path)) return this.paths.get(path);
    let id = this.folderId;
    for (const seg of path.split("/")) {
      const f = await child(id, seg);
      if (!f) throw new Error(`Na Disku chýba ${path}`);
      id = f.id;
    }
    this.paths.set(path, id);
    return id;
  }

  async loadJson(path) { return readJson(await this.resolve(path)); }
  async loadBinary(path) { return (await api(`${API}/files/${await this.resolve(path)}?${qs({ alt: "media" })}`)).arrayBuffer(); }

  // Verzia sa číta pred obsahom: ak medzitým niekto zapíše, ďalšie uloženie to zistí a zlúči.
  async loadGarden() {
    const v = await version(this.fileId);
    return { data: await readJson(this.fileId), version: v };
  }

  remoteVersion() { return version(this.fileId); }

  async saveGarden(data) {
    await this.backup(this.fileId, "garden", "lastBackup").catch((e) => console.warn("Záloha zlyhala", e));
    return writeJson(this.fileId, data);
  }

  // Najviac raz za hodinu skopíruje súbor do zaloha/, z každého druhu drží posledných N.
  async backup(fileId, prefix, key) {
    const last = Number(localStorage.getItem(key) || 0);
    if (Date.now() - last < CONFIG.backupEveryMin * 60e3) return;
    let dir = await child(this.folderId, CONFIG.backupFolder);
    const dirId = dir ? dir.id : await createFolder(CONFIG.backupFolder, this.folderId);
    const stamp = new Date().toISOString().slice(0, 16).replace(":", "-");
    await copy(fileId, `${prefix}-${stamp}.json`, dirId);
    localStorage.setItem(key, String(Date.now()));
    const old = (await list(`'${dirId}' in parents and trashed=false`, "id,name,createdTime", "createdTime desc")).filter((f) => f.name.startsWith(`${prefix}-`));
    for (const f of old.slice(CONFIG.backupKeep)) await trash(f.id);
  }
}

// Ďalší súbor vedľa garden.json. Vznikne až pri prvom uložení, dovtedy platí predvolený obsah (verzia 0).
export class DriveFile {
  constructor(drive, name, empty) {
    Object.assign(this, { drive, name, empty });
    this.prefix = name.replace(/\.json$/, "");
    this.key = `drive-${this.prefix}`;
  }
  get user() { return this.drive.user; }

  // Pri dvoch súboroch s rovnakým menom platí pre všetkých ten najstarší.
  async find() {
    if (!this.fileId) {
      const q = `'${this.drive.folderId}' in parents and name='${esc(this.name)}' and trashed=false`;
      this.fileId = (await list(q, "id,createdTime", "createdTime"))[0]?.id;
    }
    return this.fileId;
  }

  async loadGarden() {
    if (!(await this.find())) return { data: this.empty(), version: 0 };
    const v = await version(this.fileId);
    return { data: await readJson(this.fileId), version: v };
  }

  async remoteVersion() { return (await this.find()) ? version(this.fileId) : 0; }

  async saveGarden(data) {
    if (this.fileId) {
      await this.drive.backup(this.fileId, this.prefix, `lastBackup-${this.prefix}`).catch((e) => console.warn("Záloha zlyhala", e));
      return writeJson(this.fileId, data);
    }
    const made = await createJson(this.name, this.drive.folderId, data);
    if ((await this.find()) !== made.id) {
      await trash(made.id);
      throw new Error("Súbor práve založil druhý telefón"); // ďalší pokus zmeny zlúči
    }
    return made.version;
  }
}
