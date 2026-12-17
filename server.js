/* Suivi des projets · Pôle retraite — serveur Node.js sans dépendance externe.
   - Base SQLite intégrée à Node (node:sqlite) stockée dans DATA_DIR (volume Railway)
   - Accès par lien personnel (/acces/<jeton>), session par cookie signé
   - Pièces jointes stockées dans DATA_DIR/files
   - Brief quotidien envoyé sur Slack (webhook entrant) du lundi au vendredi à BRIEF_TIME, heure de Genève */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const Suivi = require('./public/brief.js');
const Demarches = require('./public/demarches.js');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SECRET = process.env.SESSION_SECRET || '';
const TZ = 'Europe/Zurich';
const BRIEF_TIME = process.env.BRIEF_TIME || '07:30';
const BRIEF_DAYS = (process.env.BRIEF_DAYS || '1,2,3,4,5').split(',').map(Number); // 1 = lundi
const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL || '';
const APP_URL = process.env.APP_URL || '';
const MAX_UPLOAD = Number(process.env.MAX_UPLOAD_MB || 20) * 1024 * 1024;
const SESSION_DAYS = 14;

if (!SECRET || SECRET.length < 32) {
  console.error('SESSION_SECRET manquant ou trop court (32 caractères minimum). Arrêt.');
  process.exit(1);
}
fs.mkdirSync(FILES_DIR, { recursive: true });

/* ---------- Base de données ---------- */
const db = new DatabaseSync(path.join(DATA_DIR, 'suivi.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','membre','invite')),
    pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL, updated_by TEXT);
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT, size INTEGER,
    uploaded_by TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, action TEXT NOT NULL, detail TEXT);
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
`);
const userCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
if (!userCols.includes('token')) db.exec('ALTER TABLE users ADD COLUMN token TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_token ON users(token)');
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomBytes(9).toString('base64url');
const log = (userId, action, detail) =>
  db.prepare('INSERT INTO journal (at,user_id,action,detail) VALUES (?,?,?,?)').run(nowIso(), userId || null, action, detail || null);

/* ---------- Liens d'accès et sessions ---------- */
function newAccessToken() { return crypto.randomBytes(24).toString('base64url'); }
const linkPath = token => '/acces/' + token;
function publicLink(token) {
  const base = String(APP_URL || '').replace(/\/$/, '');
  return (base || '') + linkPath(token);
}
function stampOf(token) { return crypto.createHash('sha256').update(String(token)).digest('base64url').slice(0, 12); }
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function makeSession(user) {
  const body = user.id + '.' + (Date.now() + SESSION_DAYS * 864e5) + '.' + stampOf(user.token);
  return body + '.' + sign(body);
}
function readSession(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 4) return null;
  const body = parts.slice(0, 3).join('.');
  const good = sign(body);
  if (good.length !== parts[3].length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(parts[3]))) return null;
  if (Number(parts[1]) < Date.now()) return null;
  return { id: parts[0], stamp: parts[2] };
}
function sameStamp(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
function currentUser(req) {
  const s = readSession(cookies(req).suivi_session);
  if (!s) return null;
  const u = db.prepare('SELECT id,name,role,active,token FROM users WHERE id=?').get(s.id);
  if (!u || !u.active || !u.token || !sameStamp(stampOf(u.token), s.stamp)) return null;
  return { id: u.id, name: u.name, role: u.role, active: u.active };
}
const secureCookie = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '');
const sessionCookie = (value, maxAge) => `suivi_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureCookie()}`;
const SERVICE_CODE = String(process.env.CODE_SERVICE || '').trim();
const gateOn = SERVICE_CODE.length >= 8;
const normCode = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
function sameText(a, b) {
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
}
function gateMark() { return crypto.createHash('sha256').update(normCode(SERVICE_CODE)).digest('base64url').slice(0, 16); }
function makeGate() {
  const body = 'g.' + (Date.now() + 30 * 864e5) + '.' + gateMark();
  return body + '.' + sign(body);
}
function gateOk(req) {
  if (!gateOn) return true;
  const parts = String(cookies(req).suivi_porte || '').split('.');
  if (parts.length !== 4) return false;
  const body = parts.slice(0, 3).join('.');
  const good = sign(body);
  const sig = Buffer.from(parts[3]);
  const exp = Buffer.from(good);
  if (sig.length !== exp.length || !crypto.timingSafeEqual(exp, sig)) return false;
  if (Number(parts[1]) < Date.now()) return false;
  return parts[0] === 'g' && sameText(parts[2], gateMark());
}
function codeMatches(raw) {
  if (!gateOn) return true;
  return sameText(normCode(raw), normCode(SERVICE_CODE));
}
const porteCookie = (value, maxAge) => `suivi_porte=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureCookie()}`;
function grant(person) {
  const list = [sessionCookie(makeSession(person), SESSION_DAYS * 86400)];
  if (gateOn) list.push(porteCookie(makeGate(), 30 * 86400));
  return list;
}
function admitted(req) { return gateOk(req) ? currentUser(req) : null; }
function extractToken(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/acces\/([A-Za-z0-9_-]{20,80})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,80}$/.test(s) ? s : '';
}
function userByToken(token) {
  const probe = String(token || '');
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(probe)) return null;
  const want = Buffer.from(probe);
  let found = null;
  for (const row of db.prepare("SELECT * FROM users WHERE token IS NOT NULL AND token != ''").all()) {
    const got = Buffer.from(String(row.token));
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) found = row;
  }
  return found;
}
function insertUser(name, role, token) {
  const id = uid();
  db.prepare('INSERT INTO users (id,email,name,role,pass,created_at,token) VALUES (?,?,?,?,?,?,?)')
    .run(id, 'lien-' + id + '@acces.local', name, role, 'lien', nowIso(), token);
  return db.prepare('SELECT id,name,role,active,token FROM users WHERE id=?').get(id);
}

/* Premier administrateur : lien généré, ou repris de ADMIN_LINK_TOKEN au premier démarrage. */
for (const row of db.prepare("SELECT id FROM users WHERE token IS NULL OR token=''").all()) {
  db.prepare('UPDATE users SET token=? WHERE id=?').run(newAccessToken(), row.id);
}
if (!db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
  const fromEnv = extractToken(process.env.ADMIN_LINK_TOKEN || '');
  const token = fromEnv || newAccessToken();
  const name = process.env.ADMIN_NAME || 'Administrateur';
  insertUser(name, 'admin', token);
  console.log('LIEN_ADMINISTRATEUR ' + publicLink(token));
}

/* Projet « Classeur démarches » au premier démarrage, à partir de l'état du 7 décembre 2026. */
function seedClasseur() {
  if (db.prepare("SELECT v FROM meta WHERE k='seed_classeur'").get()) return;
  if (db.prepare('SELECT COUNT(*) AS n FROM projects').get().n) {
    db.prepare("INSERT INTO meta (k,v) VALUES ('seed_classeur','1')").run();
    return;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'classeur.json'), 'utf8'));
    const data = Demarches.projetSeed(raw);
    const admin = db.prepare("SELECT name FROM users WHERE role='admin' ORDER BY created_at LIMIT 1").get();
    if (admin && admin.name) data.resp = admin.name;
    const id = 'classeur-demarches';
    db.prepare('INSERT INTO projects (id,data,rev,updated_at,updated_by) VALUES (?,?,1,?,?)').run(id, JSON.stringify(data), nowIso(), null);
    log(null, 'projet_cree', data.titre);
    db.prepare("INSERT INTO meta (k,v) VALUES ('seed_classeur','1')").run();
    console.log('Projet initial créé : Classeur démarches (reprise 1, 7 décembre 2026).');
  } catch (e) {
    console.error('Projet initial non créé :', e.message);
  }
}
seedClasseur();

/* Le prénom affiché était « Thib ». On le remplace une fois dans les comptes et les projets déjà enregistrés. */
if (!db.prepare("SELECT v FROM meta WHERE k='rename_thibaud'").get()) {
  const rename = s => String(s).replace(/Thib(?!aud)/g, 'Thibaud');
  for (const row of db.prepare('SELECT id, name FROM users').all()) {
    const name = rename(row.name);
    if (name !== row.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, row.id);
  }
  for (const row of db.prepare('SELECT id, data FROM projects').all()) {
    const data = rename(row.data);
    if (data !== row.data) db.prepare('UPDATE projects SET data=? WHERE id=?').run(data, row.id);
  }
  for (const row of db.prepare('SELECT id, detail FROM journal').all()) {
    const detail = rename(row.detail || '');
    if (detail !== (row.detail || '')) db.prepare('UPDATE journal SET detail=? WHERE id=?').run(detail, row.id);
  }
  db.prepare("INSERT INTO meta (k,v) VALUES ('rename_thibaud','1')").run();
}

/* ---------- Projets et droits ---------- */
const parseP = row => Object.assign(JSON.parse(row.data), { id: row.id, rev: row.rev, updatedAt: row.updated_at });
function visibleProjects(u) {
  const all = db.prepare('SELECT * FROM projects').all().map(parseP);
  if (u.role !== 'invite') return all;
  return all.filter(p => (p.acces || []).includes(u.id));
}
function canSee(u, p) { return u.role !== 'invite' || (p.acces || []).includes(u.id); }
function getProject(id) { const r = db.prepare('SELECT * FROM projects WHERE id=?').get(id); return r ? parseP(r) : null; }

/* Nettoyage d'un projet reçu du navigateur : seuls les champs attendus, types contrôlés. */
const str = (v, max) => String(v == null ? '' : v).slice(0, max || 500);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
function cleanProject(b, u, prev) {
  const p = {
    titre: str(b.titre, 200) || 'Sans titre',
    desc: str(b.desc, 5000),
    resp: str(b.resp, 120),
    membres: (Array.isArray(b.membres) ? b.membres : []).map(x => str(x, 120)).filter(Boolean).slice(0, 30),
    fin: isDate(b.fin) ? b.fin : '',
    couleur: Number.isInteger(b.couleur) ? b.couleur % 12 : 0,
    services: Suivi.SERVICES.map(s => s.id).filter(id => Array.isArray(b.services) && b.services.map(x => str(x, 40)).includes(id)),
    serviceAutre: '',
    archive: !!b.archive,
    attendus: (Array.isArray(b.attendus) ? b.attendus : []).slice(0, 100).map(a => ({ t: str(a.t, 500), ok: !!a.ok })),
    etapes: (Array.isArray(b.etapes) ? b.etapes : []).slice(0, 200).filter(e => isDate(e.d)).map(e => ({
      id: str(e.id, 40) || uid(), t: str(e.t, 300), d: e.d, ok: !!e.ok, doneAt: isDate(e.doneAt) ? e.doneAt : ''
    })),
    reunions: (Array.isArray(b.reunions) ? b.reunions : []).slice(0, 300).map(r => ({
      id: str(r.id, 40) || uid(), d: isDate(r.d) ? r.d : '', titre: str(r.titre, 200), part: str(r.part, 500),
      notes: str(r.notes, 20000), resume: str(r.resume, 5000),
      captures: (Array.isArray(r.captures) ? r.captures : []).slice(0, 20).map(c => ({ id: str(c.id, 40), n: str(c.n, 180) })).filter(c => c.id)
    })),
    pj: prev ? prev.pj || [] : []
  };
  p.serviceAutre = p.services.includes('autre') ? str(b.serviceAutre, 80).trim() : '';
  if (b.tableau && typeof b.tableau === 'object') {
    const tableau = Demarches.cleanTableau(b.tableau);
    if (tableau && JSON.stringify(tableau).length <= 1500000) p.tableau = tableau;
    else if (prev && prev.tableau) p.tableau = prev.tableau;
  } else if (prev && prev.tableau) p.tableau = prev.tableau;
  // Seul un administrateur décide quels invités voient le projet.
  p.acces = u.role === 'admin' ? (Array.isArray(b.acces) ? b.acces.map(x => str(x, 40)) : []) : prev ? prev.acces || [] : [];
  return p;
}

/* ---------- Dates à Genève ---------- */
function zurichNow() {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
  const o = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  const wd = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[o.weekday];
  return { date: `${o.year}-${o.month}-${o.day}`, time: `${o.hour === '24' ? '00' : o.hour}:${o.minute}`, weekday: wd };
}

/* ---------- Brief Slack ---------- */
async function sendBrief(trigger) {
  if (!SLACK_WEBHOOK_URL) throw new Error('SLACK_WEBHOOK_URL non configurée');
  const all = db.prepare('SELECT * FROM projects').all().map(parseP);
  const text = Suivi.buildBrief(all, zurichNow().date, { url: APP_URL });
  const res = await fetch(SLACK_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error('Slack a répondu ' + res.status + ' ' + (await res.text()).slice(0, 200));
  log(null, 'brief_envoye', trigger);
  return text;
}
let briefRunning = false;
setInterval(async () => {
  const z = zurichNow();
  if (!SLACK_WEBHOOK_URL || briefRunning || !BRIEF_DAYS.includes(z.weekday) || z.time < BRIEF_TIME) return;
  const last = (db.prepare("SELECT v FROM meta WHERE k='brief_last'").get() || {}).v;
  if (last === z.date) return; // déjà envoyé aujourd'hui (rattrape aussi un redémarrage après 7h30)
  briefRunning = true;
  try {
    await sendBrief('automatique');
    db.prepare("INSERT INTO meta (k,v) VALUES ('brief_last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(z.date);
    console.log('Brief Slack envoyé', z.date, z.time);
  } catch (e) { console.error('Échec du brief Slack :', e.message); }
  finally { briefRunning = false; }
}, 30000);

/* ---------- Lecture Slack : une clé, seulement la synthèse ---------- */
function digestCle(raw) { return crypto.createHash('sha256').update(String(raw || '')).digest(); }
function cleLectureOk(raw) {
  const row = db.prepare("SELECT v FROM meta WHERE k='synthese_cle'").get();
  const given = digestCle(String(raw || '').slice(0, 200));
  let stored = row ? Buffer.from(String(row.v), 'base64url') : digestCle('aucune');
  if (stored.length !== given.length) stored = digestCle('aucune');
  const same = crypto.timingSafeEqual(given, stored);
  return !!(row && raw && String(raw).length >= 20 && String(raw).length <= 200 && same);
}
function syntheseAttempt(ip) {
  const t = syntheseTries.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
  return t;
}
function noteSyntheseFail(ip, t) {
  t.n++; syntheseTries.set(ip, t);
  if (syntheseTries.size > 2000) syntheseTries.delete(syntheseTries.keys().next().value);
}
function nouvelleCleLecture() {
  const cle = crypto.randomBytes(32).toString('base64url');
  const at = nowIso();
  db.prepare("INSERT INTO meta (k,v) VALUES ('synthese_cle',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(digestCle(cle).toString('base64url'));
  db.prepare("INSERT INTO meta (k,v) VALUES ('synthese_cle_at',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(at);
  return { cle, at };
}
function urlLecture(req, cle) {
  const configured = String(APP_URL || '').replace(/\/$/, '');
  let base = configured;
  if (!base) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const scheme = proto === 'http' || proto === 'https' ? proto : (req.socket && req.socket.encrypted ? 'https' : 'http');
    if (host && !/[\s/\\]/.test(host)) base = scheme + '://' + host;
  }
  return (base || '') + '/api/synthese?cle=' + cle;
}
function pageLecture(texte) {
  const body = String(texte).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow, noarchive"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Synthèse des projets</title><style>body{margin:0;background:#F5F7FA;color:#2B2F45;font:16px/1.45 Calibri,"Segoe UI",Arial,sans-serif}main{max-width:42rem;margin:0 auto;padding:28px 18px}h1{font-family:Cambria,Georgia,serif;font-weight:400;color:#242956;font-size:28px;margin:0 0 12px}pre{white-space:pre-wrap;font:inherit;margin:0}</style></head><body><main><h1>Synthèse des projets</h1><pre>${body}</pre></main></body></html>`;
}
async function lectureSlack(req, res, url) {
  const ip = clientIp(req);
  const t = syntheseAttempt(ip);
  if (t.n >= 8) return send(res, 429, 'Trop de tentatives, réessayez dans 15 minutes.');
  const header = String(req.headers.authorization || '');
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const cle = url.searchParams.get('cle') || bearer;
  if (!cleLectureOk(cle)) {
    noteSyntheseFail(ip, t);
    await failWait();
    return send(res, 401, 'Clé refusée');
  }
  syntheseTries.delete(ip);
  const doc = Suivi.syntheseLecture(db.prepare('SELECT * FROM projects').all().map(parseP), zurichNow().date);
  const format = url.searchParams.get('format') || '';
  const accept = String(req.headers.accept || '');
  if (format === 'json' || (accept.includes('application/json') && !accept.includes('text/html') && format !== 'texte' && format !== 'html')) {
    return send(res, 200, doc);
  }
  const texte = Suivi.lectureTexte(doc);
  if (format === 'html' || (format !== 'texte' && accept.includes('text/html'))) return html(res, 200, pageLecture(texte));
  return send(res, 200, texte, { 'Content-Type': 'text/plain; charset=utf-8' });
}

/* ---------- HTTP ---------- */
const send = (res, code, body, headers) => {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, Object.assign({
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive'
  }, SECURITY_HEADERS, headers));
  res.end(isObj ? JSON.stringify(body) : body);
};
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('Fichier trop volumineux'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function json(req) { const b = await readBody(req, 2 * 1024 * 1024); try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('JSON invalide'), { code: 400 }); } }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const loginTries = new Map(); // limite simple des tentatives de connexion par IP
const syntheseTries = new Map(); // mauvaises clés de lecture, séparées de la connexion
let globalFails = { n: 0, at: Date.now() };
function lockedOut() {
  if (Date.now() - globalFails.at > 15 * 60e3) globalFails = { n: 0, at: Date.now() };
  return globalFails.n >= 40;
}
function noteGlobal() {
  if (Date.now() - globalFails.at > 15 * 60e3) globalFails = { n: 0, at: Date.now() };
  globalFails.n++;
}
const failWait = () => new Promise(r => setTimeout(r, 350));
const PUBLIC_ASSETS = new Set(['/logo-planifique-blanc.png', '/logo-planifique-marine.png']);
function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return (fwd.length ? fwd[fwd.length - 1] : String(req.socket.remoteAddress || '')).slice(0, 80);
}
function attempt(ip) {
  const t = loginTries.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
  return t;
}
function noteFail(ip, t) {
  t.n++; loginTries.set(ip, t);
  if (loginTries.size > 2000) loginTries.delete(loginTries.keys().next().value);
}
function publicFile(urlPath) {
  if (urlPath.includes('\0') || path.extname(urlPath) === '.json') return null;
  const rel = path.normalize(urlPath).replace(/^[/\\]+/, '');
  const f = path.normalize(path.join(PUBLIC_DIR, rel));
  const root = PUBLIC_DIR.endsWith(path.sep) ? PUBLIC_DIR : PUBLIC_DIR + path.sep;
  if (f !== PUBLIC_DIR && !f.startsWith(root)) return null;
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return null;
  return f;
}
const PAGE_STYLE = '<style>:root{--marine:#242956;--ink:#2B2F45;--or:#DEB147;--line:#DDE2EE;--serif:Cambria,Georgia,serif;--sans:Calibri,"Segoe UI",Arial,sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(180deg,#262B58,#1D2044);font:16px/1.5 var(--sans);color:#fff;padding:24px 16px}.lbox{width:min(400px,100%);text-align:center}.lbox img{width:150px;margin-bottom:18px}.kick{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--or);font-weight:700}h1{font-family:var(--serif);font-weight:400;font-size:30px;margin:8px 0 0}.rule{width:70px;height:2px;background:var(--or);margin:14px auto 22px}p{color:#C9D0E6}form{background:#fff;color:var(--ink);border-radius:14px;padding:22px;text-align:left;display:grid;gap:12px}label{font-size:14px;font-weight:700;color:var(--marine)}input{width:100%;border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:inherit}button{border:0;background:var(--marine);color:#fff;border-radius:10px;min-height:42px;font:inherit;font-weight:700;cursor:pointer}.err{color:#A63D32;min-height:1.2em;font-size:14px}</style>';
function loginPage() {
  const code = gateOn ? '<div><label for="lcode">Code du service</label><input id="lcode" type="password" autocomplete="current-password" maxlength="80" required></div>' : '';
  const hint = gateOn ? 'Il faut les deux : le lien personnel qui vous a été transmis, et le code du service. L’un sans l’autre ne suffit pas.' : 'Ouvrez le lien qui vous a été transmis, ou collez-le ici.';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow, noarchive"><title>Accès — Suivi projets</title>${PAGE_STYLE}</head>
<body><div class="lbox"><img src="/logo-planifique-blanc.png" alt="Planifique"><div class="kick">Pôle retraite</div><h1>Suivi des projets</h1><div class="rule"></div><p>${hint}</p>
<form id="loginForm"><div><label for="llien">Lien d’accès</label><input id="llien" type="text" autocomplete="off" placeholder="https://…/acces/…" required></div>${code}<div class="err" id="lerr" role="alert"></div><button type="submit">Entrer</button></form></div>
<script>document.getElementById('loginForm').onsubmit=async function(e){e.preventDefault();var code=document.getElementById('lcode');var r=await fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({lien:document.getElementById('llien').value,code:code?code.value:''})});if(!r.ok){document.getElementById('lerr').textContent='Lien ou code incorrect.';return;}location.replace('/');};</script></body></html>`;
}
function codePage(message) {
  const err = message ? `<div class="err">${message}</div>` : '<div class="err"></div>';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow, noarchive"><title>Code du service</title>${PAGE_STYLE}</head>
<body><div class="lbox"><img src="/logo-planifique-blanc.png" alt="Planifique"><div class="kick">Pôle retraite</div><h1>Code du service</h1><div class="rule"></div><p>Le lien personnel ne suffit pas. Saisissez aussi le code du service.</p>
<form method="post"><div><label for="code">Code du service</label><input id="code" name="code" type="password" autocomplete="current-password" maxlength="80" required></div>${err}<button type="submit">Entrer</button></form></div></body></html>`;
}
function html(res, code, body) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }, SECURITY_HEADERS));
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    const access = p.match(/^\/acces\/([A-Za-z0-9_-]{20,80})\/?$/);
    const queryToken = p === '/' ? extractToken(url.searchParams.get('acces') || '') : '';
    if (queryToken && gateOn && !gateOk(req)) {
      res.writeHead(302, { Location: '/acces/' + queryToken, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }
    if (access && req.method === 'POST') {
      if (lockedOut()) return send(res, 429, 'Trop de tentatives, réessayez dans 15 minutes.');
      const ip = clientIp(req);
      const t = attempt(ip);
      if (t.n >= 8) return send(res, 429, 'Trop de tentatives, réessayez dans 15 minutes.');
      const raw = (await readBody(req, 4000)).toString('utf8');
      let posted = '';
      try {
        posted = String(req.headers['content-type'] || '').includes('json') ? (JSON.parse(raw || '{}').code || '') : (new URLSearchParams(raw).get('code') || '');
      } catch (e) { posted = ''; }
      const person = userByToken(access[1]);
      const good = codeMatches(posted) || gateOk(req);
      if (!good || !person || !person.active) {
        noteFail(ip, t); noteGlobal(); await failWait();
        return html(res, 401, codePage('Lien ou code incorrect.'));
      }
      loginTries.delete(ip);
      log(person.id, 'connexion', person.name);
      res.writeHead(302, { Location: '/', 'Set-Cookie': grant(person), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive' });
      return res.end();
    }
    if (access || queryToken) {
      if (gateOn && !gateOk(req) && (req.method === 'GET' || req.method === 'HEAD')) return html(res, 200, codePage(''));
      const ip = clientIp(req);
      const t = attempt(ip);
      if (t.n >= 8 || lockedOut()) return send(res, 429, 'Trop de tentatives, réessayez dans 15 minutes.');
      const person = userByToken(access ? access[1] : queryToken);
      if (!person || !person.active) {
        noteFail(ip, t); noteGlobal(); await failWait();
        return html(res, 401, '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Lien inutilisable</title><body style="font-family:Calibri,Candara,sans-serif;background:#242956;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0"><div style="max-width:28rem;padding:24px"><h1 style="font-family:Cambria,Georgia,serif;font-weight:400">Ce lien ne fonctionne plus</h1><p>Demandez un nouveau lien à la personne qui gère l’équipe.</p><a href="/" style="color:#DEB147">Retour à l’accueil</a></div>');
      }
      loginTries.delete(ip);
      log(person.id, 'connexion', person.name);
      res.writeHead(302, { Location: '/', 'Set-Cookie': grant(person), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive' });
      return res.end();
    }
    if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    if (!p.startsWith('/api/')) {
      const viewer = admitted(req);
      if (!viewer) {
        if ((p === '/' || p === '/index.html') && (req.method === 'GET' || req.method === 'HEAD')) {
          res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }, SECURITY_HEADERS));
          return res.end(loginPage());
        }
        if (PUBLIC_ASSETS.has(p) && (req.method === 'GET' || req.method === 'HEAD')) {
          const logo = publicFile(p);
          if (!logo) return send(res, 404, 'Introuvable');
          res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(logo)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', 'X-Robots-Tag': 'noindex' }, SECURITY_HEADERS));
          return fs.createReadStream(logo).pipe(res);
        }
        return send(res, 401, 'Connexion requise');
      }
      const f = p === '/' || p === '/index.html' ? path.join(PUBLIC_DIR, 'index.html') : publicFile(p);
      if (!f) return send(res, 404, 'Introuvable');
      res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }, SECURITY_HEADERS));
      return fs.createReadStream(f).pipe(res);
    }
    if (p === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true });
    if (p === '/api/synthese' && req.method === 'GET') return lectureSlack(req, res, url);

    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      const t = attempt(ip);
      if (t.n >= 8 || lockedOut()) return send(res, 429, { error: 'Trop de tentatives, réessayez dans 15 minutes.' });
      const b = await json(req);
      const person = userByToken(extractToken(b.lien));
      const good = codeMatches(b.code) || gateOk(req);
      if (!good || !person || !person.active) {
        noteFail(ip, t); noteGlobal(); await failWait();
        return send(res, 401, { error: 'Lien ou code incorrect.' });
      }
      loginTries.delete(ip);
      log(person.id, 'connexion', person.name);
      return send(res, 200, { ok: true }, { 'Set-Cookie': grant(person) });
    }
    if (p === '/api/logout' && req.method === 'POST')
      return send(res, 200, { ok: true }, { 'Set-Cookie': [sessionCookie('', 0), porteCookie('', 0)] });

    const u = admitted(req);
    if (!u) return send(res, 401, { error: 'Non connecté' });
    // Protection CSRF : les écritures doivent venir de l'interface (en-tête personnalisé).
    if (req.method !== 'GET' && req.headers['x-suivi'] !== '1') return send(res, 403, { error: 'Requête refusée' });
    const admin = u.role === 'admin';
    let m;

    if (p === '/api/me') return send(res, 200, { user: u, today: zurichNow().date, slack: !!SLACK_WEBHOOK_URL, briefTime: BRIEF_TIME });

    /* Projets */
    if (p === '/api/projects' && req.method === 'GET') return send(res, 200, { projects: visibleProjects(u) });
    if (p === '/api/projects' && req.method === 'POST') {
      if (u.role === 'invite') return send(res, 403, { error: 'Droits insuffisants' });
      const data = cleanProject(await json(req), u, null);
      const id = uid();
      db.prepare('INSERT INTO projects (id,data,rev,updated_at,updated_by) VALUES (?,?,1,?,?)').run(id, JSON.stringify(data), nowIso(), u.id);
      log(u.id, 'projet_cree', data.titre);
      return send(res, 201, { project: getProject(id) });
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)$/))) {
      const prev = getProject(m[1]);
      if (!prev || !canSee(u, prev)) return send(res, 404, { error: 'Projet introuvable' });
      if (req.method === 'PUT') {
        const b = await json(req);
        if (Number(b.rev) !== prev.rev) return send(res, 409, { error: 'Ce projet a été modifié par quelqu\'un d\'autre. Rechargement…', project: prev });
        const data = cleanProject(b, u, prev);
        db.prepare('UPDATE projects SET data=?, rev=rev+1, updated_at=?, updated_by=? WHERE id=?').run(JSON.stringify(data), nowIso(), u.id, prev.id);
        log(u.id, 'projet_modifie', data.titre);
        return send(res, 200, { project: getProject(prev.id) });
      }
      if (req.method === 'DELETE') {
        if (!admin) return send(res, 403, { error: 'Seul un administrateur peut supprimer un projet' });
        for (const f of db.prepare('SELECT id FROM files WHERE project_id=?').all(prev.id)) fs.rmSync(path.join(FILES_DIR, f.id), { force: true });
        db.prepare('DELETE FROM files WHERE project_id=?').run(prev.id);
        db.prepare('DELETE FROM projects WHERE id=?').run(prev.id);
        log(u.id, 'projet_supprime', prev.titre);
        return send(res, 200, { ok: true });
      }
    }

    /* Pièces jointes : corps brut, nom dans l'en-tête X-Filename (encodé URI) */
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/files$/)) && req.method === 'POST') {
      const prj = getProject(m[1]);
      if (!prj || !canSee(u, prj)) return send(res, 404, { error: 'Projet introuvable' });
      const name = str(decodeURIComponent(String(req.headers['x-filename'] || 'fichier')), 200).replace(/[\\/\0]/g, '_');
      const buf = await readBody(req, MAX_UPLOAD);
      const id = uid();
      fs.writeFileSync(path.join(FILES_DIR, id), buf);
      const mime = str(req.headers['content-type'] || 'application/octet-stream', 120);
      db.prepare('INSERT INTO files (id,project_id,name,mime,size,uploaded_by,created_at) VALUES (?,?,?,?,?,?,?)').run(id, prj.id, name, mime, buf.length, u.id, nowIso());
      const data = Object.assign({}, prj); delete data.id; delete data.rev; delete data.updatedAt;
      data.pj = (prj.pj || []).concat([{ id, n: name, s: buf.length, at: zurichNow().date }]);
      db.prepare('UPDATE projects SET data=?, rev=rev+1, updated_at=?, updated_by=? WHERE id=?').run(JSON.stringify(data), nowIso(), u.id, prj.id);
      log(u.id, 'fichier_ajoute', name);
      return send(res, 201, { project: getProject(prj.id) });
    }
    if ((m = p.match(/^\/api\/files\/([\w-]+)$/))) {
      const f = db.prepare('SELECT * FROM files WHERE id=?').get(m[1]);
      const prj = f && getProject(f.project_id);
      if (!f || !prj || !canSee(u, prj)) return send(res, 404, { error: 'Fichier introuvable' });
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff' });
        return fs.createReadStream(path.join(FILES_DIR, f.id)).pipe(res);
      }
      if (req.method === 'DELETE') {
        if (u.role === 'invite') return send(res, 403, { error: 'Droits insuffisants' });
        fs.rmSync(path.join(FILES_DIR, f.id), { force: true });
        db.prepare('DELETE FROM files WHERE id=?').run(f.id);
        const data = Object.assign({}, prj); delete data.id; delete data.rev; delete data.updatedAt;
        data.pj = (prj.pj || []).filter(x => x.id !== f.id);
        db.prepare('UPDATE projects SET data=?, rev=rev+1, updated_at=?, updated_by=? WHERE id=?').run(JSON.stringify(data), nowIso(), u.id, prj.id);
        log(u.id, 'fichier_supprime', f.name);
        return send(res, 200, { project: getProject(prj.id) });
      }
    }

    /* Export et brief */
    if (p === '/api/export.csv') {
      const csv = Suivi.buildCSV(visibleProjects(u), zurichNow().date);
      return send(res, 200, csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="suivi-projets-${zurichNow().date}.csv"` });
    }
    if (p === '/api/synthese/cle' && req.method === 'GET') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const row = db.prepare("SELECT v FROM meta WHERE k='synthese_cle'").get();
      const at = (db.prepare("SELECT v FROM meta WHERE k='synthese_cle_at'").get() || {}).v || '';
      return send(res, 200, { active: !!row, since: row ? at : '' });
    }
    if (p === '/api/synthese/cle' && req.method === 'POST') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const fait = nouvelleCleLecture();
      log(u.id, 'synthese_cle', 'créée');
      return send(res, 200, { url: urlLecture(req, fait.cle), since: fait.at });
    }
    if (p === '/api/synthese/cle' && req.method === 'DELETE') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      db.prepare("DELETE FROM meta WHERE k IN ('synthese_cle','synthese_cle_at')").run();
      log(u.id, 'synthese_cle', 'révoquée');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/brief' && req.method === 'GET') return send(res, 200, { text: Suivi.buildBrief(visibleProjects(u), zurichNow().date, { url: APP_URL }) });
    if (p === '/api/brief/send' && req.method === 'POST') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      await sendBrief('manuel par ' + u.name);
      return send(res, 200, { ok: true });
    }

    /* Équipe (administrateurs) : chaque personne a un lien, pas un identifiant. */
    const publicUser = row => ({ id: row.id, name: row.name, role: row.role, active: row.active, lien: linkPath(row.token) });
    if (p === '/api/users' && req.method === 'GET') {
      const rows = db.prepare('SELECT id,name,role,active,token,created_at FROM users ORDER BY name').all();
      return send(res, 200, { users: admin ? rows.map(publicUser) : rows.filter(r => r.active).map(r => ({ id: r.id, name: r.name, role: r.role })) });
    }
    if (p === '/api/users' && req.method === 'POST') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const b = await json(req);
      const name = str(b.name, 120);
      if (!name) return send(res, 400, { error: 'Indiquez le nom de la personne.' });
      if (!['admin', 'membre', 'invite'].includes(b.role)) return send(res, 400, { error: 'Rôle invalide' });
      const created = insertUser(name, b.role, newAccessToken());
      log(u.id, 'lien_cree', name);
      return send(res, 201, { user: publicUser(created) });
    }
    if ((m = p.match(/^\/api\/users\/([\w-]+)$/)) && req.method === 'PUT') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const b = await json(req);
      const target = db.prepare('SELECT * FROM users WHERE id=?').get(m[1]);
      if (!target) return send(res, 404, { error: 'Personne introuvable' });
      if (target.id === u.id && (b.role && b.role !== 'admin' || b.active === false)) return send(res, 400, { error: 'Vous ne pouvez pas retirer vos propres droits.' });
      if (b.role && ['admin', 'membre', 'invite'].includes(b.role)) db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role, target.id);
      if (typeof b.active === 'boolean') db.prepare('UPDATE users SET active=? WHERE id=?').run(b.active ? 1 : 0, target.id);
      if (b.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(b.name, 120), target.id);
      if (b.regen) db.prepare('UPDATE users SET token=? WHERE id=?').run(newAccessToken(), target.id);
      log(u.id, b.regen ? 'lien_renouvele' : 'lien_modifie', target.name);
      return send(res, 200, { user: publicUser(db.prepare('SELECT id,name,role,active,token FROM users WHERE id=?').get(target.id)) });
    }
    if (p === '/api/journal' && admin) return send(res, 200, { entries: db.prepare('SELECT j.at,j.action,j.detail,u.name FROM journal j LEFT JOIN users u ON u.id=j.user_id ORDER BY j.id DESC LIMIT 200').all() });

    return send(res, 404, { error: 'Route inconnue' });
  } catch (e) {
    const code = e.code === 413 || e.code === 400 ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) send(res, code, { error: code === 500 ? 'Erreur serveur' : e.message });
  }
});

server.listen(PORT, () => console.log(`Suivi pôle retraite en ligne sur le port ${PORT} — brief Slack ${SLACK_WEBHOOK_URL ? 'actif à ' + BRIEF_TIME : 'désactivé (pas de SLACK_WEBHOOK_URL)'}`));
