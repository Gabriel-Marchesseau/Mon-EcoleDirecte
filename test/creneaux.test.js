// Créneaux personnels de l'emploi du temps.
//
// Serveur : le VRAI proxy.js (serveur commun) dans un process à part, comme test/proxy.test.js, face à un
// faux EcoleDirecte qui ne donne l'emploi du temps d'un élève qu'à son propre jeton.
// Interface : le VRAI code d'app.js (grille et créneaux) dans un contexte `vm`, sans navigateur.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const forge = require('node-forge');

const ROOT = path.join(__dirname, '..');
const PRELOAD = `
const http = require('http'), https = require('https'), net = require('net');
https.request = (o, cb) => http.request({ host: '127.0.0.1', port: process.env.TEST_UPSTREAM, path: o.path, method: o.method, headers: o.headers }, cb);
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, cb) {
  return listen.call(this, 0, host, () => { process.send(this.address().port); cb(); });
};`;
const DROITS = { 'jeton-gabriel': '11', 'jeton-emilie': '12' };

let dir, donnees, upstream, port, proxy, journal = '', verifications = 0;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-creneaux-'));
  donnees = path.join(dir, 'donnees');
  fs.mkdirSync(donnees);
  fs.writeFileSync(path.join(dir, 'preload.js'), PRELOAD);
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
  fs.writeFileSync(path.join(dir, 'key.pem'), key);
  fs.writeFileSync(path.join(dir, 'cert.pem'), forge.pki.certificateToPem(cert));

  upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const eleve = /^\/v3\/E\/(\d+)\/emploidutemps/.exec(req.url)?.[1];
    if (!eleve) return res.end('{"code":200}');
    verifications++;
    const jeton = req.headers['x-token'];
    res.end(JSON.stringify({ code: jeton === 'perime' ? 520 : DROITS[jeton] === eleve ? 200 : 403, data: [] }));
  });
  await new Promise(ok => upstream.listen(0, '127.0.0.1', ok));

  const env = { ...process.env, MED_SHARED: '1', MED_DATA_DIR: donnees, TEST_UPSTREAM: String(upstream.address().port) };
  for (const nom of ['HTTP_MODE', 'DEBUG', 'MED_TLS_CERT', 'MED_TLS_KEY', 'MED_PID_FILE', 'STATE_DIRECTORY']) delete env[nom];
  proxy = spawn(process.execPath, ['-r', path.join(dir, 'preload.js'), path.join(ROOT, 'proxy.js')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  proxy.stdout.on('data', d => { journal += d; });
  proxy.stderr.on('data', d => { journal += d; });
  port = await new Promise((ok, ko) => { proxy.once('message', ok); proxy.once('exit', () => ko(new Error(journal))); });
});

after(() => {
  proxy.kill();
  upstream.close();
  upstream.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function appel(method, url, { jeton = 'jeton-gabriel', corps } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port, method, path: url, headers: jeton ? { 'x-token': jeton } : {}, rejectUnauthorized: false, agent: false }, res => {
      let texte = '';
      res.on('data', d => { texte += d; }).on('end', () => resolve({ status: res.statusCode, ...JSON.parse(texte) }));
    });
    req.on('error', reject);
    req.end(corps === undefined ? undefined : typeof corps === 'string' ? corps : JSON.stringify(corps));
  });
}
const CRENEAU = { id: 'creneau-0001', titre: 'Exposé d\'histoire', date: '2026-12-15', debut: '17:00', fin: '18:30', note: 'SECRET-NOTE', fait: false };
const fichier = () => path.join(donnees, 'creneaux-11.json');

test('ajout, modification et suppression, gardés dans un fichier par élève', async () => {
  assert.deepEqual((await appel('GET', '/creneaux/11')).data, []);
  assert.deepEqual((await appel('POST', '/creneaux/11', { corps: { ...CRENEAU, intrus: 'x' } })).data, [CRENEAU]);
  const second = { ...CRENEAU, id: 'creneau-0002', titre: 'Maths' };
  await appel('POST', '/creneaux/11', { corps: second });
  const modifie = await appel('POST', '/creneaux/11', { corps: { ...CRENEAU, fait: true } });
  assert.deepEqual(modifie.data, [{ ...CRENEAU, fait: true }, second], 'même identifiant : remplacé, pas doublé');
  assert.deepEqual(JSON.parse(fs.readFileSync(fichier(), 'utf8')), modifie.data);
  assert.deepEqual((await appel('DELETE', '/creneaux/11/creneau-0001')).data, [second]);
  assert.deepEqual((await appel('GET', '/creneaux/12', { jeton: 'jeton-emilie' })).data, []);
});

test('accès refusé sans jeton, sur un autre élève ou avec un jeton périmé : rien n\'est lu ni écrit', async () => {
  const avant = fs.readFileSync(fichier(), 'utf8');
  for (const [options, code] of [[{ jeton: '' }, 401], [{ jeton: 'jeton-emilie' }, 403], [{ jeton: 'inventé' }, 403], [{ jeton: 'perime' }, 520]]) {
    for (const [method, url, corps] of [['GET', '/creneaux/11'], ['POST', '/creneaux/11', CRENEAU], ['DELETE', '/creneaux/11/creneau-0002']]) {
      const r = await appel(method, url, { ...options, corps });
      assert.equal(r.status, code, `${method} ${options.jeton}`);
      assert.equal(r.data, undefined);
    }
  }
  assert.equal(fs.readFileSync(fichier(), 'utf8'), avant);
});

test('un accès accordé est retenu quelques minutes : pas un appel à EcoleDirecte par clic', async () => {
  await appel('GET', '/creneaux/11');
  const n = verifications;
  await appel('GET', '/creneaux/11');
  await appel('GET', '/creneaux/11');
  assert.equal(verifications, n);
});

test('saisies refusées', async () => {
  for (const [corps, code] of [
    ['pas du json', 400], [{ ...CRENEAU, titre: '  ' }, 400], [{ ...CRENEAU, titre: 'x'.repeat(101) }, 400],
    [{ ...CRENEAU, date: '2026-02-30' }, 400], [{ ...CRENEAU, debut: '18:00', fin: '17:00' }, 400],
    [{ ...CRENEAU, debut: '07:45' }, 400], [{ ...CRENEAU, fin: '22:15' }, 400], [{ ...CRENEAU, id: '../x' }, 400],
    [{ ...CRENEAU, note: 'x'.repeat(1001) }, 400], ['x'.repeat(20000), 413],
  ]) {
    const r = await appel('POST', '/creneaux/11', { corps });
    assert.equal(r.status, code, JSON.stringify(corps).substring(0, 80));
  }
  assert.equal((await appel('PUT', '/creneaux/11')).status, 405);
});

test('fichier abîmé : erreur, jamais écrasé, et le contenu des créneaux ne va pas au journal', async () => {
  fs.writeFileSync(fichier(), '{abîmé');
  assert.equal((await appel('GET', '/creneaux/11')).status, 500);
  assert.equal((await appel('POST', '/creneaux/11', { corps: CRENEAU })).status, 500);
  assert.equal(fs.readFileSync(fichier(), 'utf8'), '{abîmé');
  assert.doesNotMatch(journal, /SECRET/);
});

// ── Grille (vrai code d'app.js) ─────────────────────────────────────────────

const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const debut = APP.indexOf("const EDT_START_H = 8");
const fin = APP.indexOf('function switchTab(', debut);
assert.ok(debut > 0 && fin > debut, 'bloc de la grille introuvable dans app.js');

function grille(perso, cours = []) {
  const context = vm.createContext({ isFerie: () => false, setInterval: () => 1, document: {} });
  vm.runInContext(APP.slice(debut, fin), context);
  context.entrees = { cours, perso };
  return vm.runInContext('renderEdtGrid(entrees.cours, new Date(2026, 11, 14), entrees.perso)', context);
}
const colonnes = html => Number(/repeat\((\d),/.exec(html)[1]);
const heures = html => [...html.matchAll(/>(\d+)h<\/div>/g)].map(m => Number(m[1]));
const perso = (date, debutH, finH, extra = {}) => ({ id: `creneau-${date}-${debutH}`, titre: 'Travail', date, debut: debutH, fin: finH, ...extra });

test('grille : 5 jours de 8h à 18h tant qu\'aucun créneau ne dépasse', () => {
  for (const html of [grille(null), grille([]), grille([perso('2026-12-15', '12:00', '13:00'), perso('2026-12-22', '20:00', '21:00')])]) {
    assert.equal(colonnes(html), 5);
    assert.deepEqual([heures(html)[0], heures(html).at(-1)], [8, 17]);
  }
});

test('grille : prolongée jusqu\'à l\'heure de fin du dernier créneau de la semaine', () => {
  assert.equal(heures(grille([perso('2026-12-15', '19:00', '20:15')])).at(-1), 20);
  assert.equal(heures(grille([perso('2026-12-18', '21:00', '22:00')])).at(-1), 21);
});

test('grille : samedi ou dimanche seulement s\'ils portent un créneau', () => {
  const samedi = grille([perso('2026-12-19', '10:00', '11:00')]);
  assert.equal(colonnes(samedi), 6);
  assert.match(samedi, /Sam/);
  assert.doesNotMatch(samedi, /Dim/);
  const dimanche = grille([perso('2026-12-20', '10:00', '11:00')]);
  assert.equal(colonnes(dimanche), 6);
  assert.match(dimanche, /Dim/);
  // Le dimanche précédent, rendu par EcoleDirecte dans la plage demandée, n'y apparaît pas
  const veille = grille([perso('2026-12-20', '10:00', '11:00')], [{ start_date: '2026-12-13 10:00', end_date: '2026-12-13 11:00', text: 'VEILLE', typeCours: 'COURS', salle: '', classe: '' }]);
  assert.doesNotMatch(veille, /VEILLE/);
});

test('grille : un créneau qui chevauche un cours se place à côté, titre échappé', () => {
  const cours = [{ id: 1, start_date: '2026-12-15 10:00', end_date: '2026-12-15 11:00', text: 'MATHS', typeCours: 'COURS', salle: '', classe: '', color: '#ff0000' }];
  const html = grille([perso('2026-12-15', '10:30', '11:30', { titre: '<img src=x>', fait: true })], cours);
  assert.equal(html.match(/width:calc\(50% - 4px\)/g).length, 2);
  assert.match(html, /edt-perso fait/);
  assert.match(html, /<span class="creneau-coche">✓<\/span> &lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img/);
});

test('grille : on ne peut toucher un espace libre que sur un compte élève', () => {
  assert.doesNotMatch(grille(null), /edtSlotClick/);
  assert.equal(grille([]).match(/data-date="2026-12-1\d" onclick="edtSlotClick/g).length, 5);
});
