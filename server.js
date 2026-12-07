/* Suivi des projets · Pôle retraite — serveur Node.js sans dépendance externe.
   - Base SQLite intégrée à Node (node:sqlite) stockée dans DATA_DIR (volume Railway)
   - Comptes e-mail + mot de passe (scrypt), session par cookie signé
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
const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomBytes(9).toString('base64url');
const log = (userId, action, detail) =>
  db.prepare('INSERT INTO journal (at,user_id,action,detail) VALUES (?,?,?,?)').run(nowIso(), userId || null, action, detail || null);

/* ---------- Mots de passe et sessions ---------- */
function hashPass(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function checkPass(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function makeToken(userId) {
  const body = userId + '.' + (Date.now() + SESSION_DAYS * 864e5);
  return body + '.' + sign(body);
}
function readToken(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 3) return null;
  const body = parts[0] + '.' + parts[1];
  const good = sign(body);
  if (good.length !== parts[2].length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(parts[2]))) return null;
  if (Number(parts[1]) < Date.now()) return null;
  return parts[0];
}
const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
function currentUser(req) {
  const id = readToken(cookies(req).suivi_session);
  if (!id) return null;
  const u = db.prepare('SELECT id,email,name,role,active FROM users WHERE id=?').get(id);
  return u && u.active ? u : null;
}
const secureCookie = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '');

/* Premier administrateur créé depuis les variables d'environnement. */
if (!db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
  const email = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!email || pw.length < 10) {
    console.error('Aucun compte : renseignez ADMIN_EMAIL et ADMIN_PASSWORD (10 caractères minimum) pour créer le premier administrateur.');
    process.exit(1);
  }
  db.prepare('INSERT INTO users (id,email,name,role,pass,created_at) VALUES (?,?,?,?,?,?)')
    .run(uid(), email, process.env.ADMIN_NAME || 'Administrateur', 'admin', hashPass(pw), nowIso());
  console.log('Administrateur créé :', email);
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
    archive: !!b.archive,
    attendus: (Array.isArray(b.attendus) ? b.attendus : []).slice(0, 100).map(a => ({ t: str(a.t, 500), ok: !!a.ok })),
    etapes: (Array.isArray(b.etapes) ? b.etapes : []).slice(0, 200).filter(e => isDate(e.d)).map(e => ({
      id: str(e.id, 40) || uid(), t: str(e.t, 300), d: e.d, ok: !!e.ok, doneAt: isDate(e.doneAt) ? e.doneAt : ''
    })),
    reunions: (Array.isArray(b.reunions) ? b.reunions : []).slice(0, 300).map(r => ({
      id: str(r.id, 40) || uid(), d: isDate(r.d) ? r.d : '', titre: str(r.titre, 200), part: str(r.part, 500),
      notes: str(r.notes, 20000), resume: str(r.resume, 5000)
    })),
    pj: prev ? prev.pj || [] : []
  };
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

/* ---------- HTTP ---------- */
const send = (res, code, body, headers) => {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, Object.assign({ 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, headers));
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
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'"
};
const loginTries = new Map(); // limite simple des tentatives de connexion par IP

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (!p.startsWith('/api/')) {
      const f = path.normalize(path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p));
      if (!f.startsWith(PUBLIC_DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, 'Introuvable');
      res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }, SECURITY_HEADERS));
      return fs.createReadStream(f).pipe(res);
    }
    if (p === '/api/health') return send(res, 200, { ok: true });

    if (p === '/api/login' && req.method === 'POST') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
      const t = loginTries.get(ip) || { n: 0, at: Date.now() };
      if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
      if (t.n >= 10) return send(res, 429, { error: 'Trop de tentatives, réessayez dans 15 minutes.' });
      const b = await json(req);
      const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(b.email || '').toLowerCase().trim());
      if (!u || !u.active || !checkPass(String(b.password || ''), u.pass)) { t.n++; loginTries.set(ip, t); return send(res, 401, { error: 'E-mail ou mot de passe incorrect.' }); }
      loginTries.delete(ip);
      log(u.id, 'connexion');
      return send(res, 200, { ok: true }, { 'Set-Cookie': `suivi_session=${makeToken(u.id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secureCookie()}` });
    }
    if (p === '/api/logout' && req.method === 'POST')
      return send(res, 200, { ok: true }, { 'Set-Cookie': `suivi_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookie()}` });

    const u = currentUser(req);
    if (!u) return send(res, 401, { error: 'Non connecté' });
    // Protection CSRF : les écritures doivent venir de l'interface (en-tête personnalisé).
    if (req.method !== 'GET' && req.headers['x-suivi'] !== '1') return send(res, 403, { error: 'Requête refusée' });
    const admin = u.role === 'admin';
    let m;

    if (p === '/api/me') return send(res, 200, { user: u, today: zurichNow().date, slack: !!SLACK_WEBHOOK_URL, briefTime: BRIEF_TIME });

    if (p === '/api/password' && req.method === 'POST') {
      const b = await json(req);
      const row = db.prepare('SELECT pass FROM users WHERE id=?').get(u.id);
      if (!checkPass(String(b.current || ''), row.pass)) return send(res, 400, { error: 'Mot de passe actuel incorrect.' });
      if (String(b.next || '').length < 10) return send(res, 400, { error: '10 caractères minimum.' });
      db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(b.next), u.id);
      log(u.id, 'mot_de_passe_modifie');
      return send(res, 200, { ok: true });
    }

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
    if (p === '/api/brief' && req.method === 'GET') return send(res, 200, { text: Suivi.buildBrief(visibleProjects(u), zurichNow().date, { url: APP_URL }) });
    if (p === '/api/brief/send' && req.method === 'POST') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      await sendBrief('manuel par ' + u.email);
      return send(res, 200, { ok: true });
    }

    /* Équipe (administrateurs) */
    if (p === '/api/users' && req.method === 'GET') {
      const rows = db.prepare('SELECT id,email,name,role,active,created_at FROM users ORDER BY name').all();
      return send(res, 200, { users: admin ? rows : rows.filter(r => r.active).map(r => ({ id: r.id, name: r.name, role: r.role })) });
    }
    if (p === '/api/users' && req.method === 'POST') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const b = await json(req);
      const email = str(b.email, 200).toLowerCase().trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'E-mail invalide' });
      if (!['admin', 'membre', 'invite'].includes(b.role)) return send(res, 400, { error: 'Rôle invalide' });
      if (String(b.password || '').length < 10) return send(res, 400, { error: 'Mot de passe provisoire : 10 caractères minimum' });
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return send(res, 409, { error: 'Cet e-mail a déjà un compte' });
      db.prepare('INSERT INTO users (id,email,name,role,pass,created_at) VALUES (?,?,?,?,?,?)').run(uid(), email, str(b.name, 120) || email, b.role, hashPass(b.password), nowIso());
      log(u.id, 'compte_cree', email);
      return send(res, 201, { ok: true });
    }
    if ((m = p.match(/^\/api\/users\/([\w-]+)$/)) && req.method === 'PUT') {
      if (!admin) return send(res, 403, { error: 'Réservé aux administrateurs' });
      const b = await json(req);
      const target = db.prepare('SELECT * FROM users WHERE id=?').get(m[1]);
      if (!target) return send(res, 404, { error: 'Compte introuvable' });
      if (target.id === u.id && (b.role && b.role !== 'admin' || b.active === false)) return send(res, 400, { error: 'Vous ne pouvez pas retirer vos propres droits.' });
      if (b.role && ['admin', 'membre', 'invite'].includes(b.role)) db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role, target.id);
      if (typeof b.active === 'boolean') db.prepare('UPDATE users SET active=? WHERE id=?').run(b.active ? 1 : 0, target.id);
      if (b.name) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(b.name, 120), target.id);
      if (b.password) { if (String(b.password).length < 10) return send(res, 400, { error: '10 caractères minimum' }); db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(b.password), target.id); }
      log(u.id, 'compte_modifie', target.email);
      return send(res, 200, { ok: true });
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
