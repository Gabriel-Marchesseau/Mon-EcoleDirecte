// Créneaux personnels de l'emploi du temps, conservés par le serveur commun (VM de la Freebox).
// EcoleDirecte ne les connaît pas. Un fichier JSON par élève dans le dossier de données du service.
//
//   GET    /creneaux/{eleveId}        liste
//   POST   /creneaux/{eleveId}        ajoute ou remplace un créneau (corps JSON)
//   DELETE /creneaux/{eleveId}/{id}   supprime
//
// Chaque réponse réussie rend la liste à jour : { code: 200, data: [...] }.
// Le serveur ne croit jamais un navigateur sur parole : `verifierAcces` demande à EcoleDirecte,
// avec le jeton reçu, si ce compte peut lire l'emploi du temps de cet élève.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROUTE = /^\/creneaux\/(\d{1,12})(?:\/([\w-]{8,64}))?$/;
const CORPS_MAX = 10000;
const PAR_ELEVE_MAX = 500;
const ACCES_MEMORISE_MS = 5 * 60 * 1000;

class Refus extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Ne garde que les champs connus, et refuse tout ce que la grille ne sait pas afficher.
function lireCreneau(texte) {
  let c;
  try { c = JSON.parse(texte); } catch { throw new Refus(400, 'Créneau illisible.'); }
  const heure = h => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
  const jour = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    !isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  if (!c || typeof c.id !== 'string' || !/^[\w-]{8,64}$/.test(c.id)) throw new Refus(400, 'Identifiant invalide.');
  const titre = typeof c.titre === 'string' ? c.titre.trim() : '';
  if (!titre || titre.length > 100) throw new Refus(400, 'Titre obligatoire, 100 caractères au plus.');
  if (!jour(c.date)) throw new Refus(400, 'Date invalide.');
  if (!heure(c.debut) || !heure(c.fin) || c.debut >= c.fin) throw new Refus(400, 'L\'heure de fin doit suivre l\'heure de début.');
  if (c.debut < '08:00' || c.fin > '22:00') throw new Refus(400, 'Les créneaux vont de 8h à 22h.');
  const note = typeof c.note === 'string' ? c.note.trim() : '';
  if (note.length > 1000) throw new Refus(400, 'Note limitée à 1000 caractères.');
  return { id: c.id, titre, date: c.date, debut: c.debut, fin: c.fin, note, fait: c.fait === true };
}

// Fichier absent = aucun créneau. Fichier abîmé = erreur : ne jamais l'écraser par une liste vide.
function lire(fichier) {
  let texte;
  try { texte = fs.readFileSync(fichier, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const liste = JSON.parse(texte);
  if (!Array.isArray(liste)) throw new Error(`${path.basename(fichier)} : contenu inattendu`);
  return liste;
}

function ecrire(fichier, liste) {
  fs.writeFileSync(`${fichier}.tmp`, JSON.stringify(liste, null, 2));
  fs.renameSync(`${fichier}.tmp`, fichier);
}

function lireCorps(req) {
  return new Promise((resolve, reject) => {
    const morceaux = [];
    let taille = 0;
    req.on('data', d => {
      taille += d.length;
      if (taille <= CORPS_MAX) morceaux.push(d);
    });
    req.on('end', () => taille > CORPS_MAX ? reject(new Refus(413, 'Créneau trop long.')) : resolve(Buffer.concat(morceaux).toString('utf8')));
    req.on('error', reject);
  });
}

// Contrôle d'accès à un élève, commun aux créneaux et aux notifications.
function creerControle(verifierAcces) {
  const acces = new Map(); // empreinte(jeton + élève) → échéance ; évite un appel à chaque clic
  return async function controler(req, res, eleveId) {
    const jeton = req.headers['x-token'];
    if (!jeton) throw new Refus(401, 'Connexion à EcoleDirecte requise.');
    const cle = crypto.createHash('sha256').update(`${jeton}\n${eleveId}`).digest('hex');
    if (acces.get(cle) > Date.now()) return;
    const code = await verifierAcces(req, res, eleveId);
    if (code !== 200) {
      // 520/525 : jeton à renouveler, l'interface se reconnecte puis rejoue la demande
      if (code === 520 || code === 525) throw new Refus(code, 'Session expirée.');
      throw new Refus(403, 'Ce compte n\'a pas accès à cet élève.');
    }
    for (const [ancienne, echeance] of acces) if (echeance <= Date.now()) acces.delete(ancienne);
    acces.set(cle, Date.now() + ACCES_MEMORISE_MS);
  };
}

/**
 * @param dossier      dossier de données (null : enregistrement indisponible)
 * @param verifierAcces (req, res, eleveId) => code EcoleDirecte (200 = autorisé)
 */
function creerCreneaux({ dossier, verifierAcces, journal }) {
  const controler = creerControle(verifierAcces);

  async function traiter(req, res, eleveId, id) {
    if (!dossier) throw new Refus(503, 'Le serveur n\'a pas de dossier de données.');
    if (!(req.method === 'GET' && !id) && !(req.method === 'POST' && !id) && !(req.method === 'DELETE' && id)) {
      throw new Refus(405, 'Demande non prise en charge.');
    }
    const corps = req.method === 'POST' ? await lireCorps(req) : null;
    await controler(req, res, eleveId);
    const fichier = path.join(dossier, `creneaux-${eleveId}.json`);
    // Lecture et écriture sans `await` entre les deux : deux appareils ne peuvent pas s'entrecroiser
    let liste = lire(fichier);
    if (req.method === 'POST') {
      const creneau = lireCreneau(corps);
      const i = liste.findIndex(x => x.id === creneau.id);
      if (i >= 0) liste[i] = creneau;
      else if (liste.length >= PAR_ELEVE_MAX) throw new Refus(400, `${PAR_ELEVE_MAX} créneaux au plus : supprimez-en d'anciens.`);
      else liste.push(creneau);
      ecrire(fichier, liste);
    } else if (req.method === 'DELETE') {
      liste = liste.filter(x => x.id !== id);
      ecrire(fichier, liste);
    }
    return liste;
  }

  // Rend true si la demande était pour les créneaux (et qu'une réponse est partie).
  return async function (req, res, chemin) {
    const route = ROUTE.exec(chemin);
    if (!route) return false;
    let code = 200, reponse;
    try {
      reponse = { code, data: await traiter(req, res, route[1], route[2]) };
    } catch (e) {
      code = e instanceof Refus ? e.code : 500;
      if (!(e instanceof Refus)) journal(`Créneaux : ${e.message}`); // jamais le contenu d'un créneau
      reponse = { code, message: e instanceof Refus ? e.message : 'Créneaux indisponibles sur le serveur.' };
    }
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(reponse));
    return true;
  };
}

module.exports = { creerCreneaux, creerControle, Refus, lire, ecrire, lireCorps };
