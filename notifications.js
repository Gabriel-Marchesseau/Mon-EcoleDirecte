// Notifications (serveur commun seulement) : onglet des Paramètres, abonnement de l'appareil et ouverture
// depuis une notification. Côté serveur : push-serveur.js ; réception : sw.js.
// Rappels de créneaux : compte élève. Messages : le compte connecté. Notes, devoirs, cours : l'élève
// connecté, ou chacun des enfants d'un compte parent.

function _notifsDisponibles() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }

async function _abonnement() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

function _appareil(abonnement) {
  const { endpoint, keys } = abonnement.toJSON();
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

async function _appelPush(suite, corps) {
  const headers = {};
  if (token) headers['X-Token'] = token;
  if (twoFaToken) headers['2fa-token'] = twoFaToken;
  const demander = async () => {
    const resp = await fetch(`${getProxy()}/push/${suite}`, { method: corps ? 'POST' : 'GET', headers, body: corps && JSON.stringify(corps) });
    return resp.json();
  };
  let d;
  try { d = await demander(); }
  catch (premiere) {
    // Des échecs passagers ont été vus, cause inconnue : un second essai, la première erreur en console
    console.warn(`Notifications, /push/${suite} : ${premiere.message}. Nouvel essai.`);
    await new Promise(suite2 => setTimeout(suite2, 1000));
    try { d = await demander(); }
    catch { throw new Error('serveur injoignable'); }
  }
  if (d.code !== 200) throw new Error(d.message || `code ${d.code}`);
  return d.data;
}

function _octets(base64url) {
  return Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

async function _abonner() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('notifications refusées par le navigateur');
  const cle = _octets((await _appelPush('cle')).cle);
  const reg = await navigator.serviceWorker.ready;
  const ancien = await reg.pushManager.getSubscription();
  if (ancien) {
    const cleAncienne = new Uint8Array(ancien.options.applicationServerKey || []);
    if (cleAncienne.join() === cle.join()) return ancien;
    await ancien.unsubscribe(); // abonnement d'un serveur dont les clés ont changé
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cle });
}

// Choix de l'appareil gardés dans le navigateur entre la déconnexion et la reconnexion, par compte.
// Aucun identifiant : le serveur les efface toujours à la déconnexion.
function _cleChoix(compte) { return compte?.id ? `ed_notifs_${compte.typeCompte === 'E' ? '' : 'P'}${compte.id}` : null; }

let _desabonnement = Promise.resolve();

// Appelé à la déconnexion, sans attendre : marche aussi session expirée.
function desabonnerNotifications() {
  if (document.body.dataset.shared !== '1' || !_notifsDisponibles()) return _desabonnement;
  const cle = _cleChoix(_compte()); // lu tout de suite : la déconnexion efface le compte juste après
  return _desabonnement = (async () => {
    try {
      const abonnement = await _abonnement();
      if (!abonnement) return;
      const { endpoint } = abonnement;
      await abonnement.unsubscribe(); // d'abord : même serveur injoignable, plus rien n'arrive
      // Le serveur connaît encore l'appareil : noter ses choix avant de le retirer
      try {
        const { creneaux, messages, suivi } = await _appelPush('appareil', { endpoint });
        if (cle && (creneaux || messages || Object.keys(suivi || {}).length)) localStorage.setItem(cle, JSON.stringify({ creneaux, messages, suivi }));
      } catch (e) { console.warn('Choix des notifications non mémorisés :', e.message); }
      await _appelPush('desabonner', { endpoint });
    } catch (e) { console.warn('Désabonnement des notifications :', e.message); }
  })();
}

// Appelé à chaque connexion : remet les choix d'avant la déconnexion, sans redemander l'accord déjà donné
// sur cet appareil. En cas d'échec ils restent mémorisés, pour la prochaine ouverture.
async function reappliquerNotifications() {
  if (document.body.dataset.shared !== '1' || !_notifsDisponibles()) return;
  const compte = _compte();
  const cle = _cleChoix(compte);
  try {
    await _desabonnement; // reconnexion rapide : ne pas croiser la déconnexion en cours
    const choix = cle && JSON.parse(localStorage.getItem(cle) || 'null');
    if (!choix || Notification.permission !== 'granted') return;
    const suivi = choix.suivi || {};
    if (choix.messages || Object.keys(suivi).length) await _confierAuServeur({ messages: !!choix.messages, suivi });
    if (choix.creneaux && compte.typeCompte === 'E') {
      await _appelPush(getEleveId(), { appareil: _appareil(await _abonner()) });
    }
    localStorage.removeItem(cle);
  } catch (e) { console.warn('Notifications non réactivées :', e.message); }
}

// Demande au serveur de surveiller EcoleDirecte pour cet appareil : il reçoit les identifiants et les
// garde chiffrés. { messages?: true, suivi?: { élève: [types] } }
async function _confierAuServeur(demande) {
  const session = JSON.parse(localStorage.getItem('ed_session') || 'null');
  if (!session?.u || !session?.p) throw new Error('identifiants absents, reconnectez-vous');
  const abonnement = await _abonner();
  return _appelPush('compte', {
    appareil: _appareil(abonnement), ...demande,
    identifiant: session.u, motdepasse: session.p, fa: session.fa || [], jeton2fa: twoFaToken,
  });
}

const _CONSENTEMENT = 'Pour vous prévenir appli fermée, le serveur de la maison gardera votre identifiant, votre mot de passe et votre réponse de sécurité EcoleDirecte (chiffrés), et consultera régulièrement, de 7 h à 21 h, ce que vous cochez.\n\nIls sont effacés quand vous décochez tout. Continuer ?';

const _SUIVIS = [['notes', 'Nouvelles notes'], ['devoirs', 'Nouveaux devoirs'], ['cours', 'Cours annulés ou modifiés']];

// Élèves dont on peut suivre notes, devoirs et cours : soi-même, ou les enfants d'un compte parent.
function _elevesSuivis() {
  const acc = accountData?.accounts ? accountData.accounts[0] : accountData;
  if (!acc) return [];
  if (acc.typeCompte === 'E') return [{ id: String(acc.id), prenom: '' }];
  return (acc.profile?.eleves || acc.eleves || []).map(e => ({ id: String(e.id), prenom: e.prenom || `Élève ${e.id}` }));
}

// Remplit #settings-notifs (dialog des Paramètres) et le bouton d'essai de l'onglet Diagnostic. Les choix
// s'appliquent aussitôt ; seul un échec est signalé.
async function renderNotifSettings(erreur = '') {
  const bloc = document.getElementById('settings-notifs');
  if (!bloc || document.body.dataset.shared !== '1') return;
  bloc.hidden = false;
  const essai = document.getElementById('settings-notif-essai');
  const info = texte => {
    bloc.innerHTML = `<div class="info">${texte}</div>`;
    if (essai) essai.hidden = true;
  };
  if (!_notifsDisponibles()) return info('Ce navigateur ne gère pas les notifications.');
  if (Notification.permission === 'denied') return info('Les notifications sont bloquées pour ce site : autorisez-les dans les réglages du navigateur.');

  if (!bloc.querySelector('label')) info('Chargement…'); // au redessin, l'affichage reste en place
  let etat;
  try {
    const abonnement = await _abonnement();
    etat = await _appelPush('appareil', { endpoint: abonnement?.endpoint || '' });
  } catch (e) { return info(`Réglages indisponibles : ${e.message}.`); }

  const permis = Notification.permission === 'granted';
  const rappels = permis && etat.creneaux;
  const messages = permis && etat.messages;
  const suivi = permis ? etat.suivi || {} : {};
  const eleves = etat.messagesPossibles ? _elevesSuivis() : [];
  const surveille = messages || Object.keys(suivi).length > 0;
  const eleve = _creneauxActifs();
  const connecte = token && !sessionExpired;
  const coche = v => v ? ' checked' : '';
  const options = [[0, 'à l\'heure'], [5, '5 min avant'], [15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant']]
    .map(([v, t]) => `<option value="${v}"${v === etat.delai ? ' selected' : ''}>${t}</option>`).join('');
  bloc.innerHTML = `
    <div class="info">Sur cet appareil :</div>
    ${eleve ? `<label><input type="checkbox" id="notif-creneaux"${coche(rappels)}${connecte || rappels ? '' : ' disabled'}> Rappels de créneaux</label>
    <label class="notif-option">Me prévenir <select id="notif-delai">${options}</select></label>` : ''}
    ${etat.messagesPossibles ? `<label><input type="checkbox" id="notif-messages"${coche(messages)}${connecte || messages ? '' : ' disabled'}> Nouveaux messages${_childEleveView ? ' (de votre compte)' : ''}</label>
` : ''}
    <div class="notif-eleves"></div>
    ${etat.messagesPossibles ? `<label><input type="checkbox" id="notif-apercu"${coche(etat.apercu)}${surveille ? '' : ' disabled'}> Afficher les détails (expéditeur, matière…)</label>` : ''}
    ${etat.avis ? '<div class="info notif-avis"></div>' : ''}
    <div id="notif-erreur" class="notif-erreur" role="alert"></div>`;
  if (etat.avis) bloc.querySelector('.notif-avis').textContent = etat.avis;
  // Un groupe de cases par élève ; le prénom est écrit en texte, jamais en HTML
  const zone = bloc.querySelector('.notif-eleves');
  for (const eleve of eleves) {
    if (eleve.prenom) zone.appendChild(Object.assign(document.createElement('div'), { className: 'info', textContent: `${eleve.prenom} :` }));
    for (const [type, libelle] of _SUIVIS) {
      const label = document.createElement('label');
      if (eleve.prenom) label.className = 'notif-option';
      const actif = !!suivi[eleve.id]?.includes(type);
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: actif, disabled: !(connecte || actif) });
      box.dataset.suivi = `${type}:${eleve.id}`;
      label.append(box, ` ${libelle}`);
      zone.appendChild(label);
    }
  }
  bloc.querySelector('#notif-erreur').textContent = erreur;

  const endpoint = async () => (await _abonnement())?.endpoint || '';
  // Exécute puis redessine d'après le serveur, qui fait foi.
  const agir = async (element, action) => {
    element.disabled = true;
    // Un choix fait à la main l'emporte sur ceux qui attendaient d'être remis
    const memoire = _cleChoix(_compte());
    if (memoire) localStorage.removeItem(memoire);
    // Tourne jusqu'au redessin ; assez petit pour ne pas changer la hauteur de la ligne
    element.closest('label')?.appendChild(Object.assign(document.createElement('span'), { className: 'spinner notif-attente' }));
    bloc.querySelector('#notif-erreur').textContent = '';
    let echec = '';
    try { await action(); }
    catch (e) { echec = `Échec : ${e.message.replace(/\.$/, '')}.`; }
    await renderNotifSettings(echec);
  };
  // Décocher le dernier type désabonne le navigateur
  const retirer = async changement => {
    const e = await _appelPush('appareil', { endpoint: await endpoint(), ...changement });
    if (!e.creneaux && !e.messages && !Object.keys(e.suivi || {}).length) await desabonnerNotifications();
  };
  // Identifiants déjà gardés pour cet appareil : un simple réglage, sans nouvelle connexion à EcoleDirecte
  const confier = async (demande, reglage) => {
    if (etat.serveur) return _appelPush('appareil', { endpoint: await endpoint(), ...reglage });
    return _confierAuServeur(demande);
  };
  const accepte = el => {
    if (!el.checked || etat.serveur || window.confirm(_CONSENTEMENT)) return true;
    el.checked = false;
    return false;
  };
  const brancher = (id, evenement, fonction) => { const el = bloc.querySelector(id); if (el) el[evenement] = () => fonction(el); };

  brancher('#notif-creneaux', 'onchange', el => agir(el, async () => {
    if (!el.checked) return retirer({ creneaux: false });
    const delai = Number(bloc.querySelector('#notif-delai').value);
    const abonnement = await _abonner();
    await _appelPush(getEleveId(), { appareil: _appareil(abonnement), preferences: { delai } });
  }));
  brancher('#notif-messages', 'onchange', el => {
    if (!accepte(el)) return;
    return agir(el, () => el.checked ? confier({ messages: true }, { messages: true }) : retirer({ messages: false }));
  });
  zone.querySelectorAll('input').forEach(el => el.onchange = () => {
    if (!accepte(el)) return;
    const [type, id] = el.dataset.suivi.split(':');
    const choix = { ...suivi, [id]: [...(suivi[id] || []).filter(t => t !== type), ...(el.checked ? [type] : [])] };
    if (!choix[id].length) delete choix[id];
    return agir(el, () => el.checked ? confier({ suivi: choix }, { suivi: choix }) : retirer({ suivi: choix }));
  });
  // Sans abonnement, le délai choisi sera envoyé à l'activation
  if (etat.abonne) brancher('#notif-delai', 'onchange', el => agir(el, async () => _appelPush('appareil', { endpoint: await endpoint(), delai: Number(el.value) })));
  brancher('#notif-apercu', 'onchange', el => agir(el, async () => _appelPush('appareil', { endpoint: await endpoint(), apercu: el.checked })));
  if (essai) _boutonEssai(essai, rappels || surveille, endpoint);
}

// Bouton d'essai, dans l'onglet Diagnostic. La notification reçue est la confirmation.
function _boutonEssai(zone, actif, endpoint) {
  zone.hidden = false;
  zone.innerHTML = `<button id="notif-essai" class="btn"${actif ? '' : ' disabled title="Activez d\'abord une notification sur cet appareil"'}>Envoyer une notification d'essai</button>
    <div class="notif-erreur" role="alert"></div>`;
  const bouton = zone.querySelector('button');
  bouton.onclick = async () => {
    bouton.disabled = true;
    zone.querySelector('.notif-erreur').textContent = '';
    try { await _appelPush('appareil/essai', { endpoint: await endpoint() }); }
    catch (e) { zone.querySelector('.notif-erreur').textContent = `Échec : ${e.message.replace(/\.$/, '')}.`; }
    bouton.disabled = false;
  };
}

// ── Ouverture depuis une notification ──────────────────────────────────
// Adresse : /messages, /notes, /devoirs ou /edt, puis ?maj (&eleve=…, &date=… pour un cours).
function _compte() {
  let compte = accountData;
  try { compte ||= JSON.parse(localStorage.getItem('ed_session') || 'null')?.accountData; } catch {}
  return compte?.accounts ? compte.accounts[0] : compte;
}

// La liste gardée en cache daterait d'avant la nouveauté.
function _oublierCache(onglet, params) {
  const eleveId = params.get('eleve') || _childEleveView?.id || _compte()?.id;
  if (!eleveId) return Promise.resolve();
  if (onglet === 'messages') return edCache.delete(`messages:${eleveId}:`);
  if (onglet !== 'edt') return edCache.delete(`${onglet}:${eleveId}`);
  const date = params.get('date');
  if (!date) return Promise.resolve();
  // Même clé que runEdt()
  const lundi = new Date(`${date}T00:00:00`);
  lundi.setDate(lundi.getDate() - (lundi.getDay() + 6) % 7);
  return edCache.delete(`edt:${eleveId}:${lundi.toISOString().substring(0, 10)}`);
}

// Appli pas encore ouverte : préparer la vue (enfant concerné, ou compte parent pour ses messages)
// avant que la session soit restaurée.
if (typeof location !== 'undefined' && location.search?.startsWith('?maj')) {
  const params = new URLSearchParams(location.search);
  const onglet = location.pathname.slice(1);
  const compte = _compte();
  if (compte && compte.typeCompte !== 'E') {
    const vue = `ed_child_view_${compte.id || compte.idLogin || 'default'}`;
    if (params.get('eleve')) localStorage.setItem(vue, params.get('eleve'));
    else if (onglet === 'messages') localStorage.removeItem(vue);
  }
  _oublierCache(onglet, params);
}

// Notification touchée alors que l'appli est ouverte (cf. sw.js)
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', async e => {
    if (e.data?.type !== 'ouvrir') return;
    const [chemin, requete = ''] = e.data.url.split('?');
    const onglet = ROUTE_TO_TAB[chemin];
    if (!onglet) return;
    const params = new URLSearchParams(requete);
    if (params.has('maj')) await _oublierCache(onglet, params);
    // Compte parent : passer à la vue de l'enfant concerné, ou revenir au compte pour ses messages
    const compte = _compte();
    const vue = params.get('eleve') || (onglet === 'messages' ? '' : null);
    if (compte && compte.typeCompte !== 'E' && vue !== null && String(_childEleveView?.id || '') !== vue) {
      const choix = document.getElementById('child-account-selector');
      if (choix) choix.value = vue;
      switchChildAccountView(vue, onglet);
    } else if (_currentTabs.some(t => t.id === onglet)) {
      switchTab(onglet);
    } else return;
    if (onglet === 'edt' && e.data.date) _afficherSemaineDe(e.data.date);
  });
}
