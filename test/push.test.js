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
const { creerCoffre } = require('../coffre');
const { creerClientEd, texte } = require('../veilleur-ed');
const vm = require('node:vm');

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

const etatDe = async endpoint => (await appel('/push/appareil', { endpoint }, null)).data;

test('clé publique stable ; abonnement, réglages et désabonnement', async () => {
  const cle = (await appel('/push/cle', undefined, null)).data.cle;
  assert.equal(Buffer.from(cle, 'base64url').length, 65);
  assert.equal((await appel('/push/cle', undefined, null)).data.cle, cle);

  const tel = abonne();
  assert.equal((await etatDe(tel.endpoint)).abonne, false);
  assert.equal((await appel('/push/11', { appareil: tel, preferences: { delai: 30 } })).data.abonne, true);
  const e = await etatDe(tel.endpoint);
  assert.deepEqual([e.abonne, e.creneaux, e.messages, e.delai], [true, true, false, 30]);
  // Réglages et désabonnement sans jeton (session expirée)
  assert.equal((await appel('/push/appareil', { endpoint: tel.endpoint, delai: 5, creneaux: false }, null)).data.delai, 5);
  assert.equal((await etatDe(tel.endpoint)).creneaux, false);
  assert.equal((await appel('/push/desabonner', { endpoint: tel.endpoint }, null)).code, 200);
  assert.deepEqual(stock()['11'].appareils, []);
});

test('refus : sans jeton, élève d\'un autre, adresse inconnue, clés ou délai invalides', async () => {
  const tel = abonne();
  assert.equal((await appel('/push/11', { appareil: tel }, null)).code, 401);
  assert.equal((await appel('/push/12', { appareil: tel })).code, 403);
  assert.equal((await appel('/push/11', { appareil: { ...tel, endpoint: 'https://192.168.1.254/api' } })).code, 400);
  assert.equal((await appel('/push/11', { appareil: { ...tel, auth: 'court' } })).code, 400);
  assert.equal((await appel('/push/11', { appareil: tel, preferences: { delai: 7 } })).code, 400);
  assert.equal((await appel('/push/11', 'pas du json')).code, 400);
  assert.equal((await appel('/push/appareil/essai', { endpoint: tel.endpoint })).code, 404);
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
  assert.equal((await appel('/push/appareil/essai', { endpoint: tel.endpoint })).code, 200);
  assert.equal(envois.length, 1);
  reponseService = () => 403;
  assert.equal((await appel('/push/appareil/essai', { endpoint: tel.endpoint })).code, 502);
});

test('fichier du lot 1 : les abonnés gardent leurs rappels', async () => {
  const tel = abonne();
  fs.writeFileSync(path.join(dir, 'push-abonnements.json'), JSON.stringify({ 11: { preferences: { creneaux: true, delai: 15 }, appareils: [tel], envoyes: {} } }));
  creneaux([CRENEAU]);
  horloge = a('16:45');
  await push.verifier();
  assert.equal(envois.length, 1);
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
  const tel = abonne();
  await appel('/push/11', { appareil: tel });
  await appel('/push/appareil', { endpoint: tel.endpoint, creneaux: false });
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

// ── Nouveaux messages ──────────────────────────────────────────────────────
const SECRETS = { identifiant: 'SECRET-ID', motdepasse: 'SECRET-MDP', fa: [{ cn: 'SECRET-CN', cv: 'SECRET-CV' }] };
let ed, cleCoffre;

function fauxEd() {
  const f = { boite: [{ cle: '1', lu: false, de: 'Mme Ancienne', objet: 'Déjà là' }], codeLogin: 200, connexions: [], lectures: [], jetonValide: true, panne: false, eleve: false,
    enfants: [{ id: '11', prenom: 'Gabriel' }, { id: '12', prenom: 'Emilie' }], donnees: {} };
  f.connecter = async secrets => {
    if (f.panne) throw new Error('réseau coupé');
    f.connexions.push(secrets);
    f.jetonValide = true;
    return f.codeLogin === 200 ? { code: 200, connexion: { id: f.eleve ? 11 : 7, eleve: f.eleve, enfants: f.eleve ? [{ id: '11', prenom: '' }] : f.enfants } } : { code: f.codeLogin, message: 'refus' };
  };
  const rendre = (tache, elements) => { f.lectures.push(tache); return f.jetonValide ? { code: 200, elements } : { code: 520 }; };
  f.messages = async () => rendre('messages', f.boite);
  for (const type of ['notes', 'devoirs', 'cours']) f[type] = async (c, eleve) => rendre(`${type}:${eleve}`, f.donnees[`${type}:${eleve}`] || []);
  return f;
}
function demarrerMessages() {
  ed = fauxEd();
  cleCoffre ||= crypto.randomBytes(32);
  push = creerPush({
    dossier: dir, journal: m => journal.push(m), ed, coffre: creerCoffre({ dossier: dir, cle: cleCoffre }),
    verifierAcces: async () => 200,
    envoyer: async (appareil, charge) => { envois.push({ appareil: appareil.endpoint.split('/').pop(), charge }); return reponseService(appareil); },
    maintenant: () => horloge,
  });
}
const activer = (tel, demande = { messages: true }) => appel('/push/compte', { appareil: tel, ...SECRETS, ...demande }, null);
const coffreBrut = () => fs.readFileSync(path.join(dir, 'coffre.json'), 'utf8');
const plusTard = async (minutes = 15) => { horloge += minutes * 60000; await push.relever(); };
const nouveau = (id, extra) => ({ cle: String(id), lu: false, de: 'M. Prof', objet: 'Sortie SECRETE', ...extra });

test('messages : identifiants vérifiés puis chiffrés, les messages déjà là ne sont pas annoncés', async () => {
  demarrerMessages();
  const tel = abonne();
  const r = await activer(tel);
  assert.deepEqual([r.code, r.data.messages, r.data.creneaux], [200, true, false]);
  assert.doesNotMatch(coffreBrut() + fs.readFileSync(path.join(dir, 'push-abonnements.json'), 'utf8'), /SECRET/);
  await plusTard();
  assert.equal(envois.length, 0);
});

test('nouveau message : annoncé une fois, sans contenu sauf si demandé ; pas les messages lus', async () => {
  demarrerMessages();
  const tel = abonne();
  await activer(tel);
  ed.boite = [nouveau(2), nouveau(3, { lu: true }), ...ed.boite];
  await plusTard(5);
  assert.equal(envois.length, 0, 'moins de 15 minutes');
  await plusTard(10);
  await plusTard();
  assert.equal(envois.length, 1);
  assert.equal(envois[0].charge.titre, 'Nouveau message');
  assert.doesNotMatch(JSON.stringify(envois[0].charge), /SECRETE|Prof/);
  assert.equal(envois[0].charge.url, '/messages?maj');

  await appel('/push/appareil', { endpoint: tel.endpoint, apercu: true });
  ed.boite = [nouveau(4), nouveau(5), ...ed.boite];
  await plusTard();
  assert.equal(envois[1].charge.titre, '2 nouveaux messages');
  assert.match(envois[1].charge.corps, /M\. Prof : Sortie SECRETE/);
});

test('envoi impossible : le message est annoncé au passage suivant', async () => {
  demarrerMessages();
  await activer(abonne());
  ed.boite = [nouveau(2), ...ed.boite];
  reponseService = () => 500;
  await plusTard();
  reponseService = () => 201;
  await plusTard();
  await plusTard();
  assert.equal(envois.length, 2);
});

test('rien entre 21 h et 7 h', async () => {
  demarrerMessages();
  await activer(abonne());
  ed.boite = [nouveau(2), ...ed.boite];
  horloge = a('20:50');
  await plusTard(20); // 21:10
  horloge = a('05:00') + 24 * 3600000; // le lendemain
  await push.relever();
  assert.equal(envois.length, 0);
  horloge = a('07:00') + 24 * 3600000;
  await push.relever();
  assert.equal(envois.length, 1);
});

test('jeton refusé : reconnexion avec les identifiants gardés ; après un redémarrage aussi', async () => {
  demarrerMessages();
  await activer(abonne());
  ed.jetonValide = false;
  await plusTard();
  assert.equal(ed.connexions.length, 2);
  assert.deepEqual(ed.connexions[1], { ...SECRETS, jeton2fa: '' });
  demarrerMessages(); // nouveau processus : connexion en mémoire perdue
  ed.boite = [nouveau(2), ...ed.boite];
  await plusTard();
  assert.equal(ed.connexions.length, 1);
  assert.equal(envois.length, 1);
});

for (const [code, motif] of [[505, 'refuse la connexion'], [250, 'question de sécurité']]) {
  test(`connexion refusée (${code}) : une seule tentative, identifiants effacés, appareil prévenu`, async () => {
    demarrerMessages();
    const tel = abonne();
    await activer(tel);
    ed.jetonValide = false;
    ed.codeLogin = code;
    await plusTard();
    await plusTard();
    await plusTard();
    assert.equal(ed.connexions.length, 2);
    assert.equal(coffreBrut().trim(), '{}');
    assert.match(envois[0].charge.corps, new RegExp(motif));
    assert.equal(envois.length, 1);
    const e = await etatDe(tel.endpoint);
    assert.equal(e.messages, false);
    assert.match(e.avis, new RegExp(motif));
  });
}

test('panne passagère : trois refus avant d\'abandonner ; réseau coupé : jamais', async () => {
  demarrerMessages();
  await activer(abonne());
  ed.jetonValide = false;
  ed.panne = true;
  for (let i = 0; i < 5; i++) await plusTard();
  assert.notEqual(coffreBrut().trim(), '{}');
  ed.panne = false;
  ed.codeLogin = 500;
  await plusTard(); await plusTard();
  assert.notEqual(coffreBrut().trim(), '{}');
  await plusTard();
  assert.equal(coffreBrut().trim(), '{}');
});

test('identifiants effacés dès qu\'aucun appareil ne veut les messages', async () => {
  demarrerMessages();
  const [tel, tablette] = [abonne('tel'), abonne('tablette')];
  await activer(tel);
  await activer(tablette);
  await appel('/push/desabonner', { endpoint: tel.endpoint }, null);
  assert.notEqual(coffreBrut().trim(), '{}');
  await appel('/push/appareil', { endpoint: tablette.endpoint, messages: false }, null);
  assert.equal(coffreBrut().trim(), '{}');
});

test('activation refusée : rien n\'est gardé ; messages jamais activés sans identifiants', async () => {
  demarrerMessages();
  const tel = abonne();
  ed.codeLogin = 505;
  const r = await activer(tel);
  assert.equal(r.code, 400);
  assert.match(r.message, /mot de passe/);
  assert.ok(!fs.existsSync(path.join(dir, 'coffre.json')));
  await appel('/push/11', { appareil: tel });
  await appel('/push/appareil', { endpoint: tel.endpoint, messages: true });
  assert.equal((await etatDe(tel.endpoint)).messages, false);
});

test('sans clé sur le serveur, les messages ne sont pas proposés', async () => {
  const sans = await etatDe('');
  assert.equal(sans.messagesPossibles, false);
  assert.equal((await activer(abonne())).code, 503);
});

test('coffre : une entrée ne se déchiffre ni sous un autre compte ni avec une autre clé', () => {
  const coffre = creerCoffre({ dossier: dir, cle: crypto.randomBytes(32) });
  coffre.garder('P7', SECRETS);
  assert.deepEqual(coffre.lire('P7'), SECRETS);
  const tout = JSON.parse(coffreBrut());
  fs.writeFileSync(path.join(dir, 'coffre.json'), JSON.stringify({ ...tout, 11: tout.P7 }));
  assert.equal(coffre.lire('11'), null);
  assert.equal(creerCoffre({ dossier: dir, cle: crypto.randomBytes(32) }).lire('P7'), null);
});

// ── Notes, devoirs, cours ──────────────────────────────────────────────────
const SUIVI = { 11: ['cours', 'notes'], 12: ['devoirs'] };
const note = cle => ({ cle, matiere: 'Mathématiques' });

test('parent : suivi enfant par enfant, première relève muette, puis annonce avec le prénom et sans détail', async () => {
  demarrerMessages();
  ed.donnees['notes:11'] = [note('a')];
  const tel = abonne();
  const r = await activer(tel, { suivi: { ...SUIVI, 999: ['notes'], 12: ['devoirs', 'inconnu'] } });
  assert.deepEqual([r.code, r.data.messages, r.data.serveur, r.data.suivi], [200, false, true, { 11: ['notes', 'cours'], 12: ['devoirs'] }]);
  await push.relever();
  assert.deepEqual(ed.lectures.sort(), ['cours:11', 'devoirs:12', 'notes:11']);
  assert.equal(envois.length, 0);

  ed.donnees['notes:11'] = [note('a'), note('b')];
  ed.donnees['notes:12'] = [note('z')]; // non suivi
  await plusTard(15);
  assert.equal(envois.length, 0, 'notes toutes les 30 minutes');
  await plusTard(15);
  await plusTard(30);
  assert.equal(envois.length, 1);
  assert.deepEqual([envois[0].charge.titre, envois[0].charge.url, envois[0].charge.tag], ['Gabriel : nouvelle note', '/notes?maj&eleve=11', 'notes-11']);
  assert.doesNotMatch(JSON.stringify(envois[0].charge), /Math/);
});

test('détails : matière, date du devoir, cours annulé ; la notification d\'un cours mène à sa semaine', async () => {
  demarrerMessages();
  const tel = abonne();
  await activer(tel, { suivi: SUIVI, preferences: { apercu: true } });
  await push.relever();
  ed.donnees['devoirs:12'] = [{ cle: '5', matiere: 'Anglais', interro: true, date: '2027-01-04' }];
  ed.donnees['cours:11'] = [{ cle: 'x', matiere: 'SVT', etat: 'annulé', debut: '2027-01-05 10:00' }];
  await plusTard(30);
  const charges = envois.map(e => e.charge).sort((x, y) => x.titre.localeCompare(y.titre));
  assert.equal(charges[0].titre, 'Emilie : nouveau devoir');
  assert.match(charges[0].corps, /^Interro · Anglais pour le lun\. 4 janv\.$/);
  assert.equal(charges[1].titre, 'Gabriel : cours annulé ou modifié');
  assert.match(charges[1].corps, /^SVT annulé · mar\. 5 janv\. 10:00$/);
  assert.equal(charges[1].url, '/edt?maj&eleve=11&date=2027-01-05');
});

test('élève : ses notes seulement, sans prénom', async () => {
  demarrerMessages();
  ed.eleve = true;
  const r = await activer(abonne(), { suivi: { 11: ['notes'], 12: ['notes'] } });
  assert.deepEqual(r.data.suivi, { 11: ['notes'] });
  await push.relever();
  ed.donnees['notes:11'] = [note('a')];
  await plusTard(30);
  assert.deepEqual([envois[0].charge.titre, envois[0].charge.url], ['Nouvelle note', '/notes?maj']);
});

test('ajouter et retirer des cases sans nouvelle connexion ; une case recochée n\'annonce pas le passé ; plus rien : identifiants effacés', async () => {
  demarrerMessages();
  const tel = abonne();
  await activer(tel, { suivi: { 11: ['notes'] } });
  await push.relever();
  const regler = corps => appel('/push/appareil', { endpoint: tel.endpoint, ...corps }, null);
  assert.equal((await regler({ messages: true, suivi: { 11: ['notes', 'devoirs'] } })).data.messages, true);
  assert.equal(ed.connexions.length, 1);
  await regler({ suivi: {} });
  ed.donnees['notes:11'] = [note('a')];
  await regler({ suivi: { 11: ['notes'] } });
  await plusTard(30);
  assert.equal(envois.length, 0);
  assert.notEqual(coffreBrut().trim(), '{}');
  await regler({ suivi: {}, messages: false });
  assert.equal(coffreBrut().trim(), '{}');
  const apres = (await regler({ messages: true, suivi: { 11: ['notes'] } })).data;
  assert.deepEqual([apres.messages, apres.suivi, apres.serveur], [false, {}, false]);
});

test('mot de passe refusé : une seule connexion même avec plusieurs choses à relever', async () => {
  demarrerMessages();
  await activer(abonne(), { messages: true, suivi: SUIVI });
  ed.jetonValide = false;
  ed.codeLogin = 505;
  await push.relever();
  await plusTard(30);
  assert.equal(ed.connexions.length, 2);
  assert.equal(coffreBrut().trim(), '{}');
});

test('fichier du lot 2 : les messages déjà connus ne sont pas réannoncés', async () => {
  demarrerMessages();
  const tel = abonne();
  await activer(tel);
  const comptes = stock();
  delete comptes.P7.enfants;
  delete comptes.P7.appareils[0].suivi;
  comptes.P7.releve = { connus: [1], dernier: horloge, echecs: 0 };
  fs.writeFileSync(path.join(dir, 'push-abonnements.json'), JSON.stringify(comptes));
  assert.equal((await etatDe(tel.endpoint)).serveur, false, 'enfants inconnus : repasser par /compte');
  await plusTard();
  assert.equal(envois.length, 0);
  ed.boite = [nouveau(2), ...ed.boite];
  await plusTard();
  assert.equal(envois.length, 1);
});

test('client EcoleDirecte : GTK neuf, enfants du compte, adresses en lecture seule, ce qui est retenu', async () => {
  for (const [typeCompte, base] of [['1', 'familles'], ['E', 'eleves']]) {
    const appels = [];
    const reponses = {
      login: { code: 200, token: 'J', data: { accounts: [{ id: 7, typeCompte, profile: { eleves: [{ id: 11, prenom: 'Ga&euml;l' }] } }] } },
      messages: { code: 200, data: { messages: { received: [{ id: 1, read: false, subject: 'R&eacute;union &#39;CM2&#39;', from: { civilite: 'M.', nom: 'Prof' } }] } } },
      notes: { code: 200, data: { notes: [{ id: 3, libelleMatiere: 'SVT', valeur: '18' }] } },
      cahierdetexte: { code: 200, data: { '2027-01-04': [{ idDevoir: 9, matiere: 'Anglais', interrogation: false }] } },
      emploidutemps: { code: 200, data: [
        { codeMatiere: 'SVT', matiere: 'SVT', start_date: '2027-01-05 10:00', isAnnule: true },
        { codeMatiere: 'FR', matiere: 'Français', start_date: '2027-01-05 11:00' },
        { typeCours: 'CONGE', start_date: '2027-01-06 00:00', isModifie: true },
      ] },
    };
    const client = creerClientEd({
      apiVersion: '9', newSession: () => ({ neuve: true }), initSession: async s => { appels.push(['gtk', s.neuve]); },
      apiRequest: async (session, methode, chemin, corps, entetes) => {
        appels.push([methode, chemin, entetes]);
        return { status: 200, body: JSON.stringify(reponses[chemin.match(/(\w+)\.awp/)[1]]) };
      },
    });
    const { connexion } = await client.connecter({ ...SECRETS, jeton2fa: 'F' });
    assert.deepEqual(connexion.enfants, typeCompte === 'E' ? [{ id: '7', prenom: '' }] : [{ id: '11', prenom: 'Gaël' }]);
    assert.deepEqual((await client.messages(connexion)).elements, [{ cle: '1', lu: false, objet: 'Réunion \'CM2\'', de: 'M. Prof' }]);
    assert.deepEqual((await client.notes(connexion, '11')).elements, [{ cle: '3', matiere: 'SVT' }]);
    assert.deepEqual((await client.devoirs(connexion, '11')).elements, [{ cle: '9', matiere: 'Anglais', interro: false, date: '2027-01-04' }]);
    assert.deepEqual((await client.cours(connexion, '11', '2027-01-04', '2027-01-10')).elements, [{ cle: '2027-01-05 10:00|SVT|annulé', matiere: 'SVT', etat: 'annulé', debut: '2027-01-05 10:00' }]);
    assert.deepEqual(appels[0], ['gtk', true]);
    assert.match(appels[2][1], new RegExp(`^/v3/${base}/7/messages\\.awp\\?.*typeRecuperation=received.*verbe=get`));
    assert.deepEqual(appels[2][2], { 'X-Token': 'J', '2fa-token': 'F' });
    assert.ok(appels.slice(2).every(a => /verbe=get&v=9$/.test(a[1])));
    reponses.notes = { code: 210 };
    assert.deepEqual((await client.notes(connexion, '11')).elements, []);
  }
  assert.equal(texte('&inconnu; &#x41;'), '&inconnu; A');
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

test('navigateur : un échec passager est réessayé une fois ; un refus du serveur ne l\'est pas', async () => {
  const reponses = [];
  let appels = 0;
  const contexte = {
    console: { warn() {} }, token: 't', twoFaToken: '', getProxy: () => '', setTimeout: f => f(), URLSearchParams,
    fetch: async () => { appels++; const r = reponses.shift(); if (r instanceof Error) throw r; return { json: async () => r }; },
  };
  vm.createContext(contexte);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'notifications.js'), 'utf8'), contexte);
  const demander = () => contexte._appelPush('appareil', { endpoint: '' });

  reponses.push(new Error('Failed to fetch'), { code: 200, data: 'ok' });
  assert.equal(await demander(), 'ok');
  assert.equal(appels, 2);
  reponses.push(new Error('a'), new Error('b'));
  await assert.rejects(demander(), /serveur injoignable/);
  assert.equal(appels, 4);
  reponses.push({ code: 400, message: 'refus' });
  await assert.rejects(demander(), /refus/);
  assert.equal(appels, 5);
});

test('navigateur : déconnexion puis reconnexion, les choix sont remis ; aucun identifiant mémorisé', async () => {
  const stock = new Map([['ed_session', JSON.stringify({ u: 'SECRET-ID', p: 'SECRET-MDP', fa: [] })]]);
  const demandes = [];
  let abonne = true, refus = false;
  const abonnement = {
    endpoint: 'https://fcm.googleapis.com/x', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: {} }),
    options: { applicationServerKey: null }, unsubscribe: async () => { abonne = false; },
  };
  const gestionnaire = { getSubscription: async () => abonne ? abonnement : null, subscribe: async () => { abonne = true; return abonnement; } };
  const contexte = {
    console: { warn() {} }, token: 't', twoFaToken: '', getProxy: () => '', getEleveId: () => '11', URLSearchParams, atob,
    accountData: { id: 7, typeCompte: '1' }, _childEleveView: null,
    document: { body: { dataset: { shared: '1' } } }, window: { PushManager: true, Notification: true },
    Notification: { permission: 'granted', requestPermission: async () => 'granted' },
    navigator: { serviceWorker: { ready: Promise.resolve({ pushManager: gestionnaire }), addEventListener() {} } },
    localStorage: { getItem: k => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: k => stock.delete(k) },
    fetch: async (url, options) => {
      demandes.push([url, options.body && JSON.parse(options.body)]);
      if (url === '/push/compte' && refus) return { json: async () => ({ code: 502, message: 'panne' }) };
      const data = url === '/push/appareil' ? { creneaux: false, messages: true, suivi: { 11: ['notes'] } } : { cle: 'AAAA' };
      return { json: async () => ({ code: 200, data }) };
    },
  };
  vm.createContext(contexte);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'notifications.js'), 'utf8'), contexte);

  const fin = contexte.desabonnerNotifications();
  contexte.accountData = null; // comme logout()
  stock.delete('ed_session');
  await fin;
  assert.equal(abonne, false);
  assert.deepEqual(demandes.map(d => d[0]), ['/push/appareil', '/push/desabonner']);
  assert.doesNotMatch(stock.get('ed_notifs_P7'), /SECRET/);

  // Un autre compte sur le même appareil n'hérite pas de ces choix
  const connecter = id => {
    contexte.accountData = { id, typeCompte: '1' };
    stock.set('ed_session', JSON.stringify({ u: 'SECRET-ID', p: 'SECRET-MDP', fa: [] }));
    demandes.length = 0;
    return contexte.reappliquerNotifications();
  };
  await connecter(8);
  assert.deepEqual(demandes, []);

  refus = true;
  await connecter(7);
  assert.ok(stock.has('ed_notifs_P7'), 'échec : gardés pour la prochaine ouverture');

  refus = false;
  await connecter(7);
  const [, envoye] = demandes.find(d => d[0] === '/push/compte');
  assert.deepEqual([envoye.messages, envoye.suivi, envoye.identifiant], [true, { 11: ['notes'] }, 'SECRET-ID']);
  assert.ok(!stock.has('ed_notifs_P7'));
});
