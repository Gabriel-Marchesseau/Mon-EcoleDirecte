// Ce que le serveur commun demande lui-même à EcoleDirecte pour les notifications : se connecter avec les
// identifiants gardés (coffre.js) et lire messages reçus, notes, devoirs et cours changés. Lecture seule :
// lister les messages ne les marque pas comme lus. Quand appeler, et quoi annoncer : push-serveur.js.
'use strict';

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ugrave: 'ù', icirc: 'î', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü', ucirc: 'û', Eacute: 'É', Egrave: 'È', rsquo: '’', deg: '°' };
const texte = s => String(s || '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (tout, e) => {
  if (e[0] !== '#') return ENTITES[e] ?? tout;
  const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10FFFF ? String.fromCodePoint(code) : tout;
});

// newSession, initSession, apiRequest : ceux de proxy.js (cookies et jeton GTK d'une session).
function creerClientEd({ newSession, initSession, apiRequest, apiVersion }) {
  const donnees = objet => `data=${encodeURIComponent(JSON.stringify(objet))}`;
  const lire = reponse => {
    try { return JSON.parse(reponse.body); }
    catch { throw new Error(`réponse illisible d'EcoleDirecte (HTTP ${reponse.status})`); }
  };

  // Rend { code, message } et, si le code est 200, la connexion.
  async function connecter({ identifiant, motdepasse, fa, jeton2fa }) {
    const session = newSession();
    await initSession(session);
    const corps = donnees({ identifiant, motdepasse, isReLogin: false, uuid: '', fa: fa || [] });
    const d = lire(await apiRequest(session, 'POST', `/v3/login.awp?v=${apiVersion}`, corps));
    if (d.code !== 200) return { code: d.code, message: d.message };
    const compte = d.data?.accounts?.[0];
    if (!compte?.id) throw new Error('réponse de connexion inattendue');
    const eleve = compte.typeCompte === 'E';
    const enfants = eleve ? [{ id: String(compte.id), prenom: '' }]
      : (compte.profile?.eleves || compte.eleves || []).map(e => ({ id: String(e.id), prenom: texte(e.prenom) }));
    return { code: 200, connexion: { session, jeton: d.token, jeton2fa, id: compte.id, eleve, enfants } };
  }

  // Une lecture avec la connexion : { code, data }. 210 = « aucune donnée », pas une erreur.
  async function appel(connexion, chemin, objet) {
    const entetes = { 'X-Token': connexion.jeton, ...(connexion.jeton2fa ? { '2fa-token': connexion.jeton2fa } : {}) };
    const d = lire(await apiRequest(connexion.session, 'POST', `${chemin}${chemin.includes('?') ? '&' : '?'}verbe=get&v=${apiVersion}`, donnees(objet), entetes));
    if (d.code === 210) return { code: 200, data: null };
    if (d.code !== 200) return { code: d.code, message: d.message };
    if (d.token) connexion.jeton = d.token;
    return { code: 200, data: d.data };
  }
  const elements = (reponse, transformer) => reponse.code === 200 ? { code: 200, elements: transformer(reponse.data) } : reponse;
  const liste = valeur => {
    if (!Array.isArray(valeur)) throw new Error('liste inattendue');
    return valeur;
  };

  // Messages reçus de l'année en cours : { code, elements: [{ cle, lu, de, objet }] }
  async function messages(connexion) {
    const url = `/v3/${connexion.eleve ? 'eleves' : 'familles'}/${connexion.id}/messages.awp?force=false&typeRecuperation=received&idClasseur=0&orderBy=date&order=desc&query=&onlyRead=&page=0&itemsPerPage=100&getAll=0`;
    return elements(await appel(connexion, url, { anneeMessages: '' }), data => liste(data?.messages?.received ?? (data ? null : [])).map(m => ({
      cle: String(m.id), lu: !!m.read, objet: texte(m.subject),
      de: [m.from?.civilite, m.from?.prenom, m.from?.nom].filter(Boolean).join(' '),
    })));
  }

  // La valeur d'une note n'est pas retenue : elle ne doit jamais partir dans une notification.
  async function notes(connexion, eleveId) {
    return elements(await appel(connexion, `/v3/eleves/${eleveId}/notes.awp`, { anneeScolaire: '' }), data => liste(data?.notes ?? (data ? null : [])).map(n => ({
      cle: String(n.id ?? `${n.codeMatiere}|${n.date}|${n.devoir}`), matiere: texte(n.libelleMatiere),
    })));
  }

  // { 'AAAA-MM-JJ': [devoir] } : les devoirs à venir.
  async function devoirs(connexion, eleveId) {
    return elements(await appel(connexion, `/v3/Eleves/${eleveId}/cahierdetexte.awp`, {}), data => Object.entries(data || {})
      .flatMap(([date, jour]) => liste(jour).map(d => ({ cle: String(d.idDevoir), matiere: texte(d.matiere), interro: !!d.interrogation, date }))));
  }

  // Cours annulés ou modifiés entre deux dates. Reconnus à leur horaire et leur matière, pas à un
  // identifiant d'EcoleDirecte dont rien ne dit qu'il reste le même d'une lecture à l'autre.
  async function cours(connexion, eleveId, du, au) {
    return elements(await appel(connexion, `/v3/E/${eleveId}/emploidutemps.awp`, { dateDebut: du, dateFin: au }), data => liste(data || [])
      .filter(c => c.typeCours !== 'CONGE' && (c.isAnnule || c.isModifie))
      .map(c => {
        const etat = c.isAnnule ? 'annulé' : 'modifié';
        const matiere = texte(c.matiere || c.text || c.typeCours);
        return { cle: `${c.start_date}|${c.codeMatiere || matiere}|${etat}`, matiere, etat, debut: String(c.start_date) };
      }));
  }

  return { connecter, messages, notes, devoirs, cours };
}

module.exports = { creerClientEd, texte };
