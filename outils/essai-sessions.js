// Essai préalable au lot 2 des notifications (la VM se connecterait seule à EcoleDirecte). Trois questions :
//   1. une seconde connexion (la VM) invalide-t-elle le jeton de la première (le téléphone) ?
//   2. la réponse à la double authentification (cn/cv) permet-elle de se reconnecter sans question ?
//   3. combien de temps un jeton reste-t-il valable, interrogé toutes les 15 minutes ?
//
//   node outils/essai-sessions.js
//
// Identifiant et mot de passe sont demandés au clavier, envoyés à EcoleDirecte seulement, jamais écrits ni
// affichés. Le rapport (%TEMP%\essai-sessions-ed.txt) ne contient que des codes et des heures : ni
// identifiant, ni nom, ni jeton, ni question de sécurité. Au premier refus de connexion, l'essai s'arrête
// (pas de nouvel essai : un mot de passe faux répété pourrait bloquer le compte). Lecture seule.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const readline = require('readline');

const RACINE = path.join(__dirname, '..');
const API_VERSION = /^const API_VERSION = '([\d.]+)'/m.exec(fs.readFileSync(path.join(RACINE, 'proxy.js'), 'utf8'))[1];
const USER_AGENT = /^const USER_AGENT\s*= '([^']+)'/m.exec(fs.readFileSync(path.join(RACINE, 'proxy.js'), 'utf8'))[1];
const INTERVALLE_MS = 15 * 60 * 1000;
const PASSAGES_MAX = 16; // 4 heures

function requete(chemin, { methode = 'POST', entetes = {}, corps } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: 'api.ecoledirecte.com', path: chemin, method: methode, headers: {
      'User-Agent': USER_AGENT, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://www.ecoledirecte.com/',
      'Origin': 'https://www.ecoledirecte.com', 'X-ApisVer': API_VERSION, 'Content-Type': 'application/x-www-form-urlencoded',
      ...entetes, ...(corps ? { 'Content-Length': Buffer.byteLength(corps) } : {}),
    } }, res => {
      let texte = '';
      res.setEncoding('utf8');
      res.on('data', d => { texte += d; }).on('end', () => resolve({ statut: res.statusCode, entetes: res.headers, texte }));
    });
    req.setTimeout(30000, () => req.destroy(new Error('EcoleDirecte ne répond pas')));
    req.on('error', reject);
    req.end(corps);
  });
}

const decoder = s => Buffer.from(String(s), 'base64').toString('utf8');
const donnees = objet => `data=${encodeURIComponent(JSON.stringify(objet))}`;

// De quoi comprendre une réponse qui n'est pas du JSON, sans recopier son contenu (données personnelles) :
// seulement le titre d'une page HTML. L'adresse est donnée sans ses paramètres ni ses numéros.
function illisible(chemin, r) {
  const titre = /<title>([^<]{0,80})/i.exec(r.texte)?.[1].trim();
  return `réponse illisible à ${chemin.split('?')[0].replace(/\/\d+(?=\/|\.)/g, '/…')} (HTTP ${r.statut}, `
    + `${r.entetes['content-type'] || 'sans type'}, ${r.texte.length} caractères${titre ? `, page « ${titre} »` : ''})`;
}

async function essai({ appeler = requete, demander, dire, noter, attendre }) {
  // Un « appareil » : ses propres cookies, comme le téléphone ou la VM.
  function appareil() {
    let cookies = {}, gtk = '';
    return async (chemin, options = {}) => {
      // Comme proxy.js : un jeton GTK se demande sans les cookies d'avant, sinon la connexion suivante
      // est refusée (505, « identifiant ou mot de passe invalide »)
      if (chemin.includes('gtk=1')) { cookies = {}; gtk = ''; }
      const jarre = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
      const r = await appeler(chemin, { ...options, entetes: { ...(gtk ? { 'X-Gtk': gtk } : {}), ...(jarre ? { Cookie: jarre } : {}), ...options.entetes } });
      for (const c of r.entetes['set-cookie'] || []) {
        const [paire] = c.split(';'), i = paire.indexOf('=');
        if (i > 0) cookies[paire.slice(0, i).trim()] = paire.slice(i + 1).trim();
      }
      if (cookies.GTK) gtk = cookies.GTK;
      let d = {};
      const texte = r.texte.replace(/^\uFEFF/, '').trim();
      // La demande du jeton GTK ne sert qu'à ses cookies : son corps n'est pas lu (l'appli fait de même)
      if (texte && !chemin.includes('gtk=1')) try { d = JSON.parse(texte); } catch { throw new Error(illisible(chemin, r)); }
      return d;
    };
  }

  const identifiant = (await demander('Identifiant EcoleDirecte : ')).trim();
  const motdepasse = (await demander('Mot de passe (des étoiles s\'affichent) : ', true)).trim();

  async function connecter(api, fa) {
    await api(`/v3/login.awp?gtk=1&v=${API_VERSION}`, { methode: 'GET' });
    return api(`/v3/login.awp?v=${API_VERSION}`, { corps: donnees({ identifiant, motdepasse, isReLogin: false, uuid: '', fa }) });
  }
  const exiger = (d, attendu) => {
    if (!attendu.includes(d.code)) throw new Error(`EcoleDirecte répond ${d.code} : ${d.message || 'sans message'}`);
    return d;
  };

  // Connexion « téléphone », avec la question de sécurité si elle est posée.
  const telephone = appareil();
  let d = exiger(await connecter(telephone, []), [200, 250]);
  let fa = [], jeton2fa = '';
  if (d.code === 250) {
    jeton2fa = d.token;
    const entetes = { 'X-Token': jeton2fa, '2fa-token': jeton2fa };
    const q = exiger(await telephone(`/v3/connexion/doubleauth.awp?verbe=get&v=${API_VERSION}`, { entetes, corps: 'data={}' }), [200]).data;
    const choix = q.propositions || q.choices || q.reponses || [];
    dire(`\n${decoder(q.question || q.libelle || '')}`);
    choix.forEach((c, i) => dire(`  ${i + 1}. ${decoder(c.label || c.libelle || c.valeur || c)}`));
    const choisi = choix[Number(await demander('Numéro de la bonne réponse : ')) - 1];
    if (choisi === undefined) throw new Error('numéro hors de la liste, rien n\'a été envoyé');
    const r = exiger(await telephone(`/v3/connexion/doubleauth.awp?verbe=post&v=${API_VERSION}`, { entetes, corps: donnees({ choix: choisi.id || choisi.valeur || choisi }) }), [200]);
    fa = [{ cn: r.data.cn, cv: r.data.cv }];
    d = exiger(await connecter(telephone, fa), [200]);
    noter('Connexion « téléphone » : réussie après la question de sécurité');
  } else {
    noter('Connexion « téléphone » : réussie sans question de sécurité (la question 2 reste sans réponse)');
  }

  const compte = d.data.accounts[0];
  const accueil = `/v3/${compte.typeCompte === 'E' ? 'E' : '1'}/${compte.id}/timelineAccueilCommun.awp?verbe=get&v=${API_VERSION}`;
  noter(`Type de compte : ${compte.typeCompte === 'E' ? 'élève' : 'parent'}`);
  // Un jeton est-il encore accepté ? Rend le code, et suit un jeton renouvelé dans la réponse.
  async function verifier(session, nom) {
    const r = await session.api(accueil, { entetes: { 'X-Token': session.jeton, ...(session.jeton2fa ? { '2fa-token': session.jeton2fa } : {}) }, corps: 'data={}' });
    const change = r.token && r.token !== session.jeton;
    noter(`${nom} : code ${r.code}${change ? ' (jeton renouvelé par EcoleDirecte)' : ''}`);
    if (change) session.jeton = r.token;
    return r.code;
  }
  const a = { api: telephone, jeton: d.token, jeton2fa };
  exiger({ code: await verifier(a, 'Jeton du téléphone, juste après sa connexion') }, [200]);

  // Seconde connexion, « la VM », avec la même réponse de sécurité.
  const vm = appareil();
  const seconde = await connecter(vm, fa);
  noter(seconde.code === 200
    ? 'Question 2 : la VM se connecte sans nouvelle question de sécurité (code 200)'
    : `Question 2 : la VM ne se connecte pas avec la réponse déjà donnée (code ${seconde.code})`);
  exiger(seconde, [200]);
  const b = { api: vm, jeton: seconde.token, jeton2fa };
  await verifier(b, 'Jeton de la VM');
  const apres = await verifier(a, 'Jeton du téléphone, après la connexion de la VM');
  noter(apres === 200
    ? 'Question 1 : la connexion de la VM ne déconnecte pas le téléphone'
    : `Question 1 : la connexion de la VM invalide le jeton du téléphone (code ${apres})`);

  noter('Question 3 : le jeton de la VM est interrogé toutes les 15 minutes, 4 heures au plus');
  dire('\nLaissez cette fenêtre ouverte et le PC éveillé. Ctrl+C arrête l\'essai : le rapport est déjà écrit.');
  for (let i = 1; i <= PASSAGES_MAX; i++) {
    await attendre(INTERVALLE_MS);
    let code;
    try { code = await verifier(b, `Après ${i * 15} min`); }
    catch (e) { noter(`Après ${i * 15} min : ${e.message} (réseau ou veille du PC ?)`); continue; }
    if (code !== 200) { noter(`Question 3 : le jeton a cessé d'être accepté après ${i * 15} min`); return; }
  }
  noter('Question 3 : le jeton est encore accepté après 4 heures');
}

// Saisie au clavier ; `cache` : une étoile par caractère, pour voir que la frappe ou le collage est pris.
function demander(question, cache, entree = process.stdin, sortie = process.stdout) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: entree, output: sortie, terminal: true });
    rl.question(question, reponse => { rl.close(); if (cache) sortie.write('\n'); resolve(reponse); });
    // La question est déjà écrite : ensuite, on redessine nous-mêmes la ligne
    if (cache) rl._writeToOutput = () => {
      readline.clearLine(sortie, 0);
      readline.cursorTo(sortie, 0);
      sortie.write(question + '*'.repeat(rl.line.length));
    };
    rl.on('SIGINT', () => process.exit(1));
  });
}

if (require.main === module) {
  const rapport = path.join(os.tmpdir(), 'essai-sessions-ed.txt');
  fs.writeFileSync(rapport, `Essai des sessions EcoleDirecte, API ${API_VERSION}, ${new Date().toLocaleString('fr-FR')}\n`);
  const noter = texte => {
    const ligne = `${new Date().toLocaleTimeString('fr-FR')}  ${texte}`;
    console.log(ligne);
    fs.appendFileSync(rapport, `${ligne}\n`);
  };
  console.log(`Rapport : ${rapport}\n`);
  essai({ demander, dire: console.log, noter, attendre: ms => new Promise(ok => setTimeout(ok, ms)) })
    .catch(e => { noter(`Essai arrêté : ${e.message}`); process.exitCode = 1; });
}

module.exports = { essai, demander };
