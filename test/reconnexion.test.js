// Jeton invalide (520/525/401) : reconnexion silencieuse, puis rejeu de la requete avec le nouveau jeton.
//
// Le VRAI code d'app.js (enveloppe de window.fetch) tourne dans un contexte `vm` avec un faux fetch : aucun reseau.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const start = APP.indexOf('// ── Jeton invalide (');
const end = APP.indexOf('async function silentDoubleAuth(', start);
assert.ok(start > 0 && end > start, "bloc « Jeton invalide » introuvable dans app.js");
const CODE = APP.slice(start, end);
const URL_NOTES = 'http://proxy/v3/eleves/11/notes.awp?verbe=get';

// refus(jeton, url) : statut renvoye par le faux EcoleDirecte ; reauthOk : la reconnexion reussit
function setup({ refus, reauthOk = true }) {
  const ui = { calls: [], reauths: 0 };
  const window = { fetch: async (url, init) => {
    const jeton = new Headers(init?.headers).get('X-Token');
    ui.calls.push(jeton);
    return { status: refus(jeton, url) };
  } };
  ui.context = vm.createContext({
    window, Headers, getProxy: () => 'http://proxy', token: 'ancien', sessionExpired: false,
    localStorage: { getItem: () => JSON.stringify({ u: 'x', p: 'y' }) },
    silentReauth: async () => {
      ui.reauths++;
      await new Promise(ok => setImmediate(ok));
      if (reauthOk) ui.context.token = 'nouveau'; else ui.context.sessionExpired = true;
    },
  });
  vm.runInContext(CODE, ui.context);
  ui.get = (url = URL_NOTES, headers = { 'X-Token': 'ancien' }) => window.fetch(url, { method: 'POST', headers });
  return ui;
}

for (const code of [520, 525, 401]) {
  test(`${code} : une reconnexion, puis la requete rejouee avec le nouveau jeton`, async () => {
    const ui = setup({ refus: j => (j === 'ancien' ? code : 200) });
    assert.equal((await ui.get()).status, 200);
    assert.equal(ui.reauths, 1);
    assert.deepEqual(ui.calls, ['ancien', 'nouveau']);
  });
}

test('401 sur plusieurs requetes en meme temps : une seule reconnexion', async () => {
  const ui = setup({ refus: j => (j === 'ancien' ? 401 : 200) });
  const reps = await Promise.all([ui.get(), ui.get(), ui.get()]);
  assert.deepEqual(reps.map(r => r.status), [200, 200, 200]);
  assert.equal(ui.reauths, 1);
});

test('401 encore apres la reconnexion : reponse rendue, pas de boucle', async () => {
  const ui = setup({ refus: () => 401 });
  assert.equal((await ui.get()).status, 401);
  assert.equal(ui.reauths, 1);
  assert.equal(ui.calls.length, 2);
});

test('reconnexion impossible : reponse d\'origine, rien de rejoue', async () => {
  const ui = setup({ refus: () => 401, reauthOk: false });
  assert.equal((await ui.get()).status, 401);
  assert.equal(ui.calls.length, 1);
});

test('401 a la connexion, sans jeton ou hors API : pas de reconnexion', async () => {
  const ui = setup({ refus: () => 401 });
  await ui.get('http://proxy/v3/login.awp?v=1');
  await ui.get('http://proxy/v3/connexion/doubleauth.awp?verbe=get');
  await ui.get(URL_NOTES, {});
  await ui.get('http://proxy/collabora-url');
  assert.equal(ui.reauths, 0);
  assert.equal(ui.calls.length, 4);
});

test('200, 210 et 403 : reponse rendue telle quelle', async () => {
  for (const code of [200, 210, 403]) {
    const ui = setup({ refus: () => code });
    assert.equal((await ui.get()).status, code);
    assert.equal(ui.reauths, 0);
  }
});

test("app.js et proxy.js annoncent la meme version d'API", () => {
  const lire = f => /const API_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))?.[1];
  assert.ok(lire('app.js'));
  assert.equal(lire('app.js'), lire('proxy.js'));
});
