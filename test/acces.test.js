/* Lien d'accès : ouverture, session, renouvellement. */
'use strict';
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suivi-acces-'));
const port = 3817;
const base = 'http://127.0.0.1:' + port;
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], {
  env: Object.assign({}, process.env, {
    SESSION_SECRET: 'a'.repeat(40),
    DATA_DIR: dir,
    PORT: String(port),
    ADMIN_NAME: 'Thibaud',
    NODE_ENV: 'test',
    SLACK_WEBHOOK_URL: '',
    APP_URL: '',
    CODE_SERVICE: 'TEST-CODE-1234'
  })
});
let out = '';
let child2 = null;
child.stdout.on('data', d => { out += d; });
child.stderr.on('data', d => { out += d; });
function waitReady() {
  return new Promise((resolve, reject) => {
    const t = setInterval(() => { if (out.includes('en ligne')) { clearInterval(t); resolve(); } }, 40);
    setTimeout(() => { clearInterval(t); reject(new Error(out || 'serveur muet')); }, 8000);
  });
}
function jar(res) {
  const list = res.headers.getSetCookie();
  const bits = list.map(c => c.split(';')[0]).filter(c => c.startsWith('suivi_session=') || c.startsWith('suivi_porte='));
  assert.ok(bits.some(c => c.startsWith('suivi_session=')), 'cookie de session');
  assert.ok(bits.some(c => c.startsWith('suivi_porte=')), 'cookie du code de service');
  return bits.join('; ');
}
async function enter(pathname) {
  const ask = await fetch(base + pathname, { redirect: 'manual' });
  assert.equal(ask.status, 200, 'le lien seul affiche le code, il n’ouvre pas la session');
  assert.equal(ask.headers.getSetCookie().length, 0);
  const posted = await fetch(base + pathname, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'code=' + encodeURIComponent('test code 1234')
  });
  assert.equal(posted.status, 302);
  return jar(posted);
}

(async () => {
  try {
    await waitReady();
    const anon = await fetch(base + '/');
    const anonHtml = await anon.text();
    assert.equal(anon.status, 200);
    assert.equal(anonHtml.includes('dashboard.js'), false);
    assert.equal(anonHtml.includes('Nouveau projet'), false);
    assert.ok(anonHtml.includes('Lien d’accès'));
    assert.ok(anonHtml.includes('Code du service'));
    assert.equal((await fetch(base + '/classeur.json')).status, 401);
    assert.equal((await fetch(base + '/dashboard.js')).status, 401);
    assert.equal((await fetch(base + '/api/projects')).status, 401);
    assert.equal((await fetch(base + '/api/export.csv')).status, 401);
    assert.equal((await fetch(base + '/api/files/abc')).status, 401);
    const health = await (await fetch(base + '/api/health')).json();
    assert.deepEqual(health, { ok: true });
    const token = (out.match(/LIEN_ADMINISTRATEUR\s+(\/acces\/[A-Za-z0-9_-]+)/) || [])[1];
    assert.ok(token, 'le journal annonce le lien administrateur');
    const bad = await fetch(base + '/acces/aaaaaaaaaaaaaaaaaaaaaa', { redirect: 'manual' });
    assert.equal(bad.status, 200);
    const badPost = await fetch(base + '/acces/aaaaaaaaaaaaaaaaaaaaaa', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'code=TEST-CODE-1234'
    });
    assert.equal(badPost.status, 401);

    const onlyCode = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lien: 'https://exemple.test/acces/bbbbbbbbbbbbbbbbbbbb', code: 'TEST-CODE-1234' })
    });
    assert.equal(onlyCode.status, 401);
    const onlyLink = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lien: 'https://exemple.test' + token, code: 'mauvais' })
    });
    assert.equal(onlyLink.status, 401);

    const cookie = await enter(token);
    const sessionOnly = cookie.split('; ').find(c => c.startsWith('suivi_session='));
    assert.equal((await fetch(base + '/api/me', { headers: { cookie: sessionOnly } })).status, 401);
    const sessionPage = await (await fetch(base + '/', { headers: { cookie: sessionOnly } })).text();
    assert.equal(sessionPage.includes('dashboard.js'), false);
    const appHtml = await (await fetch(base + '/', { headers: { cookie } })).text();
    assert.ok(appHtml.includes('dashboard.js'));
    assert.equal((await fetch(base + '/dashboard.js', { headers: { cookie } })).status, 200);
    assert.equal((await fetch(base + '/classeur.json', { headers: { cookie } })).status, 404);
    const me = await fetch(base + '/api/me', { headers: { cookie } });
    const body = await me.json();
    assert.equal(body.user.name, 'Thibaud');
    assert.equal(body.user.role, 'admin');
    assert.equal(body.user.email, undefined);

    const pasted = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lien: 'https://exemple.test' + token, code: 'TEST-CODE-1234' })
    });
    assert.equal(pasted.status, 200);

    const created = await fetch(base + '/api/users', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: JSON.stringify({ name: 'Camille', role: 'invite' })
    });
    const createdBody = await created.json();
    assert.equal(created.status, 201);
    assert.ok(createdBody.user.lien.startsWith('/acces/'));

    const guestCookie = await enter(createdBody.user.lien);
    const guest = await (await fetch(base + '/api/me', { headers: { cookie: guestCookie } })).json();
    assert.equal(guest.user.role, 'invite');
    const hidden = await fetch(base + '/api/users', { headers: { cookie: guestCookie } });
    const hiddenBody = await hidden.json();
    assert.equal(hiddenBody.users[0].lien, undefined);

    const renewed = await fetch(base + '/api/users/' + createdBody.user.id, {
      method: 'PUT',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: JSON.stringify({ regen: true })
    });
    const renewedBody = await renewed.json();
    assert.notEqual(renewedBody.user.lien, createdBody.user.lien);
    const old = await fetch(base + createdBody.user.lien, {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'code=TEST-CODE-1234'
    });
    assert.equal(old.status, 401);
    const stale = await fetch(base + '/api/me', { headers: { cookie: guestCookie } });
    assert.equal(stale.status, 401);
    const fresh = await enter(renewedBody.user.lien);
    assert.ok(fresh.includes('suivi_session='));

    const made = await fetch(base + '/api/projects', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: JSON.stringify({ titre: 'Test services', resp: 'Thibaud', services: ['suivi', 'inconnu', 'demarches'], serviceAutre: 'ne doit pas rester' })
    });
    const madeBody = await made.json();
    assert.equal(made.status, 201);
    assert.deepEqual(madeBody.project.services, ['suivi', 'demarches']);
    assert.equal(madeBody.project.serviceAutre, '');
    madeBody.project.services = ['autre', 'planification'];
    madeBody.project.serviceAutre = 'Cabinet voisin';
    const saved = await fetch(base + '/api/projects/' + madeBody.project.id, {
      method: 'PUT',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: JSON.stringify(madeBody.project)
    });
    const savedBody = await saved.json();
    assert.equal(saved.status, 200);
    assert.deepEqual(savedBody.project.services, ['planification', 'autre']);
    assert.equal(savedBody.project.serviceAutre, 'Cabinet voisin');

    const jour = (await (await fetch(base + '/api/me', { headers: { cookie } })).json()).today;
    const plus = n => {
      const [y, m, d] = jour.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
    };
    savedBody.project.etapes = [
      { t: 'Relancer le dossier', d: plus(-10), ok: false },
      { t: 'Echeance proche', d: plus(3), ok: false },
      { t: 'Deja faite', d: plus(-2), ok: true, doneAt: plus(-1) },
      { t: 'Plus loin', d: plus(40), ok: false }
    ];
    savedBody.project.reunions = [
      { d: plus(-7), titre: 'Point Tolga', notes: 'NOTES-SENSIBLES-XYZ', resume: 'Décision : continuer.\nligne cachee', part: 'Tolga' },
      { d: plus(-40), titre: 'Reunion ancienne', notes: 'VIEILLE-NOTE', resume: 'ancien extrait' }
    ];
    savedBody.project.acces = [createdBody.user.id];
    savedBody.project.desc = 'DESCRIPTION-SENSIBLE';
    const secretSave = await fetch(base + '/api/projects/' + savedBody.project.id, {
      method: 'PUT',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: JSON.stringify(savedBody.project)
    });
    assert.equal(secretSave.status, 200);

    assert.equal((await fetch(base + '/api/synthese')).status, 401);
    assert.equal(await (await fetch(base + '/api/synthese')).text(), 'Clé refusée');
    const guestCle = await fetch(base + '/api/synthese/cle', {
      method: 'POST',
      headers: { cookie: fresh, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: '{}'
    });
    assert.equal(guestCle.status, 403);
    const sansEntete = await fetch(base + '/api/synthese/cle', { method: 'POST', headers: { cookie } });
    assert.equal(sansEntete.status, 403);

    const cree = await fetch(base + '/api/synthese/cle', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: '{}'
    });
    const creeBody = await cree.json();
    assert.equal(cree.status, 200);
    assert.ok(creeBody.url.includes('/api/synthese?cle='));
    const etat = await (await fetch(base + '/api/synthese/cle', { headers: { cookie } })).json();
    assert.equal(etat.active, true);
    assert.equal(etat.url, undefined);
    assert.equal(etat.cle, undefined);
    const cle = new URL(creeBody.url).searchParams.get('cle');
    assert.ok(cle && cle.length >= 32);

    const mauvaise = await fetch(base + '/api/synthese?cle=' + 'a'.repeat(40));
    assert.equal(mauvaise.status, 401);
    assert.equal((await fetch(base + '/api/projects?cle=' + encodeURIComponent(cle))).status, 401);
    assert.equal((await fetch(base + '/api/files/abc?cle=' + encodeURIComponent(cle))).status, 401);

    const pub = await fetch(base + '/api/synthese?format=json&cle=' + encodeURIComponent(cle));
    assert.equal(pub.status, 200);
    assert.match(pub.headers.get('content-type'), /json/);
    const lecture = await pub.json();
    assert.ok(lecture.retards.some(e => e.tache === 'Relancer le dossier' && e.responsable === 'Thibaud'));
    assert.ok(lecture.echeances7j.some(e => e.tache === 'Echeance proche'));
    assert.ok(lecture.tachesOuvertes.some(e => e.tache === 'Plus loin'));
    assert.equal(lecture.tachesOuvertes.some(e => e.tache === 'Deja faite'), false);
    assert.ok(lecture.reunions.some(r => r.titre === 'Point Tolga' && r.extrait === 'Décision : continuer.'));
    assert.equal(lecture.reunions.some(r => r.titre === 'Reunion ancienne'), false);
    const brut = JSON.stringify(lecture);
    assert.equal(brut.includes('NOTES-SENSIBLES-XYZ'), false);
    assert.equal(brut.includes('ligne cachee'), false);
    assert.equal(brut.includes('DESCRIPTION-SENSIBLE'), false);
    assert.equal(brut.includes('VIEILLE-NOTE'), false);
    assert.equal(brut.includes(createdBody.user.id), false);
    assert.equal(brut.includes(cle), false);
    assert.equal(brut.includes('TEST-CODE'), false);

    const page = await fetch(base + '/api/synthese?cle=' + encodeURIComponent(cle), { headers: { Accept: 'text/html' } });
    assert.match(page.headers.get('content-type'), /html/);
    const html = await page.text();
    assert.match(html, /Relancer le dossier/);
    assert.equal(html.includes('NOTES-SENSIBLES-XYZ'), false);
    assert.equal(html.includes(cle), false);
    const texte = await (await fetch(base + '/api/synthese?format=texte&cle=' + encodeURIComponent(cle))).text();
    assert.match(texte, /^Synthèse des projets/);
    assert.equal(texte.includes('NOTES-SENSIBLES-XYZ'), false);

    const renouvellee = await fetch(base + '/api/synthese/cle', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Suivi': '1' },
      body: '{}'
    });
    const nouveau = new URL((await renouvellee.json()).url).searchParams.get('cle');
    assert.equal((await fetch(base + '/api/synthese?cle=' + encodeURIComponent(cle))).status, 401);
    assert.equal((await fetch(base + '/api/synthese?format=texte&cle=' + encodeURIComponent(nouveau))).status, 200);
    const off = await fetch(base + '/api/synthese/cle', { method: 'DELETE', headers: { cookie, 'X-Suivi': '1' } });
    assert.equal(off.status, 200);
    assert.equal((await fetch(base + '/api/synthese?cle=' + encodeURIComponent(nouveau))).status, 401);
    const apres = await (await fetch(base + '/api/synthese/cle', { headers: { cookie } })).json();
    assert.equal(apres.active, false);
    const journalCle = await (await fetch(base + '/api/journal', { headers: { cookie } })).json();
    assert.equal(JSON.stringify(journalCle).includes(nouveau), false);
    assert.equal(JSON.stringify(journalCle).includes(cle), false);

    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
    const { DatabaseSync } = require('node:sqlite');
    const stored = new DatabaseSync(path.join(dir, 'suivi.db'));
    stored.exec("DELETE FROM meta WHERE k='rename_thibaud'");
    stored.prepare("UPDATE users SET name='Thib'").run();
    stored.prepare("INSERT INTO journal (at, user_id, action, detail) VALUES ('2026-12-10T00:00:00.000Z', NULL, 'lien_modifie', 'Thib')").run();
    const row = stored.prepare('SELECT id, data FROM projects LIMIT 1').get();
    const data = JSON.parse(row.data);
    data.resp = 'Thib';
    data.membres = ['Thibaud', 'Thib'];
    data.reunions = [{ id: 'r', d: '2026-12-01', titre: 'Point', part: 'Thib, Sofia', notes: 'Action Thib : relancer', resume: '' }];
    stored.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(data), row.id);
    stored.close();

    child2 = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], {
      env: Object.assign({}, process.env, {
        SESSION_SECRET: 'a'.repeat(40),
        DATA_DIR: dir,
        PORT: String(port),
        ADMIN_NAME: 'Thibaud',
        NODE_ENV: 'test',
        SLACK_WEBHOOK_URL: '',
        APP_URL: '',
        CODE_SERVICE: 'TEST-CODE-1234'
      })
    });
    out = '';
    child2.stdout.on('data', d => { out += d; });
    child2.stderr.on('data', d => { out += d; });
    await waitReady();
    const renamed = await (await fetch(base + '/api/me', { headers: { cookie } })).json();
    assert.equal(renamed.user.name, 'Thibaud');
    const list = await (await fetch(base + '/api/projects', { headers: { cookie } })).json();
    const again = list.projects.find(p => p.id === row.id);
    assert.equal(again.resp, 'Thibaud');
    assert.deepEqual(again.membres, ['Thibaud', 'Thibaud']);
    assert.equal(again.reunions[0].part, 'Thibaud, Sofia');
    assert.equal(again.reunions[0].notes, 'Action Thibaud : relancer');
    const journal = await (await fetch(base + '/api/journal', { headers: { cookie } })).json();
    assert.equal(journal.entries.some(e => e.detail === 'Thib'), false);
    assert.ok(journal.entries.some(e => e.detail === 'Thibaud'));

    console.log('acces.test.js : ok');
  } finally {
    child.kill();
    if (child2) child2.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); child.kill(); if (child2) child2.kill(); process.exit(1); });
