// Deconnexion : les memos (qui n'existent que dans le navigateur) sont gardes, le reste du cache est efface.
//
// Le VRAI objet edCache (ecoledirecte.html) et le VRAI code de app.js (logout, enterExpiredMode,
// forceRefresh, memos) tournent dans un contexte `vm`, avec un faux IndexedDB en memoire et un faux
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
    updateFreshnessLabel() {}, checkTabUpdates() {}, resetMsgSearch() {}, resetCreneaux() {},
    sessionExpired: false, token: '', accountData: null, notesData: null, notesPeriod: null, _childEleveView: null,
    getEleveId: () => context.accountData?.id || '',
  });
  vm.runInContext(CACHE, context);
  vm.runInContext([slice('function logout() {', 'function openEdtDialog('), slice('async function forceRefresh(', '// Mode hors-ligne'),
    slice('function memoBack() {', 'function msgBack()'), slice('let memosCache ', 'function toggleMemosFaits(')].join('\n'), context);
  const run = code => vm.runInContext(code, context);
  return { rows, elements, context, run,
    login(id) { Object.assign(context, { accountData: { id }, token: `jeton-${id}` }); },
    async addMemo(id, titre) { await run(`memosCache.unshift(${JSON.stringify({ id, titre, contenu: `contenu ${titre}`, dateCreation: '2026-12-14' })}); saveMemos()`); },
    titres: () => [...run('memosCache.map(m => m.titre)')] };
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
  test(`${name} : memos gardes, reste du cache efface`, async () => {
    const p = page();
    p.login(12);
    await p.addMemo('a', 'Piscine');
    for (const key of ['notes:12', 'messages:12:', 'accueil:12', 'autre-memos:12']) await p.run(`edCache.set(${JSON.stringify(key)}, 'x')`);
    await leave(p);
    await settle();
    assert.deepEqual([...p.rows.keys()], ['memos:12']);

    p.login(12);
    await p.run('loadMemos()');
    assert.deepEqual(p.titres(), ['Piscine'], 'retrouves a la reconnexion');
    assert.match(p.elements['memos-result'].innerHTML, /Piscine/);
  });
}

test('un autre compte ne voit pas les memos du precedent, et chacun garde les siens', async () => {
  const p = page();
  p.login(12);
  await p.addMemo('a', 'Secret');
  p.run('renderMemosFromCache(); openMemoDetail("a")');
  assert.match(p.elements['memos-result'].innerHTML, /Secret/);
  assert.match(p.elements['memo-detail-panel'].innerHTML, /Secret/);

  p.run('logout()');
  assert.deepEqual(p.titres(), [], 'plus rien en memoire');
  assert.equal(p.run('selectedMemoId'), null);
  for (const id of ['memos-result', 'memo-detail-panel']) assert.doesNotMatch(p.elements[id].innerHTML, /Secret/, id);
  await settle();

  p.login(123);
  await p.run('loadMemos()');
  assert.deepEqual(p.titres(), []);
  await p.addMemo('b', 'Autre');
  p.run('logout()');
  await settle();
  p.login(12);
  await p.run('loadMemos()');
  assert.deepEqual(p.titres(), ['Secret']);
});

test('compte change pendant la lecture des memos : ceux du precedent ne sont pas repris', async () => {
  const p = page();
  p.login(12);
  await p.addMemo('a', 'Secret');
  const reading = p.run('loadMemos()');
  p.run('logout()');
  p.login(123);
  await reading;
  assert.deepEqual(p.titres(), []);
});

test('deconnexion : les creneaux enregistres dans le navigateur restent, la copie de ceux du serveur part', async () => {
  const p = page();
  await p.run(`edCache.set('creneaux:11', [1])`);
  await p.run(`edCache.set('creneaux-copie:11', [2])`);
  p.run('logout()');
  await settle();
  assert.deepEqual([...p.rows.keys()], ['creneaux:11']);
});
