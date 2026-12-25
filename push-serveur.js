// Notifications du serveur commun (VM de la Freebox). Lot 1 : rappels des créneaux personnels, sans
// aucun identifiant EcoleDirecte.
//
//   GET    /push/cle                  clé publique du serveur
//   POST   /push/{eleveId}            abonne cet appareil et/ou change les préférences du compte
//   POST   /push/{eleveId}/etat       préférences, et cet appareil est-il abonné ?
//   POST   /push/{eleveId}/essai      envoie une notification d'essai à cet appareil
//   POST   /push/desabonner           retire cet appareil de tous les comptes
//
// Les trois routes d'un élève exigent le jeton EcoleDirecte (même contrôle que les créneaux). Le
// désabonnement n'exige que l'adresse d'abonnement, secrète : il doit marcher session expirée.
'use strict';

const fs = require('fs');
const path = require('path');
const { Refus, creerControle, lire, ecrire, lireCorps } = require('./creneaux-serveur');
const webPush = require('./web-push');

const ROUTE = /^\/push\/(?:(cle|desabonner)|(\d{1,12})(?:\/(etat|essai))?)$/;
const DELAIS = [0, 5, 15, 30, 60];
const PREFERENCES = { creneaux: true, delai: 15 };
const APPAREILS_MAX = 10;
const PERIODE_MS = 60 * 1000;

// Heure murale de Paris exprimée comme si elle était UTC : les créneaux sont saisis en heure de Paris,
// quel que soit le fuseau de la VM.
function heureDeParis(instant) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}
const debutDe = c => Date.parse(`${c.date}T${c.debut}:00Z`);

// Créneaux à rappeler maintenant : de `delai` minutes avant le début jusqu'au début (« à l'heure » :
// 5 minutes de rattrapage après). Un créneau fait n'est pas rappelé.
function aRappeler(creneaux, delai, maintenant) {
  const ici = heureDeParis(maintenant);
  return creneaux.filter(c => {
    const debut = debutDe(c);
    return !c.fait && ici >= debut - delai * 60000 && ici < debut + (delai ? 0 : 5 * 60000);
  });
}

function message(c, maintenant) {
  const minutes = Math.round((debutDe(c) - heureDeParis(maintenant)) / 60000);
  const quand = minutes > 0 ? `Dans ${minutes} min` : 'Maintenant';
  return { titre: c.titre, corps: `${quand} · ${c.debut} – ${c.fin}`, tag: `creneau-${c.id}`, url: '/edt', date: c.date };
}

/**
 * @param dossier       dossier de données (null : notifications indisponibles)
 * @param verifierAcces (req, res, eleveId) => code EcoleDirecte (200 = autorisé)
 * @param envoyer       remplacé dans les tests
 */
function creerPush({ dossier, verifierAcces, journal, envoyer = webPush.envoyer, maintenant = Date.now }) {
  const controler = creerControle(verifierAcces);
  const fichierCles = dossier && path.join(dossier, 'push-cles.json');
  const fichier = dossier && path.join(dossier, 'push-abonnements.json');

  // Clés créées au premier besoin. En changer invaliderait tous les abonnements.
  function cles() {
    try { return JSON.parse(fs.readFileSync(fichierCles, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const nouvelles = webPush.nouvellesCles();
    ecrire(fichierCles, nouvelles);
    return nouvelles;
  }

  // { [eleveId]: { preferences, appareils: [{ endpoint, p256dh, auth }], envoyes: { cle: instant } } }
  function lireComptes() {
    try { return JSON.parse(fs.readFileSync(fichier, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  }
  const compteVide = () => ({ preferences: { ...PREFERENCES }, appareils: [], envoyes: {} });

  function retirer(comptes, endpoint) {
    for (const compte of Object.values(comptes)) compte.appareils = compte.appareils.filter(a => a.endpoint !== endpoint);
  }

  function lireAppareil(a) {
    const b64 = (v, octets) => typeof v === 'string' && /^[\w-]+$/.test(v) && Buffer.from(v, 'base64url').length === octets;
    if (!a || typeof a.endpoint !== 'string' || a.endpoint.length > 1000 || !webPush.adresseAutorisee(a.endpoint)) {
      throw new Refus(400, 'Abonnement non pris en charge.');
    }
    if (!b64(a.p256dh, 65) || !b64(a.auth, 16)) throw new Refus(400, 'Clés d\'abonnement invalides.');
    return { endpoint: a.endpoint, p256dh: a.p256dh, auth: a.auth };
  }

  function lirePreferences(p, actuelles) {
    const suite = { ...actuelles };
    if (typeof p?.creneaux === 'boolean') suite.creneaux = p.creneaux;
    if (p?.delai !== undefined) {
      if (!DELAIS.includes(p.delai)) throw new Refus(400, 'Délai de rappel inconnu.');
      suite.delai = p.delai;
    }
    return suite;
  }

  // Envoie à un appareil ; un abonnement disparu (404, 410) est retiré.
  async function livrer(appareil, charge, duree) {
    const code = await envoyer(appareil, charge, cles(), duree);
    if (code === 404 || code === 410) {
      const comptes = lireComptes();
      retirer(comptes, appareil.endpoint);
      ecrire(fichier, comptes);
    }
    return code;
  }

  async function traiter(req, res, commande, eleveId, action) {
    if (!dossier) throw new Refus(503, 'Le serveur n\'a pas de dossier de données.');
    if (commande === 'cle' && req.method === 'GET') return { cle: cles().publique };
    if (req.method !== 'POST' || commande === 'cle') throw new Refus(405, 'Demande non prise en charge.');
    let corps;
    try { corps = JSON.parse(await lireCorps(req)) || {}; }
    catch (e) { if (e instanceof Refus) throw e; throw new Refus(400, 'Demande illisible.'); }

    if (commande === 'desabonner') {
      const comptes = lireComptes();
      retirer(comptes, corps.endpoint);
      ecrire(fichier, comptes);
      return {};
    }
    await controler(req, res, eleveId);
    // Aucun `await` entre lecture et écriture : deux appareils ne peuvent pas s'entrecroiser
    const comptes = lireComptes();
    const compte = comptes[eleveId] || compteVide();
    const abonne = compte.appareils.find(a => a.endpoint === corps.endpoint);
    if (action === 'etat') return { preferences: compte.preferences, abonne: !!abonne };
    if (action === 'essai') {
      if (!abonne) throw new Refus(404, 'Cet appareil n\'est pas abonné.');
      let code;
      try { code = await livrer(abonne, { titre: 'Mon EcoleDirecte', corps: 'Les notifications fonctionnent sur cet appareil.', tag: 'essai', url: '/edt' }, 600); }
      catch (e) { journal(`Notifications : ${e.message}`); throw new Refus(502, 'Le service de notification est injoignable.'); }
      if (code >= 300) throw new Refus(502, `Le service de notification a refusé l'envoi (${code}).`);
      return {};
    }
    compte.preferences = lirePreferences(corps.preferences, compte.preferences);
    if (corps.appareil) {
      const appareil = lireAppareil(corps.appareil);
      retirer(comptes, appareil.endpoint); // un appareil ne reçoit que le dernier compte qui l'a abonné
      compte.appareils = [...compte.appareils.filter(a => a.endpoint !== appareil.endpoint), appareil].slice(-APPAREILS_MAX);
    }
    comptes[eleveId] = compte;
    ecrire(fichier, comptes);
    return { preferences: compte.preferences, abonne: !!(corps.appareil || abonne) };
  }

  async function passer() {
    const instant = maintenant();
    for (const [eleveId, compte] of Object.entries(lireComptes())) {
      if (!compte.appareils.length || !compte.preferences.creneaux) continue;
      let dus;
      try { dus = aRappeler(lire(path.join(dossier, `creneaux-${eleveId}.json`)), compte.preferences.delai, instant); }
      catch (e) { journal(`Notifications : ${e.message}`); continue; } // un fichier abîmé n'arrête pas les autres
      for (const creneau of dus) {
        const rappel = `${creneau.id}|${creneau.date}|${creneau.debut}`;
        if (compte.envoyes[rappel]) continue;
        const duree = Math.max(600, Math.round((debutDe(creneau) - heureDeParis(instant)) / 1000));
        const resultats = await Promise.allSettled(compte.appareils.map(a => livrer(a, message(creneau, instant), duree)));
        // Aucun appareil joint : on réessaie à la minute suivante, tant que le créneau n'a pas commencé
        if (!resultats.some(r => r.status === 'fulfilled' && r.value < 300)) {
          for (const r of resultats) journal(`Notifications : envoi refusé (${r.value ?? r.reason.message})`);
          continue;
        }
        const comptes = lireComptes(); // relu : une préférence a pu changer pendant l'envoi
        if (!comptes[eleveId]) continue;
        comptes[eleveId].envoyes[rappel] = instant;
        for (const [ancien, quand] of Object.entries(comptes[eleveId].envoyes)) {
          if (instant - quand > 48 * 3600 * 1000) delete comptes[eleveId].envoyes[ancien];
        }
        ecrire(fichier, comptes);
      }
    }
  }

  let enCours = false;
  async function verifier() {
    if (!dossier || enCours) return;
    enCours = true;
    try { await passer(); }
    catch (e) { journal(`Notifications : ${e.message}`); }
    finally { enCours = false; }
  }

  // Rend true si la demande était pour les notifications (et qu'une réponse est partie).
  async function route(req, res, chemin) {
    const trouve = ROUTE.exec(chemin);
    if (!trouve) return false;
    let code = 200, reponse;
    try {
      reponse = { code, data: await traiter(req, res, trouve[1], trouve[2], trouve[3]) };
    } catch (e) {
      code = e instanceof Refus ? e.code : 500;
      if (!(e instanceof Refus)) journal(`Notifications : ${e.message}`);
      reponse = { code, message: e instanceof Refus ? e.message : 'Notifications indisponibles sur le serveur.' };
    }
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(reponse));
    return true;
  }

  return { route, verifier, demarrer: () => setInterval(verifier, PERIODE_MS).unref() };
}

module.exports = { creerPush, aRappeler, heureDeParis };
