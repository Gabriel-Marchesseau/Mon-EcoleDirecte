// Parametres -> « Tester l'API EcoleDirecte » : liste des adresses, lecture des reponses, comparaison au test precedent.
//
// Le VRAI code d'app.js (bloc « Diagnostic de l'API EcoleDirecte ») tourne dans un contexte `vm` avec un faux
// document minimal et un faux `fetch` : aucun appel reseau.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const start = APP.indexOf("// ── Diagnostic de l'API EcoleDirecte");
const end = APP.indexOf('async function forceRefresh(', start);
assert.ok(start > 0 && end > start, "bloc du diagnostic introuvable dans app.js");
const CODE = APP.slice(start, end);

const PARENT = { id: 700, idLogin: 701, typeCompte: '1', profile: { eleves: [
  { id: 11, prenom: 'Gabriel', classe: { id: 51 } },
  { id: 12, prenom: 'Emilie', classe: { id: 52 } },
] } };
const ELEVE = { id: 11, idLogin: 81, typeCompte: 'E', profile: { classe: { id: 51 } } };

// Element factice : garde son innerHTML, ses enfants par id, ses gestionnaires
function fakeEl() {
  const el = { innerHTML: '', textContent: '', style: {}, disabled: false, children: [], byId: {},
    classList: { list: [], add(c) { this.list.push(c); } },
    appendChild(c) { this.children.push(c); c.parent = this; },
    remove() { this.removed = true; },
    querySelector(sel) { return (this.byId[sel] ||= fakeEl()); },
  };
  return el;
}

function setup({ account = PARENT, store = {} } = {}) {
  const ui = { calls: [], pending: [], cells: {}, store, body: fakeEl() };
  const fakeFetch = (url, opts) => {
    const call = { url, opts };
    ui.calls.push(call);
    return new Promise((ok, ko) => ui.pending.push({ call,
      json: data => ok({ status: 200, text: async () => JSON.stringify(data) }),
      raw: (status, text) => ok({ status, text: async () => text }),
      fail: msg => ko(new TypeError(msg)) }));
  };
  ui.context = vm.createContext({
    document: {
      createElement: () => fakeEl(), body: ui.body,
      querySelector: sel => (ui.cells[sel] ||= fakeEl()),
    },
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    navigator: { clipboard: { writeText: async t => { ui.copied = t; } } },
    performance: { now: () => 0 }, setTimeout: () => 0, console,
    fetch: fakeFetch, getProxy: () => 'http://proxy', API_VERSION: '9.9.9', token: 'jeton', twoFaToken: '',
    sessionExpired: false, accountData: { accounts: [account] }, _currentAccountId: account.id,
    _settingsOverlayEl: null, getProjectVersion: () => '2026.12.18',
    getMondayOfWeek: () => new Date(2026, 11, 14), getCurrentAnnee: () => '2026-2027',
    getIdClasse: () => account.profile?.classe?.id || '',
  });
  vm.runInContext(CODE, ui.context);
  ui.run = code => vm.runInContext(code, ui.context);
  ui.flush = () => new Promise(ok => setImmediate(ok));
  return ui;
}

test('compte parent : un groupe parent puis un groupe par enfant, toutes en lecture', () => {
  const ui = setup();
  const groups = ui.run('apiDiagGroups()');
  assert.deepEqual(Array.from(groups, g => g.id), ['parent', 'enfant-11', 'enfant-12']);
  assert.equal(groups[1].title, 'Vue enfant : Gabriel');
  const all = groups.flatMap(g => g.probes);
  for (const p of all) {
    assert.match(p.path, /[?&]verbe=get(list)?(&|$)/, `${p.label} : ${p.path}`);
    assert.doesNotMatch(p.path, /verbe=(put|post|delete)|login\.awp|telechargement|televersement/i, p.label);
    // Le contenu d'un message le marquerait comme lu
    assert.doesNotMatch(p.path, /\/messages\/\d+\.awp/, p.label);
  }
  const parentMsg = groups[0].probes.find(p => p.label === 'Messages reçus');
  assert.match(parentMsg.path, /^\/v3\/familles\/700\/messages\.awp\?/);
  const childMsg = groups[2].probes.find(p => p.label === 'Messages reçus');
  assert.match(childMsg.path, /^\/v3\/eleves\/12\/messages\.awp\?/);
  assert.equal(groups[0].probes[0].path, '/v3/logins/701.awp?verbe=get');
  assert.ok(groups[1].probes.some(p => p.path === '/v3/Classes/51/viedelaclasse.awp?verbe=get'));
  assert.ok(groups[1].probes.some(p => p.label === 'Autorisations de sortie'));
  assert.ok(!groups[1].probes.some(p => p.label === 'QCM'), 'QCM masque en vue enfant');
  const edt = groups[1].probes.find(p => p.label === 'Emploi du temps');
  assert.equal(JSON.stringify(edt.data), '{"dateDebut":"2026-12-14","dateFin":"2026-12-20"}');
});

test('compte eleve : un seul groupe, avec accueil, QCM, espaces, manuels et contacts', () => {
  const ui = setup({ account: ELEVE });
  const groups = ui.run('apiDiagGroups()');
  assert.equal(groups.length, 1);
  const labels = groups[0].probes.map(p => p.label);
  for (const l of ['Accueil', 'QCM', 'Sondages', 'Espaces de travail', 'Manuels', 'Contacts : professeurs']) assert.ok(labels.includes(l), l);
  assert.ok(!labels.includes('Autorisations de sortie'));
  assert.ok(groups[0].probes.some(p => p.path === '/v3/E/11/timelineAccueilCommun.awp?verbe=get'));
  assert.ok(groups[0].probes.some(p => p.path.includes('professeurs.awp?nom=&idClasse=51&')));
});

test('probeApi : code 200, 210, erreur avec message, page HTML, erreur reseau', async () => {
  const ui = setup();
  const probe = () => ui.run(`probeApi({ label: 'Notes', path: '/v3/eleves/11/notes.awp?verbe=get', data: { anneeScolaire: '' } })`);
  const cases = [
    [p => p.json({ code: 200, message: '', data: { periodes: [], notes: [] } }), { level: 'ok', code: 200, text: 'notes, periodes' }],
    [p => p.json({ code: 210, message: 'Aucune donnée à afficher !', data: null }), { level: 'vide', code: 210, message: 'Aucune donnée à afficher !' }],
    [p => p.json({ code: 517, message: 'Version invalide' }), { level: 'ko', code: 517, message: 'Version invalide' }],
    [p => p.raw(503, '<html><body><h1>Maintenance</h1> en cours</body></html>'), { level: 'ko', code: null }],
    [p => p.fail('Failed to fetch'), { level: 'ko', code: null, message: 'Erreur réseau : Failed to fetch' }],
  ];
  for (const [answer, want] of cases) {
    const pr = probe();
    await ui.flush();
    const p = ui.pending.shift();
    answer(p);
    const r = await pr;
    assert.equal(r.level, want.level);
    assert.equal(r.code, want.code);
    if (want.message) assert.equal(r.message, want.message);
    if (want.text) assert.equal(r.shape.text, want.text);
  }
  const html = ui.calls[3];
  assert.equal(html.url, 'http://proxy/v3/eleves/11/notes.awp?verbe=get&v=9.9.9');
  assert.equal(html.opts.headers['X-ApisVer'], '9.9.9');
  assert.equal(html.opts.headers['X-Token'], 'jeton');
  assert.equal(decodeURIComponent(html.opts.body), 'data={"anneeScolaire":""}');
});

test("page HTML : le message dit « Réponse non JSON » avec un extrait sans balises", async () => {
  const ui = setup();
  const pr = ui.run(`probeApi({ label: 'x', path: '/v3/x.awp?verbe=get' })`);
  await ui.flush();
  ui.pending.shift().raw(503, '<html><body><h1>Maintenance</h1>\n en cours</body></html>');
  const r = await pr;
  assert.equal(r.message, 'Réponse non JSON (HTTP 503) : Maintenance en cours');
});

// Repond a chaque requete, une par une, avec answer(call) ; renvoie le nombre de requetes
async function runAll(ui, answer) {
  const done = ui.run('openApiDiagnostic()');
  let n = 0;
  for (;;) {
    await ui.flush(); await ui.flush();
    assert.ok(ui.pending.length <= 1, 'une seule requete a la fois');
    const p = ui.pending.shift();
    if (!p) break;
    n++;
    p.json(answer(p.call));
  }
  await done;
  return n;
}

test('test complet : une requete a la fois, resultat memorise, puis « changé » au test suivant', async () => {
  const store = {};
  const ui = setup({ store });
  const total = ui.run('apiDiagGroups().reduce((n, g) => n + g.probes.length, 0)');
  const n = await runAll(ui, () => ({ code: 200, data: { a: 1 } }));
  assert.equal(n, total);
  const saved = JSON.parse(store.ed_api_diag_700);
  assert.equal(saved.apiVersion, '9.9.9');
  assert.equal(saved.results['parent|Accueil'].code, 200);
  assert.equal(saved.results['enfant-11|Notes'].sig, 'a');
  const dialog = ui.body.children[0].children[0];
  assert.match(dialog.byId['#api-diag-summary'].textContent, new RegExp(`^${total} sur ${total} répondent normalement$`));

  // Second test : Notes de Gabriel renvoie 517, Accueil change de forme
  const ui2 = setup({ store });
  await runAll(ui2, call => call.url.includes('/eleves/11/notes.awp') ? { code: 517, message: 'Version invalide' }
    : call.url.includes('/1/700/timelineAccueil') ? { code: 200, data: { b: 1 } } : { code: 200, data: { a: 1 } });
  const dialog2 = ui2.body.children[0].children[0];
  const summary = dialog2.byId['#api-diag-summary'];
  assert.match(summary.textContent, /1 en erreur · 2 différent\(s\) du test précédent$/);
  assert.deepEqual(summary.classList.list, ['api-diag-alert']);
  const changedCells = Object.values(ui2.cells).filter(c => c.innerHTML.includes('api-diag-changed'));
  assert.equal(changedCells.length, 2);

  await dialog2.byId['#api-diag-copy'].onclick();
  assert.match(ui2.copied, /^Test de l'API EcoleDirecte — .* — version d'API 9\.9\.9 — Mon EcoleDirecte 2026\.12\.18\n/);
  assert.match(ui2.copied, /\[Vue enfant : Gabriel\]\n200  Emploi du temps \[a\]\n517  Notes — Version invalide {2}\(CHANGÉ — Avant : code 200 — a\)/);
  assert.match(ui2.copied, /200  Accueil \[b\] {2}\(CHANGÉ — Avant : code 200 — a\)/);
});

test('Devoirs : des cles en dates ne comptent pas comme un changement, une vraie cle de plus si', async () => {
  const ui = setup();
  const shape = ui.run(`apiDiagShape({ '2026-12-18': [], '2027-01-04': [] })`);
  assert.equal(shape.text, '2 dates');
  assert.equal(shape.sig, 'AAAA-MM-JJ');
  assert.equal(ui.run(`apiDiagShape({ '2027-01-04': [], parametrage: {} }).text`), 'parametrage, 1 date');

  // Resultat memorise avant la regle (liste de dates), puis d'autres dates le 23
  const store = { ed_api_diag_700: JSON.stringify({ date: 1, apiVersion: '9.9.9', results: {
    'enfant-11|Devoirs': { code: 200, sig: '2026-12-18,2027-01-04', text: '2026-12-18, 2027-01-04' },
    'enfant-12|Devoirs': { code: 200, sig: '2026-12-18,2027-01-04', text: '2026-12-18, 2027-01-04' },
  } }) };
  const ui2 = setup({ store });
  await runAll(ui2, call => !call.url.includes('cahierdetexte.awp') ? { code: 200, data: {} }
    : call.url.includes('/Eleves/11/') ? { code: 200, data: { '2026-12-23': [], '2027-01-05': [] } }
    : { code: 200, data: { '2026-12-23': [], nouveau: 1 } });
  const changed = Object.entries(ui2.cells).filter(([, c]) => c.innerHTML.includes('api-diag-changed')).map(([sel]) => sel);
  assert.equal(changed.length, 1, `une seule ligne « changé » : ${changed}`);
  assert.match(ui2.body.children[0].children[0].byId['#api-diag-summary'].textContent, /1 différent\(s\) du test précédent$/);
});

test('fermer la fenetre arrete le test et ne memorise rien', async () => {
  const store = {};
  const ui = setup({ store });
  const done = ui.run('openApiDiagnostic()');
  await ui.flush();
  ui.pending.shift().json({ code: 200, data: {} });
  await ui.flush(); await ui.flush();
  assert.equal(ui.calls.length, 2);
  ui.body.children[0].children[0].byId['#api-diag-close'].onclick();
  ui.pending.shift().json({ code: 200, data: {} });
  await ui.flush(); await ui.flush();
  assert.equal(ui.calls.length, 2, 'aucune requete apres la fermeture');
  // Sans arret, la boucle attendrait une reponse qui ne vient jamais : borne l'attente
  const fini = await Promise.race([done.then(() => true), new Promise(ok => setTimeout(() => ok(false), 500))]);
  assert.ok(fini, 'le test se termine apres la fermeture');
  assert.equal(store.ed_api_diag_700, undefined);
  assert.equal(ui.body.children[0].removed, true);
});

test('session absente ou expiree : rien ne part', async () => {
  const ui = setup();
  ui.run('token = ""');
  await ui.run('openApiDiagnostic()');
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.body.children.length, 0);
});
