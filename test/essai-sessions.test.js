// outils/essai-sessions.js face à un faux EcoleDirecte : conclusions, arrêt au premier refus, et rien de
// secret dans le rapport.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { essai, demander } = require('../outils/essai-sessions');

const b64 = s => Buffer.from(s).toString('base64');

// `invalide` : une nouvelle connexion invalide le jeton précédent. `dureeVie` : contrôles acceptés par jeton.
async function lancer({ invalide = false, motDePasseRefuse = false, dureeVie = Infinity } = {}) {
  const rapport = [], appels = [];
  let numero = 0, valide = '', gtks = 0;
  const controles = {};
  const appeler = async (chemin, { entetes, corps }) => {
    appels.push({ chemin, entetes });
    const json = (o, cookies) => ({ entetes: cookies ? { 'set-cookie': cookies } : {}, texte: o ? JSON.stringify(o) : '' });
    // Comme le vrai : un GTK neuf n'est donné qu'à une demande sans cookie, et lui seul permet de se connecter
    if (chemin.includes('gtk=1')) { gtks++; return json(null, entetes.Cookie ? undefined : [`GTK=g${gtks}; path=/`]); }
    if (/login\.awp\?v=/.test(chemin) && (entetes['X-Gtk'] !== `g${gtks}` || entetes.Cookie !== `GTK=g${gtks}`)) return json({ code: 505, message: 'GTK périmé' });
    if (chemin.includes('doubleauth') && chemin.includes('verbe=get')) return json({ code: 200, data: { question: b64('SECRET-QUESTION'), propositions: [b64('SECRET-A'), b64('SECRET-B')] } });
    if (chemin.includes('doubleauth')) return json({ code: 200, data: { cn: 'SECRET-CN', cv: 'SECRET-CV' } });
    if (chemin.includes('login.awp')) {
      if (motDePasseRefuse) return json({ code: 505, message: 'Identifiant et/ou mot de passe invalide' });
      const d = JSON.parse(decodeURIComponent(corps.slice(5)));
      if (!d.fa.length) return json({ code: 250, token: 'SECRET-2FA' });
      valide = `SECRET-JETON-${++numero}`;
      return json({ code: 200, token: valide, data: { accounts: [{ id: 7, typeCompte: '1', nom: 'SECRET-NOM' }] } });
    }
    const jeton = entetes['X-Token'];
    controles[jeton] = (controles[jeton] || 0) + 1;
    return json({ code: (invalide && jeton !== valide) || controles[jeton] > dureeVie ? 520 : 200 });
  };
  const saisies = ['SECRET-ID', 'SECRET-MDP', '2'];
  let erreur;
  await essai({ appeler, demander: async () => saisies.shift(), dire() {}, noter: t => rapport.push(t), attendre: async () => {} })
    .catch(e => { erreur = e.message; });
  return { rapport: rapport.join('\n'), appels, erreur };
}

test('sessions indépendantes et jeton durable ; rien de secret dans le rapport', async () => {
  const { rapport, appels, erreur } = await lancer();
  assert.equal(erreur, undefined);
  assert.match(rapport, /Question 2 : la VM se connecte sans nouvelle question/);
  assert.match(rapport, /Question 1 : la connexion de la VM ne déconnecte pas/);
  assert.match(rapport, /encore accepté après 4 heures/);
  assert.doesNotMatch(rapport, /SECRET/);
  assert.ok(appels.some(a => a.chemin.startsWith('/v3/1/7/timelineAccueilCommun')), 'compte parent');
  assert.doesNotMatch(appels.map(a => a.chemin).join(), /verbe=(put|delete)/);
});

test('une connexion de la VM qui déconnecte le téléphone, et un jeton qui expire, sont signalés', async () => {
  const { rapport } = await lancer({ invalide: true, dureeVie: 3 });
  assert.match(rapport, /Question 1 : la connexion de la VM invalide le jeton du téléphone \(code 520\)/);
  assert.match(rapport, /cessé d'être accepté après 45 min/);
});

test('mot de passe refusé : une seule tentative', async () => {
  const { appels, erreur } = await lancer({ motDePasseRefuse: true });
  assert.match(erreur, /505/);
  assert.equal(appels.filter(a => /login\.awp\?v=/.test(a.chemin)).length, 1);
});

test('réponse qui n\'est pas du JSON : l\'étape est nommée, le contenu n\'est pas recopié', async () => {
  const rapport = [];
  const appeler = async chemin => chemin.includes('gtk=1')
    ? { statut: 200, entetes: {}, texte: 'pas du JSON' }
    : { statut: 403, entetes: { 'content-type': 'text/html' }, texte: '<html><title>Accès refusé</title>SECRET</html>' };
  const erreur = await essai({ appeler, demander: async () => 'x', dire() {}, noter: t => rapport.push(t) }).catch(e => e.message);
  assert.match(erreur, /réponse illisible à \/v3\/login\.awp \(HTTP 403, text\/html, \d+ caractères, page « Accès refusé »\)/);
  assert.doesNotMatch(erreur, /SECRET/);
});

test('saisie : deux questions de suite, caractères spéciaux et effacement ; le mot de passe n\'est pas recopié', async () => {
  const entree = new PassThrough(), sortie = new PassThrough();
  let ecran = '';
  sortie.on('data', d => { ecran += d; });
  const taper = async (cache, texte) => {
    const reponse = demander('? ', cache, entree, sortie);
    entree.write(texte);
    return reponse;
  };
  assert.equal(await taper(false, 'prenom.nom\r'), 'prenom.nom');
  assert.equal(await taper(true, 'é&%+=#"\\ à€Z\x7f!\r'), 'é&%+=#"\\ à€!');
  assert.equal(await taper(false, '2\r'), '2');
  assert.doesNotMatch(ecran, /é&|à€/);
  assert.match(ecran, /\*{5}/);
});
