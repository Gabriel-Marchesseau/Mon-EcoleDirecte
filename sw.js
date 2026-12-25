// Service worker minimal : requis par Chrome pour proposer l'installation de
// l'appli (PWA). Aucun cache de données ici — le cache de données est géré par
// IndexedDB (edCache) et les fichiers statiques sont servis en no-cache par le
// proxy.
//
// Seule fonction : si le proxy ne répond pas (ex. juste après le redémarrage du
// téléphone, le temps que Termux le lance), afficher une page d'attente qui
// réessaie toute seule au lieu de la page d'erreur de Chrome. L'aide affichée
// dépend de la plateforme (Termux sous Android, Start_Mon_EcoleDirecte.bat sur PC ;
// sous Windows, un bouton « Démarrer le serveur » par le protocole
// mon-ecoledirecte-start://, cf. register-protocol.ps1). Sur le serveur commun, rien à
// démarrer : vérifier le Wi-Fi de la maison ou le VPN.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const SHARED = '__SHARED__' === '1'; // substitué par le proxy

const LOCAL_INTRO = `<h2>Démarrage de Mon EcoleDirecte…</h2>
<p>Le serveur local se lance, cela prend quelques secondes.</p>
<p>La page s'ouvrira automatiquement.</p>`;
const SHARED_INTRO = `<h2>Mon EcoleDirecte ne répond pas</h2>
<p>Vérifiez que vous êtes sur le Wi-Fi de la maison, ou que le VPN WireGuard est activé.</p>
<p>La page s'ouvrira automatiquement dès que le serveur répondra.</p>`;

const WAITING_PAGE = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1d4ed8">
<title>Mon EcoleDirecte</title>
<style>
  body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#fff;color:#1f2937;text-align:center;padding:24px;box-sizing:border-box}
  @media (prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}}
  .spin{width:36px;height:36px;border:4px solid #93c5fd;border-top-color:#1d4ed8;border-radius:50%;animation:s 1s linear infinite;margin-bottom:20px}
  @keyframes s{to{transform:rotate(360deg)}}
  p{margin:6px 0;opacity:.75;font-size:14px}
  #help{display:none;margin-top:18px}
  .small{font-size:12px}
  .btn{display:block;margin:10px auto;padding:12px 20px;border-radius:8px;background:#1d4ed8;color:#fff;text-decoration:none;font-size:15px;font-weight:600}
</style></head><body>
<div class="spin"></div>
${SHARED ? SHARED_INTRO : LOCAL_INTRO}
<div id="help">
  <div id="help-android" hidden>
    <p>Le serveur ne répond pas. Appuyez sur le bouton pour ouvrir Termux (si le Play Store s'affiche, appuyez sur « Ouvrir »), puis revenez ici : la page se rechargera toute seule.</p>
    <a class="btn" href="intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.termux;end">Démarrer le serveur (ouvre Termux)</a>
  </div>
  <div id="help-pc" hidden>
    <p id="pc-win" hidden>Le serveur ne répond pas. Appuyez sur le bouton pour le démarrer (ou lancez <b>Start_Mon_EcoleDirecte.bat</b>, dans le dossier de Mon EcoleDirecte) : la page se rechargera toute seule.</p>
    <p id="pc-other">Le serveur ne répond pas. Lancez <b>Start_Mon_EcoleDirecte.bat</b> (double-clic, dans le dossier de Mon EcoleDirecte), puis revenez ici : la page se rechargera toute seule.</p>
    <div id="win-start" hidden>
      <a id="start-btn" class="btn" href="mon-ecoledirecte-start://start">Démarrer le serveur</a>
      <p id="start-note" class="small">Chrome demande une confirmation la première fois. Rien ne se passe ? Relancez <b>Install_Mon_EcoleDirecte.bat</b> une fois (en administrateur) : il enregistre ce bouton dans Windows.</p>
    </div>
  </div>
</div>
<script>
  // Termux n'existe que sous Android : sur PC, le serveur se lance par le .bat.
  document.getElementById(/Android/i.test(navigator.userAgent) ? 'help-android' : 'help-pc').hidden = false;
  // Windows : bouton « Démarrer le serveur » (protocole mon-ecoledirecte-start://, inscrit
  // par register-protocol.ps1). Une page web ne peut pas lancer un programme autrement.
  if (/Windows/i.test(navigator.userAgent)) {
    document.getElementById('pc-win').hidden = false;
    document.getElementById('pc-other').hidden = true;
    document.getElementById('win-start').hidden = false;
    document.getElementById('start-btn').addEventListener('click', function () {
      document.getElementById('start-note').textContent =
        "Démarrage demandé… la page se rechargera dès que le serveur répond. Rien ne se passe ? Relancez Install_Mon_EcoleDirecte.bat une fois (en administrateur) : il enregistre ce bouton dans Windows.";
    });
  }
  function check() {
    // Hors du réseau de la maison, une requête peut rester sans réponse très longtemps
    fetch('/favicon.ico', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      .then(function (r) { if (r.ok) location.reload(); })
      .catch(function () {});
  }
  setInterval(check, 2000);
  // Retour depuis Termux : vérifier tout de suite sans attendre le prochain cycle
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  // Après 6 s sans réponse, afficher l'aide. Android : proposer d'ouvrir Termux (le proxy
  // y démarre via ~/.bashrc).
  // Un lien intent: ne peut pas être suivi automatiquement (Chrome le bloque sans geste
  // de l'utilisateur) et Termux n'accepte pas les liens de navigateur : Chrome passe par
  // la fiche Play Store de Termux, d'où la consigne « Ouvrir ».
  ${SHARED ? '' : "setTimeout(function () { document.getElementById('help').style.display = 'block'; }, 6000);"}
</script>
</body></html>`;

// Serveur commun ouvert hors de la maison sans VPN : la connexion n'échoue pas, elle reste en
// attente. Sans délai, l'écran resterait vide une minute ou plus.
function fetchPage(request) {
  if (!SHARED) return fetch(request);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('délai dépassé')), 10000);
    fetch(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

// Notifications du serveur commun (push-serveur.js). Chrome exige qu'un message reçu s'affiche.
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data.json(); } catch {}
  event.waitUntil(self.registration.showNotification(d.titre || 'Mon EcoleDirecte', {
    body: d.corps || '', tag: d.tag, icon: '/icon-192.png', data: { url: d.url || '/', date: d.date },
  }));
});

// Toucher la notification : revenir à l'appli ouverte, sinon l'ouvrir sur la bonne page.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const { url = '/', date } = event.notification.data || {};
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(fenetres => {
    if (!fenetres.length) return self.clients.openWindow(url);
    fenetres[0].postMessage({ type: 'ouvrir', url, date });
    return fenetres[0].focus();
  }));
});

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetchPage(event.request).catch(() =>
      new Response(WAITING_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    )
  );
});
