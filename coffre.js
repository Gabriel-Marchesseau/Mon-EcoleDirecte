// Identifiants EcoleDirecte gardés par le serveur commun pour les notifications de messages, chiffrés
// (AES-256-GCM). La clé ne vit pas dans le dossier de données : systemd la transmet au service
// (LoadCredential) depuis un fichier que seul root lit. Sans clé, rien n'est gardé.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ecrire } = require('./creneaux-serveur');

function creerCoffre({ dossier, cle }) {
  const disponible = !!dossier && Buffer.isBuffer(cle) && cle.length === 32;
  const fichier = disponible ? path.join(dossier, 'coffre.json') : null;

  function lireTout() {
    try { return JSON.parse(fs.readFileSync(fichier, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  }

  // Le nom du compte est authentifié avec le contenu : une entrée ne peut pas être déplacée sur un autre.
  function garder(compte, secrets) {
    const iv = crypto.randomBytes(12);
    const aes = crypto.createCipheriv('aes-256-gcm', cle, iv);
    aes.setAAD(Buffer.from(compte));
    const chiffre = Buffer.concat([aes.update(JSON.stringify(secrets), 'utf8'), aes.final()]);
    const tout = lireTout();
    tout[compte] = Buffer.concat([iv, aes.getAuthTag(), chiffre]).toString('base64');
    ecrire(fichier, tout);
  }

  // null : rien de gardé pour ce compte, ou illisible (clé changée).
  function lire(compte) {
    if (!disponible) return null;
    const entree = lireTout()[compte];
    if (!entree) return null;
    try {
      const octets = Buffer.from(entree, 'base64');
      const aes = crypto.createDecipheriv('aes-256-gcm', cle, octets.subarray(0, 12));
      aes.setAAD(Buffer.from(compte));
      aes.setAuthTag(octets.subarray(12, 28));
      return JSON.parse(Buffer.concat([aes.update(octets.subarray(28)), aes.final()]).toString('utf8'));
    } catch { return null; }
  }

  // Efface tout ce qui n'est plus nécessaire.
  function purger(aGarder) {
    if (!disponible) return;
    const tout = lireTout();
    const superflus = Object.keys(tout).filter(compte => !aGarder.has(compte));
    if (!superflus.length) return;
    for (const compte of superflus) delete tout[compte];
    ecrire(fichier, tout);
  }

  return { disponible, garder, lire, purger };
}

module.exports = { creerCoffre };
