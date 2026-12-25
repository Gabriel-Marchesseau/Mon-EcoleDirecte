// Notifications (serveur commun seulement) : bloc des Paramètres, abonnement de l'appareil et ouverture
// depuis une notification. Côté serveur : push-serveur.js ; réception : sw.js.
// Lot 1 : rappels des créneaux personnels, donc compte élève seulement.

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

// Remplit #settings-notifs (dialog des Paramètres). Les choix s'appliquent aussitôt.
async function renderNotifSettings() {
  const bloc = document.getElementById('settings-notifs');
  if (!bloc || document.body.dataset.shared !== '1') return;
  bloc.hidden = false;
  const titre = '<div class="titre">Notifications</div>';
  const info = texte => { bloc.innerHTML = `${titre}<div class="info">${texte}</div>`; };
  if (!_creneauxActifs()) return info('Pour l\'instant, seuls les comptes élèves reçoivent des notifications (rappels de créneaux).');
  if (!_notifsDisponibles()) return info('Ce navigateur ne gère pas les notifications.');
  if (Notification.permission === 'denied') return info('Les notifications sont bloquées pour ce site : autorisez-les dans les réglages du navigateur.');
  if (!token || sessionExpired) return info('Connexion à EcoleDirecte nécessaire.');

  const eleveId = getEleveId();
  info('Chargement…');
  let etat;
  try {
    const abonnement = await _abonnement();
    etat = await _appelPush(`${eleveId}/etat`, { endpoint: abonnement?.endpoint || '' });
  } catch (e) { return info(`Réglages indisponibles : ${e.message}.`); }

  const { delai, creneaux } = etat.preferences;
  const actif = etat.abonne && creneaux && Notification.permission === 'granted';
  const options = [[0, 'à l\'heure'], [5, '5 min avant'], [15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant']]
    .map(([v, t]) => `<option value="${v}"${v === delai ? ' selected' : ''}>${t}</option>`).join('');
  bloc.innerHTML = `${titre}
    <label><input type="checkbox" id="notif-actif"${actif ? ' checked' : ''}> Rappels de créneaux sur cet appareil</label>
    <label>Me prévenir <select id="notif-delai">${options}</select></label>
    <button id="notif-essai" class="btn"${actif ? '' : ' disabled'}>Envoyer une notification d'essai</button>
    <div id="notif-status" class="info" role="status"></div>`;

  const case_ = bloc.querySelector('#notif-actif');
  const liste = bloc.querySelector('#notif-delai');
  const essai = bloc.querySelector('#notif-essai');
  const status = bloc.querySelector('#notif-status');
  const agir = async (element, texte, action) => {
    element.disabled = true;
    status.textContent = '';
    try { await action(); status.textContent = texte; return true; }
    catch (e) { status.textContent = `Échec : ${e.message}.`; return false; }
    finally { element.disabled = false; }
  };

  case_.onchange = async () => {
    const voulu = case_.checked;
    const fait = await agir(case_, voulu ? 'Rappels activés sur cet appareil.' : 'Rappels désactivés sur cet appareil.', async () => {
      if (voulu) {
        const abonnement = await _abonner();
        await _appelPush(eleveId, { appareil: _appareil(abonnement), preferences: { creneaux: true, delai: Number(liste.value) } });
      } else await desabonnerNotifications();
    });
    if (!fait) case_.checked = !voulu;
    essai.disabled = !case_.checked;
  };
  liste.onchange = () => agir(liste, 'Délai enregistré.', () => _appelPush(eleveId, { preferences: { delai: Number(liste.value) } }));
  essai.onclick = () => agir(essai, 'Essai envoyé.', async () => {
    const abonnement = await _abonnement();
    await _appelPush(`${eleveId}/essai`, { endpoint: abonnement?.endpoint || '' });
  });
}

// Notification touchée alors que l'appli est ouverte (cf. sw.js)
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type !== 'ouvrir') return;
    const onglet = ROUTE_TO_TAB[e.data.url];
    if (!onglet || !_currentTabs.some(t => t.id === onglet)) return;
    switchTab(onglet);
    if (onglet === 'edt' && e.data.date) _afficherSemaineDe(e.data.date);
  });
}
