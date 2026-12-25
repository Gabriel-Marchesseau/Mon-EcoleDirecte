// Notifications (serveur commun seulement) : onglet des Paramètres, abonnement de l'appareil et ouverture
// depuis une notification. Côté serveur : push-serveur.js ; réception : sw.js.
// Rappels de créneaux : compte élève. Nouveaux messages : le compte connecté, élève ou parent.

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
  let d;
  try {
    const resp = await fetch(`${getProxy()}/push/${suite}`, { method: corps ? 'POST' : 'GET', headers, body: corps && JSON.stringify(corps) });
    d = await resp.json();
  } catch { throw new Error('serveur injoignable'); }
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

// Appelé à la déconnexion, sans attendre : marche aussi session expirée.
async function desabonnerNotifications() {
  if (document.body.dataset.shared !== '1' || !_notifsDisponibles()) return;
  try {
    const abonnement = await _abonnement();
    if (!abonnement) return;
    const { endpoint } = abonnement;
    await abonnement.unsubscribe(); // d'abord : même serveur injoignable, plus rien n'arrive
    await _appelPush('desabonner', { endpoint });
  } catch (e) { console.warn('Désabonnement des notifications :', e.message); }
}

// Active les messages sur cet appareil : le serveur reçoit les identifiants et les garde chiffrés.
async function _activerMessages(preferences) {
  const session = JSON.parse(localStorage.getItem('ed_session') || 'null');
  if (!session?.u || !session?.p) throw new Error('identifiants absents, reconnectez-vous');
  const abonnement = await _abonner();
  return _appelPush('compte', {
    appareil: _appareil(abonnement), preferences,
    identifiant: session.u, motdepasse: session.p, fa: session.fa || [], jeton2fa: twoFaToken,
  });
}

const _CONSENTEMENT_MESSAGES = 'Pour vous prévenir appli fermée, le serveur de la maison gardera votre identifiant, votre mot de passe et votre réponse de sécurité EcoleDirecte (chiffrés), et consultera vos messages toutes les 15 minutes de 7 h à 21 h.\n\nIls sont effacés quand vous désactivez cette option. Continuer ?';

// Remplit #settings-notifs (dialog des Paramètres). Les choix s'appliquent aussitôt.
async function renderNotifSettings(statut = '') {
  const bloc = document.getElementById('settings-notifs');
  if (!bloc || document.body.dataset.shared !== '1') return;
  bloc.hidden = false;
  const info = texte => { bloc.innerHTML = `<div class="info">${texte}</div>`; };
  if (!_notifsDisponibles()) return info('Ce navigateur ne gère pas les notifications.');
  if (Notification.permission === 'denied') return info('Les notifications sont bloquées pour ce site : autorisez-les dans les réglages du navigateur.');

  if (!statut) info('Chargement…');
  let etat;
  try {
    const abonnement = await _abonnement();
    etat = await _appelPush('appareil', { endpoint: abonnement?.endpoint || '' });
  } catch (e) { return info(`Réglages indisponibles : ${e.message}.`); }

  const permis = Notification.permission === 'granted';
  const rappels = permis && etat.creneaux;
  const messages = permis && etat.messages;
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
    <label class="notif-option"><input type="checkbox" id="notif-apercu"${coche(etat.apercu)}${messages ? '' : ' disabled'}> Afficher l'expéditeur et l'objet</label>` : ''}
    ${etat.avis ? '<div class="info notif-avis"></div>' : ''}
    <button id="notif-essai" class="btn"${rappels || messages ? '' : ' disabled'}>Envoyer une notification d'essai</button>
    <div id="notif-status" class="info" role="status"></div>`;
  if (etat.avis) bloc.querySelector('.notif-avis').textContent = etat.avis;
  const status = bloc.querySelector('#notif-status');
  status.textContent = statut;

  const endpoint = async () => (await _abonnement())?.endpoint || '';
  // Exécute puis redessine d'après le serveur, qui fait foi.
  const agir = async (element, attente, texte, action) => {
    element.disabled = true;
    status.textContent = attente;
    let message = texte;
    try { await action(); }
    catch (e) { message = `Échec : ${e.message}.`; }
    await renderNotifSettings(message);
  };
  // Décocher le dernier type désabonne le navigateur
  const retirer = async type => {
    const e = await _appelPush('appareil', { endpoint: await endpoint(), [type]: false });
    if (!e.creneaux && !e.messages) await desabonnerNotifications();
  };
  const brancher = (id, evenement, fonction) => { const el = bloc.querySelector(id); if (el) el[evenement] = () => fonction(el); };

  brancher('#notif-creneaux', 'onchange', el => agir(el, '', el.checked ? 'Rappels activés sur cet appareil.' : 'Rappels désactivés sur cet appareil.', async () => {
    if (!el.checked) return retirer('creneaux');
    const delai = Number(bloc.querySelector('#notif-delai').value);
    const abonnement = await _abonner();
    await _appelPush(getEleveId(), { appareil: _appareil(abonnement), preferences: { delai } });
  }));
  brancher('#notif-messages', 'onchange', el => {
    if (el.checked && !window.confirm(_CONSENTEMENT_MESSAGES)) { el.checked = false; return; }
    return agir(el, el.checked ? 'Vérification auprès d\'EcoleDirecte…' : '', el.checked ? 'Messages activés sur cet appareil.' : 'Messages désactivés sur cet appareil.',
      () => el.checked ? _activerMessages() : retirer('messages'));
  });
  // Sans abonnement, le délai choisi sera envoyé à l'activation
  if (etat.abonne) brancher('#notif-delai', 'onchange', el => agir(el, '', 'Délai enregistré.', async () => _appelPush('appareil', { endpoint: await endpoint(), delai: Number(el.value) })));
  brancher('#notif-apercu', 'onchange', el => agir(el, '', 'Réglage enregistré.', async () => _appelPush('appareil', { endpoint: await endpoint(), apercu: el.checked })));
  brancher('#notif-essai', 'onclick', el => agir(el, '', 'Essai envoyé.', async () => _appelPush('appareil/essai', { endpoint: await endpoint() })));
}

// Ouvert depuis une notification de message : la liste gardée en cache daterait d'avant.
function _oublierMessages() {
  let compte = accountData;
  try { compte ||= JSON.parse(localStorage.getItem('ed_session') || 'null')?.accountData; } catch {}
  const acc = compte?.accounts ? compte.accounts[0] : compte;
  const id = _childEleveView?.id || acc?.id;
  return id ? edCache.delete(`messages:${id}:`) : Promise.resolve();
}
if (typeof location !== 'undefined' && location.pathname === '/messages' && location.search === '?maj') _oublierMessages();

// Notification touchée alors que l'appli est ouverte (cf. sw.js)
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', async e => {
    if (e.data?.type !== 'ouvrir') return;
    const onglet = ROUTE_TO_TAB[e.data.url.split('?')[0]];
    if (!onglet || !_currentTabs.some(t => t.id === onglet)) return;
    if (onglet === 'messages') await _oublierMessages();
    switchTab(onglet);
    if (onglet === 'edt' && e.data.date) _afficherSemaineDe(e.data.date);
  });
}
