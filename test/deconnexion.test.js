// Deconnexion : le cache est efface, sauf les creneaux personnels (ils n'existent que dans le navigateur).
//
// Le VRAI objet edCache (ecoledirecte.html) et le VRAI code de app.js (logout, enterExpiredMode,
// forceRefresh) tournent dans un contexte `vm`, avec un faux IndexedDB en memoire et un faux
// document minimal : seul ce que ce code utilise est simule.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const APP = read('app.js');
const CACHE = [...read('ecoledirecte.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('const edCache = {'));
function slice(from, to) {
  const start = APP.indexOf(from), end = APP.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `repere absent de app.js : ${from}`);
  return APP.slice(start, end);
}

function fakeIndexedDB(rows) {
  const transaction = () => {
    const tx = {};
    let pending = 0;
    const later = fn => { pending++; setImmediate(() => { fn(); if (!--pending) setImmediate(() => pending || tx.oncomplete?.()); }); };
    const request = run => { const req = {}; later(() => { req.result = run(); req.onsuccess?.({ target: req }); }); return req; };
    tx.objectStore = () => ({
      get: key => request(() => structuredClone(rows.get(key))),
      put: row => request(() => { rows.set(row.key, structuredClone(row)); }),
      delete: key => request(() => { rows.delete(key); }),
      clear: () => request(() => { rows.clear(); }),
      getAllKeys: () => request(() => [...rows.keys()]),
    });
    return tx;
  };
  return { open() { const req = {}; setImmediate(() => { req.result = { transaction }; req.onsuccess({ target: req }); }); return req; } };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(ok => setImmediate(ok)); };

function page() {
  const rows = new Map();
  const elements = {};
  const element = () => ({ style: {}, innerHTML: '', textContent: '', value: '', classList: { add() {}, remove() {} } });
  const context = vm.createContext({
    indexedDB: fakeIndexedDB(rows), window: { dispatchEvent() {} }, CustomEvent, console,
    localStorage: { removeItem() {} }, history: { replaceState() {} }, tabBadges: {},
    document: { body: { classList: { contains: () => false } }, getElementById: id => elements[id] ||= element(), querySelector: () => null, querySelectorAll: () => [] },
    updateFreshnessLabel() {}, checkTabUpdates() {}, resetMsgSearch() {}, resetCreneaux() {}, desabonnerNotifications() { context.desabonnements = (context.desabonnements || 0) + 1; },
    sessionExpired: false, token: '', accountData: null, notesData: null, notesPeriod: null, _childEleveView: null,
    getEleveId: () => context.accountData?.id || '',
  });
  vm.runInContext(CACHE, context);
  vm.runInContext([slice('function logout() {', 'function openEdtDialog('), slice('async function forceRefresh(', '// Mode hors-ligne')].join('\n'), context);
  const run = code => vm.runInContext(code, context);
  return { rows, elements, context, run,
    login(id) { Object.assign(context, { accountData: { id }, token: `jeton-${id}` }); } };
}

const WAYS = {
  'bouton Se deconnecter': p => p.run('logout()'),
  'bouton Se reconnecter (session expiree)': p => {
    p.run('enterExpiredMode()');
    p.run(p.elements['offline-banner'].innerHTML.match(/onclick="([^"]+)"/)[1]);
  },
  'actualisation sans jeton': p => { p.context.token = ''; return p.run('forceRefresh("notes")'); },
};

for (const [name, leave] of Object.entries(WAYS)) {
  test(`${name} : creneaux gardes, reste du cache efface`, async () => {
    const p = page();
    p.login(12);
    // « memos:12 » : reste de l'ancienne fonction Memos, efface comme le reste
    for (const key of ['creneaux:12', 'creneaux-copie:12', 'memos:12', 'notes:12', 'messages:12:', 'accueil:12']) await p.run(`edCache.set(${JSON.stringify(key)}, 'x')`);
    await leave(p);
    await settle();
    assert.deepEqual([...p.rows.keys()], ['creneaux:12']);
    assert.equal(p.context.desabonnements, 1, 'cet appareil est desabonne des notifications');
  });
}
