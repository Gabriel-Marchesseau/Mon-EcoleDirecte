// Messages : recherche (filtre local immediat + recherche d'EcoleDirecte par `query=`).
//
// Le VRAI code d'app.js (fetchMessagesFolder / msgFolderList, et de toggleMsgUnread a applyMessageSelection)
// tourne dans un contexte `vm` avec un faux document minimal et un faux `fetch` : aucun appel reseau.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function slice(from, to) {
  const start = APP.indexOf(from), end = APP.indexOf(to, start);
  assert.ok(start > 0 && end > start, `reperes de app.js introuvables : ${from}`);
  return APP.slice(start, end);
}
const CODE = slice('// Un dossier de messages (type', 'async function fetchMessagesData(')
  + slice('function toggleMsgUnread(', 'function applyMessageSelection(');

const msg = (id, subject, extra = {}) => ({ id, subject, date: `2026-12-${String(id % 28 + 1).padStart(2, '0')} 10:00:00`, read: true,
  from: { civilite: 'M.', prenom: 'Jean', nom: 'DUPONT', role: 'P' }, to: [], files: [], ...extra });

const RECEIVED = [
  msg(1, 'Sortie au musée'),
  msg(2, 'Réunion parents', { from: { civilite: 'Mme', prenom: 'Anne', nom: 'BÉRANGER', role: 'A' }, read: false }),
  msg(3, 'Cantine &amp; menus', { from: { civilite: 'M.', prenom: 'Paul', nom: 'MARTIN', role: 'A' } }),
];
const SENT = [
  msg(10, 'Absence de Gabriel', { to: [{ civilite: 'M.', nom: 'DURAND' }, { civilite: 'Mme', nom: 'LEROY' }] }),
];

function setup({ typeCompte = '1', expired = false, annee = '' } = {}) {
  const el = () => ({ innerHTML: '', value: '', style: {} });
  const elements = { 'messages-result': el(), 'msg-list': el(), 'msg-annee': { ...el(), value: annee }, 'msg-search': el() };
  const ui = { elements, calls: [], timers: [], pending: [] };
  // Chaque appel a fetch attend que le test le resolve : ui.pending[i].reply({...})
  const fakeFetch = (url, opts) => {
    const call = { url, opts };
    ui.calls.push(call);
    return new Promise(ok => ui.pending.push({ call, reply: data => ok({ json: async () => data }) }));
  };
  ui.context = vm.createContext({
    document: { getElementById: id => elements[id] || null },
    fetch: fakeFetch, console,
    setTimeout: fn => { ui.timers.push(fn); return ui.timers.length; }, clearTimeout: () => { ui.timers.length = 0; },
    getProxy: () => 'http://proxy', API_VERSION: '9.9.9', token: expired ? '' : 'jeton', sessionExpired: expired,
    accountData: { accounts: [{ id: 123, typeCompte }] }, _childEleveView: null, getEleveId: () => 123,
    cachedMessages: {}, msgUnreadOnly: false, msgActiveTab: 'received', selectedMessageId: null,
    msgData: { messages: { received: RECEIVED, sent: SENT, draft: [], archived: [] } },
    applyMessageSelection: () => {},
    decodeHtmlEntities: s => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'"),
  });
  vm.runInContext(CODE, ui.context);
  ui.run = code => vm.runInContext(code, ui.context);
  ui.html = () => elements['msg-list'].innerHTML;
  ui.ids = () => [...ui.html().matchAll(/data-message-id="(\d+)"/g)].map(m => Number(m[1]));
  ui.type = q => ui.run(`onMsgSearchInput(${JSON.stringify(q)})`);
  ui.fireTimer = () => { const t = ui.timers.splice(0); t.forEach(f => f()); };
  ui.flush = () => new Promise(ok => setImmediate(ok));
  return ui;
}

const reply = (tab, messages, code = 200, message = '') => ({ code, message, data: { messages: { received: [], sent: [], draft: [], archived: [], [tab]: messages } } });

test('fetchMessagesFolder : adresse inchangee sans recherche, `query` encode sinon', async () => {
  const ui = setup();
  ui.run('fetchMessagesFolder(123, "", "received")');
  ui.run('fetchMessagesFolder(123, "2025-2026", "draft", "sac & bio")');
  assert.equal(ui.calls[0].url, 'http://proxy/v3/familles/123/messages.awp?force=false&typeRecuperation=received&idClasseur=0&orderBy=date&order=desc&query=&onlyRead=&page=0&itemsPerPage=100&getAll=0&verbe=get&v=9.9.9');
  assert.match(ui.calls[1].url, /typeRecuperation=draft&.*&query=sac%20%26%20bio&onlyRead=/);
  assert.equal(decodeURIComponent(ui.calls[1].opts.body), 'data={"anneeMessages":"2025-2026"}');
  assert.equal(ui.calls[1].opts.headers['X-Token'], 'jeton');
});

test('msgFolderList : brouillons et archives repris sous `received` si besoin', () => {
  const ui = setup();
  ui.context.d = { data: { messages: { received: [{ id: 1 }] } } };
  assert.deepEqual([...ui.run('[msgFolderList(d, "received").length, msgFolderList(d, "sent").length, msgFolderList(d, "draft").length, msgFolderList(d, "archived").length]')], [1, 0, 1, 1]);
});

test('highlightSearch : sans accents ni casse, HTML echappe', () => {
  const ui = setup();
  assert.equal(ui.run('highlightSearch("Mme BÉRANGER <b>", normalizeSearchText("beran"))'), 'Mme <mark class="msg-search-hit">BÉRAN</mark>GER &lt;b&gt;');
  assert.equal(ui.run('highlightSearch("Élève élève", "eleve")'), '<mark class="msg-search-hit">Élève</mark> <mark class="msg-search-hit">élève</mark>');
  assert.equal(ui.run('highlightSearch("a<b", "")'), 'a&lt;b');
});

test('filtre local immediat : objet et nom, sans accents, avant toute requete', () => {
  const ui = setup();
  ui.type('beranger');
  assert.deepEqual(ui.ids(), [2]);
  assert.match(ui.html(), /<mark class="msg-search-hit">BÉRANGER<\/mark>/);
  ui.type('MUSEE');
  assert.deepEqual(ui.ids(), [1]);
  ui.type('cantine & m');
  assert.deepEqual(ui.ids(), [3], 'objet compare une fois les entites decodees');
  assert.equal(ui.calls.length, 0, 'aucune requete pendant la frappe');
});

test('recherche serveur : apres le delai, resultats ajoutes sans doublon, message hors liste ouvrable', async () => {
  const ui = setup();
  ui.type('sachet');
  assert.deepEqual(ui.ids(), []);
  ui.fireTimer();
  assert.equal(ui.calls.length, 1);
  assert.match(ui.calls[0].url, /\/v3\/familles\/123\/messages\.awp\?.*typeRecuperation=received&.*query=sachet&/);
  assert.match(ui.html(), /Recherche dans le contenu/);
  ui.pending[0].reply(reply('received', [msg(99, 'BANQUE ALIMENTAIRE'), msg(1, 'Sortie au musée')]));
  await ui.flush();
  assert.deepEqual(ui.ids(), [99, 1], 'du plus recent au plus ancien, sans doublon');
  assert.match(ui.html(), /2 messages trouvés/);
  assert.equal(ui.run('cachedMessages[99].subject'), 'BANQUE ALIMENTAIRE');
});

test('message deja charge et trouve par le serveur : l\'objet charge est garde (etat lu a jour)', async () => {
  const ui = setup();
  ui.context.cachedMessages[2] = RECEIVED[1];
  ui.type('ordre du jour');
  ui.fireTimer();
  ui.pending[0].reply(reply('received', [{ ...RECEIVED[1], read: true }]));
  await ui.flush();
  assert.deepEqual(ui.ids(), [2]);
  assert.match(ui.html(), /font-weight:700/, 'non lu comme dans la liste chargee');
});

test('reponse perimee ignoree : « sac » arrive apres « sachet »', async () => {
  const ui = setup();
  ui.type('sac'); ui.fireTimer();
  ui.type('sachet'); ui.fireTimer();
  assert.equal(ui.calls.length, 2);
  ui.pending[1].reply(reply('received', [msg(50, 'Pour sachet')]));
  await ui.flush();
  ui.pending[0].reply(reply('received', [msg(51, 'Pour sac')]));
  await ui.flush();
  assert.deepEqual(ui.ids(), [50]);
});

test('meme recherche relancee (liste rechargee) : une seule requete', async () => {
  const ui = setup();
  ui.type('sachet'); ui.fireTimer();
  ui.run('runMsgServerSearch()');
  assert.equal(ui.calls.length, 1);
});

test('changement de dossier : resultats d\'un autre dossier jamais affiches, recherche refaite', async () => {
  const ui = setup();
  ui.type('durand'); ui.fireTimer();
  ui.pending[0].reply(reply('received', [msg(60, 'Reçu de Durand')]));
  await ui.flush();
  ui.context.msgActiveTab = 'sent';
  ui.run('refreshMsgList()');
  assert.deepEqual(ui.ids(), [10], 'seul le filtre local du dossier Envoyes');
  ui.run('runMsgServerSearch()');
  assert.match(ui.calls[1].url, /typeRecuperation=sent&.*query=durand&/);
});

test('envoyes : le destinataire affiche est celui qui correspond', () => {
  const ui = setup();
  ui.context.msgActiveTab = 'sent';
  ui.type('leroy');
  assert.match(ui.html(), /À : Mme <mark class="msg-search-hit">LEROY<\/mark>/);
  ui.type('');
  assert.match(ui.html(), /À : M\. DURAND/);
});

test('hors ligne : pas de requete, filtre local seulement, mention affichee', async () => {
  const ui = setup({ expired: true });
  ui.type('martin'); ui.fireTimer();
  assert.equal(ui.calls.length, 0);
  assert.deepEqual(ui.ids(), [3]);
  assert.match(ui.html(), /Hors ligne/);
});

test('erreur d\'EcoleDirecte : message affiche, resultats locaux gardes', async () => {
  const ui = setup();
  ui.type('dupont'); ui.fireTimer();
  ui.pending[0].reply({ code: 525, message: 'Token <invalide>' });
  await ui.flush();
  assert.match(ui.html(), /impossible : Token &lt;invalide&gt; \(code 525\)/);
  assert.deepEqual(ui.ids().sort(), [1]);
});

test('aucun resultat : message clair, texte echappe', async () => {
  const ui = setup();
  ui.type('<zz>'); ui.fireTimer();
  ui.pending[0].reply(reply('received', []));
  await ui.flush();
  assert.match(ui.html(), /Aucun message ne contient « &lt;zz&gt; »/);
});

test('un seul caractere : filtre local, pas de requete', () => {
  const ui = setup();
  ui.type('é');
  assert.equal(ui.timers.length, 0);
  assert.ok(ui.ids().length > 0);
});

test('cumul avec « Non lus »', async () => {
  const ui = setup();
  ui.run('msgUnreadOnly = true');
  ui.type('r');
  assert.deepEqual(ui.ids(), [2]);
});

test('resetMsgSearch : champ et resultats vides', async () => {
  const ui = setup();
  ui.elements['msg-search'].value = 'sachet';
  ui.type('sachet'); ui.fireTimer();
  ui.run('resetMsgSearch()');
  ui.pending[0].reply(reply('received', [msg(99, 'X')]));
  await ui.flush();
  assert.equal(ui.elements['msg-search'].value, '');
  assert.deepEqual([...ui.run('[msgSearchQuery, _msgSearch.status]')], ['', '']);
});
