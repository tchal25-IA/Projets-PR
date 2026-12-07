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
    ADMIN_NAME: 'Thib',
    NODE_ENV: 'test',
    SLACK_WEBHOOK_URL: '',
    APP_URL: ''
  })
});
let out = '';
child.stdout.on('data', d => { out += d; });
child.stderr.on('data', d => { out += d; });
function waitReady() {
  return new Promise((resolve, reject) => {
    const t = setInterval(() => { if (out.includes('en ligne')) { clearInterval(t); resolve(); } }, 40);
    setTimeout(() => { clearInterval(t); reject(new Error(out || 'serveur muet')); }, 8000);
  });
}
function cookieOf(res) {
  const raw = res.headers.get('set-cookie') || '';
  const m = raw.match(/suivi_session=[^;]+/);
  assert.ok(m, 'cookie de session');
  return m[0];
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
    assert.equal(bad.status, 401);

    const open = await fetch(base + token, { redirect: 'manual' });
    assert.equal(open.status, 302);
    assert.equal(open.headers.get('location'), '/');
    const cookie = cookieOf(open);
    const appHtml = await (await fetch(base + '/', { headers: { cookie } })).text();
    assert.ok(appHtml.includes('dashboard.js'));
    assert.equal((await fetch(base + '/dashboard.js', { headers: { cookie } })).status, 200);
    assert.equal((await fetch(base + '/classeur.json', { headers: { cookie } })).status, 404);
    const me = await fetch(base + '/api/me', { headers: { cookie } });
    const body = await me.json();
    assert.equal(body.user.name, 'Thib');
    assert.equal(body.user.role, 'admin');
    assert.equal(body.user.email, undefined);

    const pasted = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lien: 'https://exemple.test' + token })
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

    const guestOpen = await fetch(base + createdBody.user.lien, { redirect: 'manual' });
    const guestCookie = cookieOf(guestOpen);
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
    const old = await fetch(base + createdBody.user.lien, { redirect: 'manual' });
    assert.equal(old.status, 401);
    const stale = await fetch(base + '/api/me', { headers: { cookie: guestCookie } });
    assert.equal(stale.status, 401);
    const fresh = await fetch(base + renewedBody.user.lien, { redirect: 'manual' });
    assert.equal(fresh.status, 302);

    console.log('acces.test.js : ok');
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); child.kill(); process.exit(1); });
