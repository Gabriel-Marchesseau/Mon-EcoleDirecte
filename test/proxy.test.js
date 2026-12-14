// proxy.js : proxy local (une personne) et serveur commun (MED_SHARED=1, une session par navigateur).
//
// Le VRAI proxy.js est lance dans un process a part, depuis un dossier temporaire (il lit cert.pem et
// key.pem dans le dossier courant). Un script charge avant lui (`node -r`) detourne seulement :
//   - le port 3131, remplace par un port libre (le proxy de la machine peut tourner pendant les tests) ;
//   - https.request, redirige vers un faux EcoleDirecte local (aucun appel a Internet) ;
//   - le delai de 30 s, raccourci.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const forge = require('node-forge');

const ROOT = path.join(__dirname, '..');
const PRELOAD = `
const http = require('http'), https = require('https'), net = require('net');
https.request = (o, cb) => {
  const req = http.request({ host: '127.0.0.1', port: process.env.TEST_UPSTREAM, path: o.path, method: o.method,
    headers: { ...o.headers, 'x-test-host': o.hostname } }, cb);
  const setTimeout = req.setTimeout.bind(req);
  req.setTimeout = (ms, fn) => { req.setHeader('x-test-delai', ms); return setTimeout(ms / 60, fn); };
  return req;
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, cb) {
  return listen.call(this, 0, host, () => { process.send({ port: this.address().port, address: this.address().address }); cb(); });
};`;

let dir, upstream, calls;
let gtkCount = 0;
const running = [];

function selfSigned() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const cert = forge.pki.createCertificate();
  const forgeKey = forge.pki.privateKeyFromPem(key);
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 86400000);
  cert.setSubject([{ name: 'commonName', value: 'test' }]);
  cert.setIssuer([{ name: 'commonName', value: 'test' }]);
  cert.sign(forgeKey, forge.md.sha256.create());
  return { key, cert: forge.pki.certificateToPem(cert) };
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-proxy-'));
  fs.writeFileSync(path.join(dir, 'preload.js'), PRELOAD);
  const { key, cert } = selfSigned();
  for (const name of ['key.pem', 'commun-key.pem']) fs.writeFileSync(path.join(dir, name), key);
  for (const name of ['cert.pem', 'commun-cert.pem']) fs.writeFileSync(path.join(dir, name), cert);
  // Faux EcoleDirecte : un GTK different a chaque GET gtk=1, et note ce qu'il recoit.
  upstream = http.createServer((req, res) => {
    calls.push({ host: req.headers['x-test-host'], url: req.url, gtk: req.headers['x-gtk'], cookie: req.headers.cookie, token: req.headers['x-token'],
      delai: req.headers['x-test-delai'], type: req.headers['content-type'] });
    if (req.url.includes('muet')) return;
    if (req.url.includes('gtk=1')) res.setHeader('Set-Cookie', [`GTK=gtk${++gtkCount}; path=/`, `sid=s${gtkCount}; path=/`]);
    if (req.url.startsWith('/cas/')) { res.writeHead(302, { Location: 'https://manuel.example/?ticket=SECRET-TICKET' }); return res.end(); }
    res.setHeader('Content-Type', 'application/json');
    if (req.url.includes('televersement')) {
      const hash = crypto.createHash('sha256');
      req.on('data', d => hash.update(d)).on('end', () => res.end(JSON.stringify({ code: 200, sha: hash.digest('hex') })));
      return;
    }
    res.end('{"code":200}');
  });
  await new Promise(ok => upstream.listen(0, '127.0.0.1', ok));
});

after(() => {
  running.forEach(p => p.child.kill());
  upstream.close();
  upstream.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function start(env) {
  calls = [];
  const base = { ...process.env };
  for (const name of ['HTTP_MODE', 'DEBUG', 'MED_SHARED', 'MED_TLS_CERT', 'MED_TLS_KEY', 'MED_PID_FILE']) delete base[name];
  const child = spawn(process.execPath, ['-r', path.join(dir, 'preload.js'), path.join(ROOT, 'proxy.js')], {
    cwd: dir, env: { ...base, TEST_UPSTREAM: String(upstream.address().port), ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  const p = { child, output: '' };
  child.stdout.on('data', d => { p.output += d; });
  child.stderr.on('data', d => { p.output += d; });
  p.exit = new Promise(ok => child.on('exit', ok));
  running.push(p);
  const ready = await Promise.race([new Promise(ok => child.once('message', ok)), p.exit.then(code => ({ code }))]);
  Object.assign(p, ready, { secure: env.HTTP_MODE !== '1' });
  return p;
}
const SHARED = { MED_SHARED: '1', MED_TLS_CERT: 'commun-cert.pem', MED_TLS_KEY: 'commun-key.pem' };

function call(p, url, { method = 'GET', headers = {}, body, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = (p.secure ? https : http).request({ host, port: p.port, path: url, method, headers, rejectUnauthorized: false, agent: false }, res => {
      let text = '';
      res.on('data', d => { text += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const cookieOf = r => r.headers['set-cookie']?.[0].split(';')[0];
const lan = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address;

test('serveur commun : deux personnes qui se connectent en meme temps gardent chacune leurs cookies et leur GTK', async () => {
  const p = await start(SHARED);
  const [a, b] = await Promise.all([call(p, '/'), call(p, '/')]);
  const [cookieA, cookieB] = [cookieOf(a), cookieOf(b)];
  assert.match(cookieA, /^__Host-med_sid=[0-9a-f]{32}$/);
  assert.notEqual(cookieA, cookieB);
  assert.match(a.headers['set-cookie'][0], /; Path=\/; Secure; HttpOnly; SameSite=Lax$/);

  const gtkA = (await call(p, '/v3/login.awp?gtk=1', { headers: { cookie: cookieA } })).headers['x-gtk-value'];
  const gtkB = (await call(p, '/v3/login.awp?gtk=1', { headers: { cookie: cookieB } })).headers['x-gtk-value'];
  assert.ok(gtkA && gtkB && gtkA !== gtkB);

  // B s'est connecte apres A : les appels de A doivent quand meme partir avec la session de A.
  calls = [];
  const again = await call(p, '/v3/a', { method: 'POST', headers: { cookie: cookieA }, body: 'data={}' });
  await call(p, '/v3/b', { method: 'POST', headers: { cookie: cookieB }, body: 'data={}' });
  assert.deepEqual(calls.map(c => [c.url, c.gtk]), [['/v3/a', gtkA], ['/v3/b', gtkB]]);
  assert.ok(calls[0].cookie.includes(`GTK=${gtkA}`) && !calls[0].cookie.includes('med_sid'), 'cookie du proxy jamais transmis');
  assert.equal(again.headers['set-cookie'], undefined, 'meme session gardee');
});

test('serveur commun : apres un redemarrage, les requetes simultanees d\'un navigateur refont une seule session', async () => {
  const p = await start(SHARED);
  assert.equal(calls.length, 0, 'aucune session au demarrage');
  const cookie = `__Host-med_sid=${'a'.repeat(32)}`; // recu d'un proxy arrete depuis
  await Promise.all(['/v3/1', '/v3/2', '/v3/3'].map(url => call(p, url, { method: 'POST', headers: { cookie, 'x-token': 't' }, body: 'data={}' })));
  assert.equal(calls.filter(c => c.url.includes('gtk=1')).length, 1);
  const rest = calls.filter(c => !c.url.includes('gtk=1'));
  assert.equal(rest.length, 3);
  assert.equal(new Set(rest.map(c => c.gtk)).size, 1);
  assert.ok(rest[0].gtk);
});

test('serveur commun : arret refuse depuis un autre appareil, meme avec des en-tetes trompeurs', { skip: !lan && 'pas de reseau' }, async () => {
  const p = await start(SHARED);
  assert.equal(p.address, '0.0.0.0');
  const r = await call(p, '/shutdown', { method: 'POST', host: lan, headers: { host: 'localhost', 'x-forwarded-for': '127.0.0.1' } });
  assert.equal(r.status, 403);
  await new Promise(ok => setTimeout(ok, 400));
  assert.equal((await call(p, '/md5?s=x')).status, 200, 'toujours en route');
});

test('serveur commun : aucun autre site ne peut l\'utiliser (pas de CORS)', async () => {
  const p = await start(SHARED);
  for (const [url, method] of [['/', 'GET'], ['/v3/x', 'POST'], ['/v3/x', 'OPTIONS'], ['/md5?s=x', 'GET'], ['/manifest.webmanifest', 'GET']]) {
    const r = await call(p, url, { method });
    assert.deepEqual(Object.keys(r.headers).filter(h => h.startsWith('access-control')), [], `${method} ${url}`);
  }
});

test('serveur commun : /cas-redirect n\'envoie le jeton qu\'a EcoleDirecte, et ne l\'ecrit pas dans le journal', async () => {
  const p = await start(SHARED);
  const cas = url => call(p, `/cas-redirect?url=${encodeURIComponent(url)}`, { headers: { 'x-token': 'SECRET-JETON' } });
  for (const url of ['https://mechant.example/cas/', 'http://api.ecoledirecte.com/cas/', 'https://ecoledirecte.com.mechant.example/cas/', 'https://xecoledirecte.com/cas/']) {
    const r = await cas(url);
    assert.equal(r.status, 403, url);
    assert.equal(JSON.parse(r.text).url, undefined);
  }
  assert.equal(calls.length, 0, 'rien n\'est parti');
  const ok = await cas('https://api.ecoledirecte.com/cas/goToService');
  assert.deepEqual(JSON.parse(ok.text), { url: 'https://manuel.example/?ticket=SECRET-TICKET' });
  assert.equal(calls[0].token, 'SECRET-JETON');
  assert.match(p.output, /\[CAS\] POST api\.ecoledirecte\.com\/cas\/goToService/);
  assert.doesNotMatch(p.output, /SECRET/);
});

test('serveur commun : bouton d\'arret masque, consignes Wi-Fi/VPN, manifest a son adresse', async () => {
  const p = await start(SHARED);
  assert.match((await call(p, '/')).text, /<body data-shared="1">/);
  assert.match((await call(p, '/installation')).text, /<body data-shared="1">/);
  assert.match((await call(p, '/sw.js')).text, /const SHARED = '1' === '1'/);
  assert.match((await call(p, '/style.css')).text, /body\[data-shared="1"\] \.shutdown-btn \{ display: none; \}/);
  for (const file of ['ecoledirecte.html', 'app.js']) {
    for (const button of fs.readFileSync(path.join(ROOT, file), 'utf8').match(/<button[^>]*onclick="shutdownApp\(\)"/g)) {
      assert.match(button, /class="[^"]*\bshutdown-btn\b/, file);
    }
  }
  const related = async host => JSON.parse((await call(p, '/manifest.webmanifest', { headers: { host } })).text).related_applications[0].url;
  assert.equal(await related('ecole.exemple.org:3131'), 'https://ecole.exemple.org:3131/manifest.webmanifest');
  assert.equal(await related('a"b/c'), 'http://localhost:3131/manifest.webmanifest', 'en-tete douteux ignore');
});

test('serveur commun : refuse de demarrer sans HTTPS', async () => {
  const p = await start({ MED_SHARED: '1', HTTP_MODE: '1' });
  assert.equal(p.code, 1);
  assert.match(p.output, /exige HTTPS/);
  assert.equal((await start({ MED_SHARED: '1', MED_TLS_CERT: 'absent.pem' })).code, 1);
});

test('serveur commun : piece jointe envoyee octet pour octet, avec la session du navigateur et un delai plus long', async () => {
  const p = await start(SHARED);
  const cookie = cookieOf(await call(p, '/'));
  const body = crypto.randomBytes(300000);
  const type = 'multipart/form-data; boundary=x';
  const r = await call(p, '/v3/televersement.awp?verbe=post', { method: 'POST', headers: { cookie, 'content-type': type }, body });
  assert.equal(JSON.parse(r.text).sha, crypto.createHash('sha256').update(body).digest('hex'));
  await call(p, '/v3/x', { method: 'POST', headers: { cookie }, body: 'data={}' });
  const [upload, normal] = calls.filter(c => !c.url.includes('gtk=1'));
  assert.equal(upload.type, type);
  assert.ok(upload.gtk && upload.gtk === normal.gtk);
  assert.deepEqual([upload.delai, normal.delai], ['300000', '30000']);
});

test('EcoleDirecte muet : erreur 502 au lieu d\'une attente sans fin', { timeout: 10000 }, async () => {
  const p = await start({ HTTP_MODE: '1' });
  const r = await call(p, '/v3/muet', { method: 'POST', body: 'data={}' });
  assert.equal(r.status, 502);
  assert.match(r.text, /ne répond pas/);
});

test('adresse invalide : 400, le proxy ne s\'arrete pas', async () => {
  const p = await start({ HTTP_MODE: '1' });
  assert.equal((await call(p, '//')).status, 400);
  assert.equal((await call(p, '/md5?s=x')).status, 200);
});

// PC et telephones : rien ne doit changer sans MED_SHARED.
for (const [mode, env] of [['HTTPS (Windows)', {}], ['HTTP (Termux)', { HTTP_MODE: '1' }]]) {
  test(`proxy local en ${mode} : 127.0.0.1, une seule session sans cookie, CORS et arret comme avant`, async () => {
    const p = await start(env);
    assert.equal(p.address, '127.0.0.1');
    const home = await call(p, '/');
    assert.equal(home.headers['set-cookie'], undefined);
    assert.match(home.text, /<body data-shared="">/);
    assert.equal(home.headers['access-control-allow-origin'], '*');
    assert.match((await call(p, '/sw.js')).text, /const SHARED = '' === '1'/);
    assert.equal(JSON.parse((await call(p, '/manifest.webmanifest')).text).related_applications[0].url, 'http://localhost:3131/manifest.webmanifest');

    const login = await call(p, '/v3/login.awp?gtk=1');
    calls = [];
    const other = await call(p, '/v3/x', { method: 'POST', body: 'data={}' });
    assert.equal(calls[0].gtk, login.headers['x-gtk-value']);
    assert.equal(other.headers['access-control-allow-origin'], '*');
    assert.equal(other.headers['set-cookie'], undefined);

    assert.deepEqual(JSON.parse((await call(p, '/shutdown', { method: 'POST' })).text), { ok: true });
    assert.equal(await p.exit, 0);
  });
}
