// Ce que le serveur commun demande lui-même à EcoleDirecte pour les notifications : se connecter avec les
// identifiants gardés (coffre.js) et lire la liste des messages reçus. Lecture seule : lister les messages
// ne les marque pas comme lus. Quand appeler, et quoi annoncer : push-serveur.js.
'use strict';

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ugrave: 'ù', icirc: 'î' };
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
    return { code: 200, connexion: { session, jeton: d.token, jeton2fa, id: compte.id, eleve: compte.typeCompte === 'E' } };
  }

  // Messages reçus de l'année en cours : { code, messages: [{ id, lu, de, objet }] }
  async function recus(connexion) {
    const base = connexion.eleve ? 'eleves' : 'familles';
    const url = `/v3/${base}/${connexion.id}/messages.awp?force=false&typeRecuperation=received&idClasseur=0&orderBy=date&order=desc&query=&onlyRead=&page=0&itemsPerPage=100&getAll=0&verbe=get&v=${apiVersion}`;
    const entetes = { 'X-Token': connexion.jeton, ...(connexion.jeton2fa ? { '2fa-token': connexion.jeton2fa } : {}) };
    const d = lire(await apiRequest(connexion.session, 'POST', url, donnees({ anneeMessages: '' }), entetes));
    if (d.code !== 200) return { code: d.code, message: d.message };
    if (d.token) connexion.jeton = d.token;
    const liste = d.data?.messages?.received;
    if (!Array.isArray(liste)) throw new Error('liste de messages inattendue');
    return {
      code: 200,
      messages: liste.map(m => ({
        id: m.id, lu: !!m.read, objet: texte(m.subject),
        de: [m.from?.civilite, m.from?.prenom, m.from?.nom].filter(Boolean).join(' '),
      })),
    };
  }

  return { connecter, recus };
}

module.exports = { creerClientEd, texte };
