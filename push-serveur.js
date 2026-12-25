// Notifications du serveur commun (VM de la Freebox) : rappels des créneaux personnels (sans aucun
// identifiant) ; nouveaux messages, notes, devoirs et cours annulés ou modifiés (le serveur interroge
// alors EcoleDirecte lui-même, cf. veilleur-ed.js et coffre.js).
//
//   GET    /push/cle                  clé publique du serveur
//   POST   /push/{eleveId}            abonne cet appareil aux rappels de créneaux (jeton EcoleDirecte)
//   POST   /push/compte               abonne cet appareil à ce que le serveur surveille (identifiants, gardés chiffrés)
//   POST   /push/appareil             état de cet appareil, et changements (sans identifiants gardés : retraits seuls)
//   POST   /push/appareil/essai       envoie une notification d'essai à cet appareil
//   POST   /push/desabonner           retire cet appareil de tous les comptes
//
// Une fois abonné, un appareil se désigne par son adresse d'abonnement, secrète : les réglages et le
// désabonnement marchent session expirée. Compte : « 123 » (élève) ou « P123 » (parent).
'use strict';

const fs = require('fs');
const path = require('path');
const { Refus, creerControle, lire, ecrire, lireCorps } = require('./creneaux-serveur');
const webPush = require('./web-push');

const ROUTE = /^\/push\/(?:(cle|desabonner|compte)|(appareil)(?:\/(essai))?|(\d{1,12}))$/;
const DELAIS = [0, 5, 15, 30, 60];
const PREFERENCES = { delai: 15, apercu: false };
const APPAREILS_MAX = 10;
const PERIODE_MS = 60 * 1000;
// Minutes entre deux relèves. « messages » est réglé par appareil, les autres par appareil et par élève.
const PERIODES = { messages: 15, cours: 15, notes: 30, devoirs: 30 };
const SUIVIS = ['notes', 'devoirs', 'cours'];
const JOURS_COURS = 7;
const CONNUS_MAX = 1000;
const RELEVE_HEURES = [7, 21]; // heure de Paris : de 7 h à 21 h
const ECHECS_MAX = 3;
const REFUS_DEFINITIFS = [505, 250]; // mot de passe refusé, question de sécurité redemandée
const JETON_PERIME = [401, 520, 525];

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

function rappelDe(c, maintenant) {
  const minutes = Math.round((debutDe(c) - heureDeParis(maintenant)) / 60000);
  const quand = minutes > 0 ? `Dans ${minutes} min` : 'Maintenant';
  return { titre: c.titre, corps: `${quand} · ${c.debut} – ${c.fin}`, tag: `creneau-${c.id}`, url: '/edt', date: c.date };
}

// Sans « apercu », la notification ne dit ni la matière, ni de qui vient un message (écran verrouillé).
// La valeur d'une note n'est jamais transmise.
const MOTS = {
  messages: { un: 'Nouveau message', plusieurs: n => `${n} nouveaux messages`, sans: 'Ouvrez Mon EcoleDirecte pour le lire.', ligne: m => `${m.de} : ${m.objet}` },
  notes: { un: 'Nouvelle note', plusieurs: n => `${n} nouvelles notes`, sans: 'Ouvrez Mon EcoleDirecte pour la voir.', ligne: n => n.matiere },
  devoirs: { un: 'Nouveau devoir', plusieurs: n => `${n} nouveaux devoirs`, sans: 'Ouvrez Mon EcoleDirecte pour le voir.',
    ligne: d => `${d.interro ? 'Interro · ' : ''}${d.matiere} pour le ${jourFr(d.date)}` },
  cours: { un: 'Cours annulé ou modifié', plusieurs: n => `${n} cours annulés ou modifiés`, sans: 'Ouvrez Mon EcoleDirecte pour voir.',
    ligne: c => `${c.matiere} ${c.etat} · ${jourFr(c.debut.slice(0, 10))} ${c.debut.slice(11, 16)}` },
};
const jourFr = date => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00Z`));
const PAGES = { messages: '/messages', notes: '/notes', devoirs: '/devoirs', cours: '/edt' };

// eleve : { id, prenom } pour un parent qui suit un enfant, sinon null.
function annonce(type, nouveaux, apercu, eleve) {
  const mots = MOTS[type];
  let titre = nouveaux.length > 1 ? mots.plusieurs(nouveaux.length) : mots.un;
  if (eleve?.prenom) titre = `${eleve.prenom} : ${titre.charAt(0).toLowerCase()}${titre.slice(1)}`;
  const corps = apercu
    ? nouveaux.slice(0, 3).map(mots.ligne).join('\n') + (nouveaux.length > 3 ? `\n… et ${nouveaux.length - 3} autres` : '')
    : mots.sans;
  const premier = type === 'cours' ? nouveaux.map(c => c.debut.slice(0, 10)).sort()[0] : undefined;
  const url = `${PAGES[type]}?maj${eleve ? `&eleve=${eleve.id}` : ''}${premier ? `&date=${premier}` : ''}`;
  return { titre, corps, tag: eleve ? `${type}-${eleve.id}` : type, url, date: premier };
}

// Ce qu'un appareil attend du serveur : « messages » ou « notes:123 ».
const tachesDe = a => [...(a.messages ? ['messages'] : []), ...Object.entries(a.suivi || {}).flatMap(([id, types]) => types.map(t => `${t}:${id}`))];

/**
 * @param dossier       dossier de données (null : notifications indisponibles)
 * @param verifierAcces (req, res, eleveId) => code EcoleDirecte (200 = autorisé)
 * @param coffre        coffre.js ; sans lui, pas de notifications de messages
 * @param ed            veilleur-ed.js
 * @param envoyer       remplacé dans les tests
 */
function creerPush({ dossier, verifierAcces, journal, coffre, ed, envoyer = webPush.envoyer, maintenant = Date.now }) {
  const controler = creerControle(verifierAcces);
  const fichierCles = dossier && path.join(dossier, 'push-cles.json');
  const fichier = dossier && path.join(dossier, 'push-abonnements.json');
  const connexions = new Map(); // compte → connexion EcoleDirecte, en mémoire seulement
  const messagesPossibles = !!(coffre?.disponible && ed);

  // Clés créées au premier besoin. En changer invaliderait tous les abonnements.
  function cles() {
    try { return JSON.parse(fs.readFileSync(fichierCles, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const nouvelles = webPush.nouvellesCles();
    ecrire(fichierCles, nouvelles);
    return nouvelles;
  }

  // { [compte]: { preferences, appareils: [{ endpoint, p256dh, auth, creneaux, messages, suivi: { élève: [types] } }],
  //               enfants: [{ id, prenom }], envoyes: { rappel: instant },
  //               releve: { echecs, dernier: { tâche: instant }, connus: { tâche: [clés déjà vues] } }, avis } }
  function lireComptes() {
    let comptes;
    try { comptes = JSON.parse(fs.readFileSync(fichier, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
    // Fichier du lot 1 : « creneaux » était un réglage du compte
    for (const compte of Object.values(comptes)) {
      for (const a of compte.appareils) a.creneaux ??= compte.preferences.creneaux !== false;
      delete compte.preferences.creneaux;
      // Fichier du lot 2 : la relève ne portait que sur les messages
      const r = compte.releve;
      if (r && (Array.isArray(r.connus) || typeof r.dernier !== 'object')) {
        compte.releve = { echecs: r.echecs || 0, dernier: { messages: r.dernier || 0 }, connus: r.connus ? { messages: r.connus.map(String) } : {} };
      }
    }
    return comptes;
  }
  const compteVide = () => ({ preferences: { ...PREFERENCES }, appareils: [], envoyes: {} });

  // Toute écriture efface les identifiants des comptes qui n'en ont plus besoin.
  function enregistrer(comptes) {
    const utiles = new Set();
    for (const [cle, compte] of Object.entries(comptes)) {
      const voulues = new Set(compte.appareils.flatMap(tachesDe));
      if (voulues.size) utiles.add(cle);
      // Une tâche que plus personne ne suit est oubliée : la réactiver n'annoncera pas le passé
      for (const memoire of [compte.releve?.connus, compte.releve?.dernier]) {
        for (const tache of Object.keys(memoire || {})) if (!voulues.has(tache)) delete memoire[tache];
      }
    }
    ecrire(fichier, comptes);
    coffre?.purger(utiles);
    for (const compte of connexions.keys()) if (!utiles.has(compte)) connexions.delete(compte);
  }

  function retirer(comptes, endpoint) {
    for (const compte of Object.values(comptes)) compte.appareils = compte.appareils.filter(a => a.endpoint !== endpoint);
  }
  const trouver = (comptes, endpoint) => Object.entries(comptes).find(([, c]) => c.appareils.some(a => a.endpoint === endpoint));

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
    if (typeof p?.apercu === 'boolean') suite.apercu = p.apercu;
    if (p?.delai !== undefined) {
      if (!DELAIS.includes(p.delai)) throw new Refus(400, 'Délai de rappel inconnu.');
      suite.delai = p.delai;
    }
    return suite;
  }

  // { élève: [types] }, limité aux élèves du compte et aux types connus.
  function lireSuivi(suivi, enfants = []) {
    const propre = {};
    for (const { id } of enfants) {
      const types = SUIVIS.filter(t => Array.isArray(suivi?.[id]) && suivi[id].includes(t));
      if (types.length) propre[id] = types;
    }
    return propre;
  }

  // Ajoute ou met à jour l'appareil dans ce compte (et le retire des autres).
  function rattacher(comptes, cle, appareil, types) {
    const ancien = comptes[cle]?.appareils.find(a => a.endpoint === appareil.endpoint);
    retirer(comptes, appareil.endpoint); // un appareil ne reçoit que le dernier compte qui l'a abonné
    const compte = comptes[cle] ||= compteVide();
    compte.appareils = [...compte.appareils, { creneaux: false, messages: false, suivi: {}, ...ancien, ...appareil, ...types }].slice(-APPAREILS_MAX);
    return compte;
  }

  const etat = (compte, endpoint) => {
    const a = compte?.appareils.find(x => x.endpoint === endpoint);
    return {
      abonne: !!a, creneaux: !!a?.creneaux, messages: !!a?.messages, suivi: a?.suivi || {},
      // Vrai : les identifiants sont gardés pour cet appareil, cocher d'autres cases n'en demande pas
      serveur: !!(a && compte.enfants && tachesDe(a).length),
      ...PREFERENCES, ...compte?.preferences,
      avis: compte?.avis || '', messagesPossibles,
    };
  };

  // Envoie à un appareil ; un abonnement disparu (404, 410) est retiré.
  async function livrer(appareil, charge, duree) {
    const code = await envoyer(appareil, charge, cles(), duree);
    if (code === 404 || code === 410) {
      const comptes = lireComptes();
      retirer(comptes, appareil.endpoint);
      enregistrer(comptes);
    }
    return code;
  }
  // Vrai si au moins un appareil a été joint.
  async function livrerATous(appareils, charge, duree) {
    const resultats = await Promise.allSettled(appareils.map(a => livrer(a, charge, duree)));
    const joint = resultats.some(r => r.status === 'fulfilled' && r.value < 300);
    if (!joint) for (const r of resultats) journal(`Notifications : envoi refusé (${r.value ?? r.reason.message})`);
    return joint;
  }

  // ── Activation : les identifiants sont vérifiés par une vraie connexion ──
  async function activer(corps) {
    if (!messagesPossibles) throw new Refus(503, 'Le serveur ne peut pas garder d\'identifiants (clé absente).');
    const appareil = lireAppareil(corps.appareil);
    const court = v => typeof v === 'string' && v.length > 0 && v.length <= 200;
    if (!court(corps.identifiant) || !court(corps.motdepasse)) throw new Refus(400, 'Identifiants manquants : reconnectez-vous.');
    const secrets = {
      identifiant: corps.identifiant, motdepasse: corps.motdepasse,
      fa: (Array.isArray(corps.fa) ? corps.fa : []).slice(0, 2).map(f => ({ cn: String(f?.cn || ''), cv: String(f?.cv || '') })),
      jeton2fa: typeof corps.jeton2fa === 'string' ? corps.jeton2fa.slice(0, 2000) : '',
    };
    let connexion, recus;
    try {
      const r = await ed.connecter(secrets);
      if (r.code === 505) throw new Refus(400, 'EcoleDirecte refuse l\'identifiant ou le mot de passe.');
      if (r.code === 250) throw new Refus(400, 'EcoleDirecte redemande la question de sécurité : déconnectez-vous puis reconnectez-vous.');
      if (r.code !== 200) throw new Refus(502, `EcoleDirecte répond ${r.code}${r.message ? ` : ${r.message}` : ''}.`);
      connexion = r.connexion;
      if (corps.messages) {
        recus = await ed.messages(connexion);
        if (recus.code !== 200) throw new Refus(502, `Messages illisibles sur EcoleDirecte (code ${recus.code}).`);
      }
    } catch (e) {
      if (e instanceof Refus) throw e;
      journal(`Notifications : ${e.message}`);
      throw new Refus(502, 'EcoleDirecte est injoignable depuis le serveur.');
    }
    const suivi = lireSuivi(corps.suivi, connexion.enfants);
    if (!corps.messages && !Object.keys(suivi).length) throw new Refus(400, 'Rien à surveiller.');
    const cle = `${connexion.eleve ? '' : 'P'}${connexion.id}`;
    const comptes = lireComptes();
    const compte = rattacher(comptes, cle, appareil, { suivi, ...(corps.messages ? { messages: true } : {}) });
    compte.preferences = lirePreferences(corps.preferences, compte.preferences);
    compte.enfants = connexion.enfants;
    compte.releve = { dernier: {}, connus: {}, ...compte.releve, echecs: 0 };
    // Les messages déjà là ne sont pas annoncés ; pour le reste, la première relève ne fait que mémoriser
    if (recus) {
      compte.releve.connus.messages = recus.elements.map(m => m.cle);
      compte.releve.dernier.messages = maintenant();
    }
    delete compte.avis;
    coffre.garder(cle, secrets);
    enregistrer(comptes);
    connexions.set(cle, connexion);
    return etat(compte, appareil.endpoint);
  }

  async function traiter(req, res, [, commande, surAppareil, essai, eleveId]) {
    if (!dossier) throw new Refus(503, 'Le serveur n\'a pas de dossier de données.');
    if (commande === 'cle' && req.method === 'GET') return { cle: cles().publique };
    if (req.method !== 'POST' || commande === 'cle') throw new Refus(405, 'Demande non prise en charge.');
    let corps;
    try { corps = JSON.parse(await lireCorps(req)) || {}; }
    catch (e) { if (e instanceof Refus) throw e; throw new Refus(400, 'Demande illisible.'); }

    if (commande === 'desabonner') {
      const comptes = lireComptes();
      retirer(comptes, corps.endpoint);
      enregistrer(comptes);
      return {};
    }
    if (commande === 'compte') return activer(corps);
    if (eleveId) await controler(req, res, eleveId);

    // Aucun `await` entre lecture et écriture : deux appareils ne peuvent pas s'entrecroiser
    const comptes = lireComptes();
    if (eleveId) {
      const appareil = lireAppareil(corps.appareil);
      const preferences = lirePreferences(corps.preferences, comptes[eleveId]?.preferences || PREFERENCES);
      const compte = rattacher(comptes, eleveId, appareil, { creneaux: true });
      compte.preferences = preferences;
      enregistrer(comptes);
      return etat(compte, appareil.endpoint);
    }

    const [, compte] = trouver(comptes, corps.endpoint) || [];
    const appareil = compte?.appareils.find(a => a.endpoint === corps.endpoint);
    if (essai) {
      if (!appareil) throw new Refus(404, 'Cet appareil n\'est pas abonné.');
      let code;
      try { code = await livrer(appareil, { titre: 'Mon EcoleDirecte', corps: 'Les notifications fonctionnent sur cet appareil.', tag: 'essai', url: '/' }, 600); }
      catch (e) { journal(`Notifications : ${e.message}`); throw new Refus(502, 'Le service de notification est injoignable.'); }
      if (code >= 300) throw new Refus(502, `Le service de notification a refusé l'envoi (${code}).`);
      return {};
    }
    if (!surAppareil || !appareil) return etat(null, corps.endpoint);
    compte.preferences = lirePreferences(corps, compte.preferences);
    if (typeof corps.creneaux === 'boolean') appareil.creneaux = corps.creneaux;
    // Sans identifiants gardés pour cet appareil, seuls les retraits sont possibles
    const serveur = etat(compte, corps.endpoint).serveur;
    if (typeof corps.messages === 'boolean' && (serveur || !corps.messages)) {
      appareil.messages = corps.messages;
      if (!corps.messages) delete compte.avis;
    }
    if (corps.suivi) appareil.suivi = serveur ? lireSuivi(corps.suivi, compte.enfants) : {};
    enregistrer(comptes);
    return etat(compte, corps.endpoint);
  }

  // ── Rappels de créneaux ────────────────────────────────────────────────
  async function passerCreneaux() {
    const instant = maintenant();
    for (const [cle, compte] of Object.entries(lireComptes())) {
      const appareils = compte.appareils.filter(a => a.creneaux);
      if (!appareils.length || cle.startsWith('P')) continue;
      let dus;
      try { dus = aRappeler(lire(path.join(dossier, `creneaux-${cle}.json`)), compte.preferences.delai, instant); }
      catch (e) { journal(`Notifications : ${e.message}`); continue; } // un fichier abîmé n'arrête pas les autres
      for (const creneau of dus) {
        const rappel = `${creneau.id}|${creneau.date}|${creneau.debut}`;
        if (compte.envoyes[rappel]) continue;
        const duree = Math.max(600, Math.round((debutDe(creneau) - heureDeParis(instant)) / 1000));
        // Aucun appareil joint : on réessaie à la minute suivante, tant que le créneau n'a pas commencé
        if (!await livrerATous(appareils, rappelDe(creneau, instant), duree)) continue;
        const comptes = lireComptes(); // relu : un réglage a pu changer pendant l'envoi
        if (!comptes[cle]) continue;
        comptes[cle].envoyes[rappel] = instant;
        for (const [ancien, quand] of Object.entries(comptes[cle].envoyes)) {
          if (instant - quand > 48 * 3600 * 1000) delete comptes[cle].envoyes[ancien];
        }
        enregistrer(comptes);
      }
    }
  }

  // ── Ce que le serveur surveille ────────────────────────────────────────
  // Plus aucune tentative avec ces identifiants (un mot de passe faux répété bloquerait le compte) : ils
  // sont effacés, et les appareils prévenus.
  async function arreter(cle, motif) {
    const comptes = lireComptes();
    const compte = comptes[cle];
    if (!compte) return;
    const appareils = compte.appareils.filter(a => tachesDe(a).length);
    for (const a of appareils) { a.messages = false; a.suivi = {}; }
    compte.avis = `Notifications d'EcoleDirecte arrêtées : ${motif}. Réactivez-les.`;
    delete compte.releve;
    enregistrer(comptes);
    journal(`Notifications : surveillance arrêtée pour un compte (${motif})`);
    await livrerATous(appareils, { titre: 'Notifications arrêtées', corps: `${motif}. Réactivez-les dans les Paramètres.`, tag: 'surveillance-arret', url: '/' }, 24 * 3600);
  }

  // Connexion avec les identifiants gardés. null : plus rien à demander à ce compte cette fois.
  async function reconnecter(cle) {
    const secrets = coffre.lire(cle);
    if (!secrets) { await arreter(cle, 'les identifiants gardés sont illisibles'); return null; }
    const r = await ed.connecter(secrets);
    const comptes = lireComptes();
    const compte = comptes[cle];
    if (!compte?.releve) return null;
    if (r.code !== 200) {
      compte.releve.echecs++;
      enregistrer(comptes);
      journal(`Notifications : connexion refusée, code ${r.code}`);
      if (REFUS_DEFINITIFS.includes(r.code) || compte.releve.echecs >= ECHECS_MAX) {
        await arreter(cle, r.code === 250 ? 'EcoleDirecte redemande la question de sécurité' : `EcoleDirecte refuse la connexion (code ${r.code})`);
      }
      return null;
    }
    compte.releve.echecs = 0;
    compte.enfants = r.connexion.enfants;
    enregistrer(comptes);
    connexions.set(cle, r.connexion);
    return r.connexion;
  }

  // Une lecture, en se reconnectant si le jeton n'est plus accepté. false : arrêter ce compte pour cette fois.
  async function demander(cle, lecture) {
    let connexion = connexions.get(cle);
    if (connexion) {
      const r = await lecture(connexion);
      if (r.code === 200) return r.elements;
      if (!JETON_PERIME.includes(r.code)) { journal(`Notifications : lecture refusée, code ${r.code}`); return null; }
      connexions.delete(cle);
    }
    connexion = await reconnecter(cle);
    if (!connexion) return false;
    const r = await lecture(connexion);
    if (r.code !== 200) { journal(`Notifications : lecture refusée, code ${r.code}`); return null; }
    return r.elements;
  }

  async function passerTache(cle, tache, instant) {
    const [type, eleveId] = tache.split(':');
    const jour = decalage => new Date(heureDeParis(instant) + decalage * 86400000).toISOString().slice(0, 10);
    const elements = await demander(cle, connexion => type === 'messages' ? ed.messages(connexion)
      : type === 'cours' ? ed.cours(connexion, eleveId, jour(0), jour(JOURS_COURS - 1))
      : ed[type](connexion, eleveId));
    if (!elements) return elements;

    const compte = lireComptes()[cle]; // relu : désactivé pendant la lecture ?
    const appareils = compte?.appareils.filter(a => tachesDe(a).includes(tache));
    if (!appareils?.length) return null;
    const connus = compte.releve?.connus?.[tache];
    // Première relève d'une tâche : on mémorise sans rien annoncer
    const nouveaux = connus ? elements.filter(e => !e.lu && !connus.includes(e.cle)) : [];
    const enfant = cle.startsWith('P') && eleveId ? compte.enfants?.find(e => e.id === eleveId) : null;
    const joint = !nouveaux.length || await livrerATous(appareils, annonce(type, nouveaux, compte.preferences.apercu, enfant), 24 * 3600);

    const comptes = lireComptes();
    if (!comptes[cle]?.releve) return null;
    const aRefaire = joint ? [] : nouveaux.map(e => e.cle); // aucun appareil joint : à annoncer plus tard
    const vus = [...elements.map(e => e.cle), ...(connus || [])].filter(c => !aRefaire.includes(c));
    comptes[cle].releve.connus[tache] = [...new Set(vus)].slice(0, CONNUS_MAX);
    enregistrer(comptes);
    return elements;
  }

  async function passerSurveillance() {
    const instant = maintenant();
    const heure = new Date(heureDeParis(instant)).getUTCHours();
    if (!messagesPossibles || heure < RELEVE_HEURES[0] || heure >= RELEVE_HEURES[1]) return;
    for (const [cle, compte] of Object.entries(lireComptes())) {
      const dues = [...new Set(compte.appareils.flatMap(tachesDe))]
        .filter(t => instant - (compte.releve?.dernier?.[t] || 0) >= PERIODES[t.split(':')[0]] * 60000 - 30000);
      if (!dues.length) continue;
      try {
        const marque = lireComptes(); // noté avant les appels : une panne ne rapproche pas les tentatives
        if (!marque[cle]) continue;
        marque[cle].releve = { echecs: 0, connus: {}, ...marque[cle].releve, dernier: { ...marque[cle].releve?.dernier, ...Object.fromEntries(dues.map(t => [t, instant])) } };
        enregistrer(marque);
        for (const tache of dues) if (await passerTache(cle, tache, instant) === false) break;
      } catch (e) { journal(`Notifications : ${e.message}`); } // réseau : on réessaiera, sans compter d'échec
    }
  }

  // Chaque vérification a son propre verrou : un EcoleDirecte lent ne retarde pas les rappels.
  const unSeulALaFois = passer => {
    let enCours = false;
    return async () => {
      if (!dossier || enCours) return;
      enCours = true;
      try { await passer(); }
      catch (e) { journal(`Notifications : ${e.message}`); }
      finally { enCours = false; }
    };
  };
  const verifier = unSeulALaFois(passerCreneaux);
  const relever = unSeulALaFois(passerSurveillance);

  // Rend true si la demande était pour les notifications (et qu'une réponse est partie).
  async function route(req, res, chemin) {
    const trouve = ROUTE.exec(chemin);
    if (!trouve) return false;
    let code = 200, reponse;
    try {
      reponse = { code, data: await traiter(req, res, trouve) };
    } catch (e) {
      code = e instanceof Refus ? e.code : 500;
      if (!(e instanceof Refus)) journal(`Notifications : ${e.message}`);
      reponse = { code, message: e instanceof Refus ? e.message : 'Notifications indisponibles sur le serveur.' };
    }
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(reponse));
    return true;
  }

  return { route, verifier, relever, demarrer: () => setInterval(() => { verifier(); relever(); }, PERIODE_MS).unref() };
}

module.exports = { creerPush, aRappeler, heureDeParis };
