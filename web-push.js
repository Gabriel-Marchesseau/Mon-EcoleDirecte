// Envoi Web Push avec node:crypto, sans dépendance : chiffrement du message (RFC 8291, aes128gcm) et
// signature du serveur (VAPID, RFC 8292). Le service de notification (Google pour Chrome) ne voit que du
// chiffré : seul le navigateur abonné peut lire le message.
'use strict';

const crypto = require('crypto');
const https = require('https');

// Seuls services auxquels le serveur accepte d'envoyer : l'adresse vient du navigateur.
const SERVICES = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
const CONTACT = 'mailto:notifications@mon-ecoledirecte.invalid';

const b64u = buffer => Buffer.from(buffer).toString('base64url');
const hkdf = (sel, ikm, info, taille) => Buffer.from(crypto.hkdfSync('sha256', ikm, sel, info, taille));

function adresseAutorisee(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && SERVICES.test(u.hostname);
  } catch { return false; }
}

// Paire de clés du serveur, au format attendu par le navigateur (applicationServerKey)
function nouvellesCles() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { publique: b64u(ecdh.getPublicKey()), privee: b64u(ecdh.getPrivateKey()) };
}

// `alea` ne sert qu'aux tests (vecteur de la RFC 8291) : sel et clé éphémère imposés.
function chiffrer(message, { p256dh, auth }, alea = {}) {
  const abonne = Buffer.from(p256dh, 'base64url');
  const secret = Buffer.from(auth, 'base64url');
  const ephemere = crypto.createECDH('prime256v1');
  if (alea.privee) ephemere.setPrivateKey(Buffer.from(alea.privee, 'base64url'));
  else ephemere.generateKeys();
  const serveur = ephemere.getPublicKey();
  const sel = alea.sel ? Buffer.from(alea.sel, 'base64url') : crypto.randomBytes(16);
  const ikm = hkdf(secret, ephemere.computeSecret(abonne), Buffer.concat([Buffer.from('WebPush: info\0'), abonne, serveur]), 32);
  const cle = hkdf(sel, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(sel, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const aes = crypto.createCipheriv('aes-128-gcm', cle, nonce);
  // 0x02 : dernier (et seul) enregistrement
  const chiffre = Buffer.concat([aes.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), aes.final(), aes.getAuthTag()]);
  const taille = Buffer.alloc(4);
  taille.writeUInt32BE(4096);
  return Buffer.concat([sel, taille, Buffer.from([serveur.length]), serveur, chiffre]);
}

function signature(endpoint, cles, maintenant = Date.now()) {
  const publique = Buffer.from(cles.publique, 'base64url');
  const clePrivee = crypto.createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: cles.privee, x: b64u(publique.subarray(1, 33)), y: b64u(publique.subarray(33, 65)) },
  });
  const entete = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const contenu = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(maintenant / 1000) + 12 * 3600, sub: CONTACT }));
  const signe = crypto.sign('sha256', Buffer.from(`${entete}.${contenu}`), { key: clePrivee, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${entete}.${contenu}.${b64u(signe)}, k=${cles.publique}`;
}

// Rend le code HTTP du service : 201 accepté, 404/410 abonnement disparu.
function envoyer(appareil, charge, cles, dureeSecondes) {
  return new Promise((resolve, reject) => {
    if (!adresseAutorisee(appareil.endpoint)) return reject(new Error('service de notification inconnu'));
    const url = new URL(appareil.endpoint);
    const corps = chiffrer(JSON.stringify(charge), appareil);
    const req = https.request({
      hostname: url.hostname, path: url.pathname + url.search, method: 'POST',
      headers: {
        'Authorization': signature(appareil.endpoint, cles),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': corps.length,
        'TTL': String(dureeSecondes),
        'Urgency': 'high', // sinon Android peut retenir le message pendant la veille du téléphone
      },
    }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); res.on('error', reject); });
    req.setTimeout(30000, () => req.destroy(new Error('le service de notification ne répond pas')));
    req.on('error', reject);
    req.end(corps);
  });
}

module.exports = { adresseAutorisee, nouvellesCles, chiffrer, signature, envoyer };
