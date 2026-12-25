// Notifications : chiffrement Web Push (web-push.js), routes et rappels de créneaux (push-serveur.js).
// Aucun appel à Internet : l'envoi est remplacé, ou https.request détourné pour le vrai proxy.js.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const webPush = require('../web-push');
const { creerPush, aRappeler, heureDeParis } = require('../push-serveur');

const ROOT = path.join(__dirname, '..');

test('chiffrement : vecteur de la RFC 8291 (annexe A), octet pour octet', () => {
  const corps = webPush.chiffrer('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { privee: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', sel: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(corps.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('signature VAPID : vérifiable avec la clé publique, adressée au seul service visé', () => {
  const cles = webPush.nouvellesCles();
  const [, jwt, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(webPush.signature('https://fcm.googleapis.com/fcm/send/abc', cles));
  assert.equal(k, cles.publique);
  const [entete, contenu, signe] = jwt.split('.');
  const point = Buffer.from(k, 'base64url');
  const publique = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${entete}.${contenu}`), { key: publique, dsaEncoding: 'ieee-p1363' }, Buffer.from(signe, 'base64url')));
  const lu = JSON.parse(Buffer.from(contenu, 'base64url'));
  assert.equal(lu.aud, 'https://fcm.googleapis.com');
  assert.ok(lu.exp > Date.now() / 1000 && lu.exp <= Date.now() / 1000 + 24 * 3600);
});

test('le serveur n\'envoie qu\'aux services de notification connus', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://db5p.notify.windows.com/w/?token=x', 'https://web.push.apple.com/x']) {
    assert.ok(webPush.adresseAutorisee(ok), ok);
  }
  for (const non of ['http://fcm.googleapis.com/x', 'https://192.168.1.254/api', 'https://localhost:3131/shutdown', 'https://fcm.googleapis.com.mechant.example/x', 'https://fcm.googleapis.com:8443/x', 'pas une adresse']) {
    assert.ok(!webPush.adresseAutorisee(non), non);
  }
});

const CRENEAU = { id: 'creneau-0001', titre: 'Exposé', date: '2026-12-15', debut: '17:00', fin: '18:00', note: '', fait: false };
const a = heure => Date.parse(`2026-12-15T${heure}+01:00`); // heure de Paris en hiver

test('heure de Paris, été comme hiver, quel que soit le fuseau de la machine', () => {
  assert.equal(heureDeParis(Date.parse('2026-12-15T16:00:00Z')), Date.parse('2026-12-15T17:00:00Z'));
  assert.equal(heureDeParis(Date.parse('2026-07-15T16:00:00Z')), Date.parse('2026-07-15T18:00:00Z'));
});

test('moment du rappel : du délai choisi jusqu\'au début, jamais un créneau fait', () => {
  const dus = (heure, delai, c = CRENEAU) => aRappeler([c], delai, a(heure)).length;
  assert.deepEqual([dus('16:44', 15), dus('16:45', 15), dus('16:59', 15), dus('17:00', 15)], [0, 1, 1, 0]);
  assert.deepEqual([dus('16:59', 0), dus('17:00', 0), dus('17:04', 0), dus('17:05', 0)], [0, 1, 1, 0]);
  assert.equal(dus('16:50', 15, { ...CRENEAU, fait: true }), 0);
});

// ── Routes et rappels ──────────────────────────────────────────────────────
const abonne = (nom = 'tel') => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${nom}`,
  p256dh: crypto.createECDH('prime256v1').generateKeys().toString('base64url'),
  auth: crypto.randomBytes(16).toString('base64url'),
});
const DROITS = { 'jeton-gabriel': '11', 'jeton-emilie': '12' };

let dir, serveur, push, envois, journal, horloge, reponseService;
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-push-'));
  envois = []; journal = []; horloge = a('12:00'); reponseService = () => 201;
  push = creerPush({
    dossier: dir,
    verifierAcces: async (req, res, eleveId) => DROITS[req.headers['x-token']] === eleveId ? 200 : 403,
    journal: m => journal.push(m),
    envoyer: async (appareil, charge, cles, duree) => { envois.push({ appareil: appareil.endpoint.split('/').pop(), charge, duree }); return reponseService(appareil); },
    maintenant: () => horloge,
  });
  serveur = http.createServer(async (req, res) => { if (!await push.route(req, res, req.url)) res.end('autre'); });
  await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
});
afterEach(() => {
  serveur.close();
  serveur.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function appel(url, corps, jeton = 'jeton-gabriel') {
  const resp = await fetch(`http://127.0.0.1:${serveur.address().port}${url}`, {
    method: corps === undefined ? 'GET' : 'POST',
    headers: jeton ? { 'x-token': jeton } : {},
    body: typeof corps === 'string' ? corps : JSON.stringify(corps),
  });
  return resp.json();
}
const creneaux = (liste, eleve = '11') => fs.writeFileSync(path.join(dir, `creneaux-${eleve}.json`), JSON.stringify(liste));
const stock = () => JSON.parse(fs.readFileSync(path.join(dir, 'push-abonnements.json'), 'utf8'));

test('clé publique stable ; abonnement, préférences et désabonnement', async () => {
  const cle = (await appel('/push/cle', undefined, null)).data.cle;
  assert.equal(Buffer.from(cle, 'base64url').length, 65);
  assert.equal((await appel('/push/cle', undefined, null)).data.cle, cle);

  const tel = abonne();
  assert.deepEqual((await appel('/push/11/etat', { endpoint: tel.endpoint })).data, { preferences: { creneaux: true, delai: 15 }, abonne: false });
  assert.equal((await appel('/push/11', { appareil: tel, preferences: { delai: 30 } })).data.abonne, true);
  assert.deepEqual((await appel('/push/11/etat', { endpoint: tel.endpoint })).data, { preferences: { creneaux: true, delai: 30 }, abonne: true });
  // Désabonnement sans jeton (session expirée)
  assert.equal((await appel('/push/desabonner', { endpoint: tel.endpoint }, null)).code, 200);
  assert.deepEqual(stock()['11'].appareils, []);
});

test('refus : sans jeton, élève d\'un autre, adresse inconnue, clés ou délai invalides', async () => {
  const tel = abonne();
  assert.equal((await appel('/push/11', { appareil: tel }, null)).code, 401);
  assert.equal((await appel('/push/12', { appareil: tel })).code, 403);
  assert.equal((await appel('/push/11', { appareil: { ...tel, endpoint: 'https://192.168.1.254/api' } })).code, 400);
  assert.equal((await appel('/push/11', { appareil: { ...tel, auth: 'court' } })).code, 400);
  assert.equal((await appel('/push/11', { preferences: { delai: 7 } })).code, 400);
  assert.equal((await appel('/push/11', 'pas du json')).code, 400);
  assert.equal((await appel('/push/11/essai', { endpoint: tel.endpoint })).code, 404);
  assert.ok(!fs.existsSync(path.join(dir, 'push-abonnements.json')));
});

test('un appareil ne reçoit que le dernier compte qui l\'a abonné', async () => {
  const tel = abonne();
  await appel('/push/11', { appareil: tel });
  await appel('/push/12', { appareil: tel }, 'jeton-emilie');
  assert.deepEqual([stock()['11'].appareils.length, stock()['12'].appareils.length], [0, 1]);
});

test('notification d\'essai', async () => {
  const tel = abonne();
  await appel('/push/11', { appareil: tel });
  assert.equal((await appel('/push/11/essai', { endpoint: tel.endpoint })).code, 200);
  assert.equal(envois.length, 1);
  reponseService = () => 403;
  assert.equal((await appel('/push/11/essai', { endpoint: tel.endpoint })).code, 502);
});

test('rappel envoyé une seule fois à chaque appareil du compte ; de nouveau si le créneau est déplacé', async () => {
  creneaux([CRENEAU]);
  await appel('/push/11', { appareil: abonne('tel') });
  await appel('/push/11', { appareil: abonne('tablette') });
  await push.verifier();
  assert.equal(envois.length, 0, 'trop tôt');
  horloge = a('16:45');
  await push.verifier();
  await push.verifier();
  assert.deepEqual(envois.map(e => e.appareil), ['tel', 'tablette']);
  assert.deepEqual(envois[0].charge, { titre: 'Exposé', corps: 'Dans 15 min · 17:00 – 18:00', tag: 'creneau-creneau-0001', url: '/edt', date: '2026-12-15' });
  assert.equal(envois[0].duree, 900);
  creneaux([{ ...CRENEAU, debut: '17:10' }]);
  horloge = a('16:56');
  await push.verifier();
  assert.equal(envois.length, 4);
});

test('rappels désactivés : rien ne part', async () => {
  creneaux([CRENEAU]);
  await appel('/push/11', { appareil: abonne(), preferences: { creneaux: false } });
  horloge = a('16:50');
  await push.verifier();
  assert.equal(envois.length, 0);
});

test('service injoignable : nouvel essai à la minute suivante ; abonnement disparu : appareil retiré', async () => {
  creneaux([CRENEAU]);
  await appel('/push/11', { appareil: abonne() });
  horloge = a('16:45');
  reponseService = () => { throw new Error('réseau coupé'); };
  await push.verifier();
  reponseService = () => 201;
  await push.verifier();
  await push.verifier();
  assert.equal(envois.length, 2);
  assert.match(journal.join(), /réseau coupé/);

  creneaux([{ ...CRENEAU, id: 'creneau-0002' }]);
  reponseService = () => 410;
  await push.verifier();
  assert.deepEqual(stock()['11'].appareils, []);
  assert.doesNotMatch(journal.join(), /fcm|Exposé/, 'ni adresse d\'abonnement ni titre dans le journal');
});

test('un fichier de créneaux abîmé n\'arrête pas les rappels des autres élèves', async () => {
  await appel('/push/11', { appareil: abonne('gabriel') });
  await appel('/push/12', { appareil: abonne('emilie') }, 'jeton-emilie');
  fs.writeFileSync(path.join(dir, 'creneaux-11.json'), '{ abîmé');
  creneaux([CRENEAU], '12');
  horloge = a('16:45');
  await push.verifier();
  assert.deepEqual(envois.map(e => e.appareil), ['emilie']);
});

test('envoi réel : requête chiffrée et signée vers le service de l\'abonnement', async () => {
  const https = require('node:https');
  const vraie = https.request;
  let recu;
  https.request = (options, cb) => {
    const req = new (require('node:events'))();
    req.setTimeout = () => {};
    req.end = corps => {
      recu = { options, corps };
      const res = new (require('node:events'))();
      res.resume = () => setImmediate(() => res.emit('end'));
      res.statusCode = 201;
      cb(res);
    };
    return req;
  };
  try {
    assert.equal(await webPush.envoyer(abonne('xyz'), { titre: 'SECRET' }, webPush.nouvellesCles(), 600), 201);
  } finally { https.request = vraie; }
  assert.equal(recu.options.hostname, 'fcm.googleapis.com');
  assert.equal(recu.options.path, '/fcm/send/xyz');
  assert.equal(recu.options.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(recu.options.headers.TTL, '600');
  assert.match(recu.options.headers.Authorization, /^vapid t=/);
  assert.ok(!recu.corps.includes('SECRET'));
});

test('le proxy sert notifications.js, branche les routes et démarre les rappels', () => {
  const proxy = fs.readFileSync(path.join(ROOT, 'proxy.js'), 'utf8');
  assert.match(proxy, /'\/notifications\.js': 'notifications\.js'/);
  assert.match(proxy, /await push\.route\(req, res, parsedUrl\.pathname\)/);
  assert.match(proxy, /if \(push\) push\.demarrer\(\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'ecoledirecte.html'), 'utf8'), /app\.js\?v=__VERSION__"><\/script>\s*<script src="\/notifications\.js/);
});
