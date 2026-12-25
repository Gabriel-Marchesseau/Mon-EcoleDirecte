// Page d'attente du service worker (sw.js) : affichee quand le proxy ne repond pas.
// La consigne depend de la plateforme : Termux sous Android, Start_Mon_EcoleDirecte.bat sur PC,
// et sous Windows un bouton « Demarrer le serveur » (protocole mon-ecoledirecte-start://).
//
// Le test charge le VRAI sw.js dans un contexte `vm` avec un faux `self`, declenche son
// gestionnaire `fetch` avec un reseau en panne, puis execute le script de la page obtenue
// contre un faux document minimal (pas de jsdom dans ce depot) : seuls `hidden`, `style`,
// `textContent` et les ecouteurs `click` sont simules, c'est tout ce que le script utilise.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 15; 23021RAA2Y) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36';
const UA_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const UA_LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

// `shared` : sw.js tel que le proxy le sert sur le serveur commun.
async function waitingPageHtml({ shared = false, fetch = () => Promise.reject(new Error('proxy arrete')), setTimeout } = {}) {
  const listeners = {};
  const self = { addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting() {}, clients: { claim() {} } };
  const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8').replace(/__SHARED__/g, shared ? '1' : '');
  vm.runInNewContext(source, { self, Response, fetch, setTimeout, clearTimeout() {} });
  let response;
  listeners.fetch({ request: { mode: 'navigate' }, respondWith: p => { response = p; } });
  const res = await response;
  assert.equal(res.status, 503);
  return res.text();
}

// Elements du HTML, avec leur attribut `hidden` initial, puis execution du <script> de la page.
function open(html, userAgent) {
  const elements = {};
  for (const m of html.matchAll(/<(\w+)\s+id="([^"]+)"([^>]*)>/g)) {
    elements[m[2]] = { tag: m[1], hidden: /\bhidden\b/.test(m[3]), style: {}, textContent: '', listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      click() { (this.listeners.click || []).forEach(fn => fn({})); } };
  }
  const document = {
    hidden: false,
    getElementById(id) { assert.ok(elements[id], `element #${id} absent du HTML`); return elements[id]; },
    addEventListener() {},
  };
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, {
    document, navigator: { userAgent }, AbortSignal,
    fetch: () => Promise.reject(new Error('proxy arrete')),
    location: { reload() { throw new Error('la page ne doit pas se recharger'); } },
    setInterval() {}, setTimeout(fn) { fn(); },
  });
  return elements;
}

test('sur Windows : bouton « Demarrer le serveur » (mon-ecoledirecte-start://), aide si rien ne se passe, jamais Termux', async () => {
  const html = await waitingPageHtml();
  const el = open(html, UA_WINDOWS);
  assert.equal(el.help.style.display, 'block', "l'aide s'affiche");
  assert.equal(el['help-android'].hidden, true, 'pas de Termux sous Windows');
  assert.equal(el['help-pc'].hidden, false);
  assert.equal(el['win-start'].hidden, false, 'le bouton est visible');
  assert.equal(el['pc-win'].hidden, false, 'le texte qui renvoie au bouton est visible');
  assert.equal(el['pc-other'].hidden, true);
  assert.match(html, /<a id="start-btn" class="btn" href="mon-ecoledirecte-start:\/\/start">Démarrer le serveur<\/a>/);
  // Protocole non inscrit : le clic ne fait rien, l'aide dit quoi faire.
  assert.match(html, /id="start-note"[^>]*>[^<]*Rien ne se passe \?[^]*?Install_Mon_EcoleDirecte\.bat/);
  el['start-btn'].click();
  assert.match(el['start-note'].textContent, /Démarrage demandé/);
  assert.match(el['start-note'].textContent, /Install_Mon_EcoleDirecte\.bat/);
});

test('macOS et Linux : consigne Start_Mon_EcoleDirecte.bat, sans bouton de demarrage ni Termux', async () => {
  const html = await waitingPageHtml();
  for (const ua of [UA_MAC, UA_LINUX]) {
    const el = open(html, ua);
    assert.equal(el['help-pc'].hidden, false, ua);
    assert.equal(el['help-android'].hidden, true, ua);
    assert.equal(el['win-start'].hidden, true, `bouton masque pour ${ua}`);
    assert.equal(el['pc-win'].hidden, true, ua);
    assert.equal(el['pc-other'].hidden, false, ua);
  }
});

test('sur Android : bouton Termux, ni consigne du PC ni bouton de demarrage Windows', async () => {
  const html = await waitingPageHtml();
  const el = open(html, UA_ANDROID);
  assert.equal(el['help-android'].hidden, false);
  assert.equal(el['help-pc'].hidden, true);
  assert.equal(el['win-start'].hidden, true);
  assert.match(html, /href="intent:\/\/#Intent;[^"]*package=com\.termux;end"/);
});

test('serveur commun : ni Termux ni .bat, mais Wi-Fi ou VPN', async () => {
  const html = await waitingPageHtml({ shared: true, setTimeout() {} });
  assert.match(html, /Wi-Fi de la maison, ou que le VPN WireGuard/);
  assert.doesNotMatch(html, /Le serveur local se lance/);
  for (const ua of [UA_ANDROID, UA_WINDOWS]) assert.notEqual(open(html, ua).help.style.display, 'block', ua);
  assert.doesNotMatch(await waitingPageHtml(), /VPN/, 'proxy local inchange');
});

test('serveur commun injoignable sans erreur (hors de la maison, sans VPN) : page d\'attente apres un delai', async () => {
  let delay;
  const html = await waitingPageHtml({ shared: true, fetch: () => new Promise(() => {}), setTimeout(fn, ms) { delay = ms; fn(); } });
  assert.match(html, /VPN WireGuard/);
  assert.ok(delay > 0 && delay <= 15000, `delai : ${delay}`);
});

// ── Notifications (push-serveur.js) ────────────────────────
function swEvenements(fenetres) {
  const listeners = {}, fait = [];
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting() {},
    registration: { showNotification: async (titre, options) => fait.push(['affiche', titre, options]) },
    clients: { claim() {}, matchAll: async () => fenetres, openWindow: async url => fait.push(['ouvre', url]) },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), { self, Response, setTimeout, clearTimeout });
  const lancer = async (type, event) => { let attente; listeners[type]({ ...event, waitUntil: p => { attente = p; } }); await attente; };
  return { fait, lancer };
}

test('notification reçue : affichée ; touchée, elle ouvre l\'appli ou revient à la fenêtre ouverte', async () => {
  const messages = [];
  const fermee = swEvenements([]);
  await fermee.lancer('push', { data: { json: () => ({ titre: 'Exposé', corps: 'Dans 15 min', tag: 't', url: '/edt', date: '2026-12-15' }) } });
  const [, titre, options] = fermee.fait[0];
  assert.equal(titre, 'Exposé');
  assert.equal(options.body, 'Dans 15 min');
  const notification = { close() {}, data: options.data };
  await fermee.lancer('notificationclick', { notification });
  assert.deepEqual(fermee.fait[1], ['ouvre', '/edt']);

  const ouverte = swEvenements([{ postMessage: m => messages.push(JSON.parse(JSON.stringify(m))), focus: async () => {} }]);
  await ouverte.lancer('notificationclick', { notification });
  assert.deepEqual(messages, [{ type: 'ouvrir', url: '/edt', date: '2026-12-15' }]);
  assert.equal(ouverte.fait.length, 0);

  const illisible = swEvenements([]);
  await illisible.lancer('push', { data: null });
  assert.equal(illisible.fait[0][1], 'Mon EcoleDirecte', 'un message illisible s\'affiche quand même');
});
