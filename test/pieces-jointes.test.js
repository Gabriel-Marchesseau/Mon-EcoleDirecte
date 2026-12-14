// Messages : pieces jointes (televersement.awp, puis envoi ou brouillon) modification et suppression d'un brouillon.
//
// Le VRAI code de composition (app.js, de « Nouveau message » a « Restauration de session », et d'editDraft a deleteDraft) tourne
// dans un contexte `vm` avec un faux document minimal. Il parle au VRAI proxy.js, lance a part sur un
// port libre (jamais 3131), lui-meme devant un faux EcoleDirecte local : aucun appel a Internet.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const PRELOAD = `
const http = require('http'), https = require('https'), net = require('net');
https.request = (o, cb) => http.request({ host: '127.0.0.1', port: process.env.TEST_UPSTREAM, path: o.path, method: o.method, headers: o.headers }, cb);
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, cb) {
  return listen.call(this, 0, host, () => { process.send({ port: this.address().port }); cb(); });
};`;

let dir, upstream, proxy, base;
let calls = [];
let failUpload = null; // (numero du televersement) => reponse d'erreur, ou null
let storedDraft = null; // reponse a la lecture d'un brouillon
let messageReply = null; // reponse a l'envoi, l'archivage ou la suppression

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-pj-'));
  fs.writeFileSync(path.join(dir, 'preload.js'), PRELOAD);
  upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c)).on('end', () => {
      const call = { url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      calls.push(call);
      let reply = { code: 200, data: { id: 42 } };
      if (req.url.startsWith('/v3/televersement.awp')) {
        const n = uploads().length;
        reply = failUpload?.(n) || { code: 200, data: { unc: `\\\\tmp\\fichier${n}`, libelle: `serveur-${n}.bin` } };
      }
      if (req.url.includes('/messages/')) reply = storedDraft;
      if (req.url.includes('/messages.awp') && messageReply) reply = messageReply;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise(ok => upstream.listen(0, '127.0.0.1', ok));
  const env = { ...process.env, HTTP_MODE: '1', TEST_UPSTREAM: String(upstream.address().port) };
  delete env.DEBUG; delete env.MED_PID_FILE;
  proxy = spawn(process.execPath, ['-r', path.join(dir, 'preload.js'), path.join(ROOT, 'proxy.js')],
    { cwd: dir, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  const { port } = await new Promise((ok, ko) => { proxy.once('message', ok); proxy.once('exit', c => ko(new Error(`proxy arrete (${c})`))); });
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  const gone = new Promise(ok => proxy.once('exit', ok));
  proxy.kill();
  await gone;
  upstream.close();
  upstream.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

beforeEach(() => { calls = []; failUpload = null; storedDraft = null; messageReply = null; });

const uploads = () => calls.filter(c => c.url.startsWith('/v3/televersement.awp'));
const posts = () => calls.filter(c => c.url.includes('/messages.awp'));
const sent = () => JSON.parse(new URLSearchParams(posts()[0].body.toString()).get('data'));
const formOf = call => new Response(call.body, { headers: { 'Content-Type': call.headers['content-type'] } }).formData();

// Fenetre de composition ouverte, remplie, avec `files` deja ajoutes par la vraie fonction.
function compose({ typeCompte = 'E', files = [], recipients = [{ id: 7, nom: 'M. Jean DUPONT', type: 'teachers' }], set = '', twoFaToken = '' } = {}) {
  const el = () => ({ style: {}, textContent: '', innerHTML: '', value: '', inert: false });
  const [header, form, status] = [el(), el(), el()];
  const overlay = { isConnected: true, firstElementChild: { children: [header, form, status] }, remove() { this.isConnected = false; } };
  const elements = {
    'new-msg-status': status, 'new-msg-files-list': el(), 'msg-annee': el(),
    'new-msg-to-chips': el(), 'new-msg-to-hint': el(), 'new-msg-subject': { ...el(), value: 'Sujet é' }, 'new-msg-body': { ...el(), innerHTML: '<b>Corps é</b>' },
  };
  const ui = { form, status, overlay, elements, timers: [], reloaded: 0, deleted: [], alerts: [], opened: [], confirms: [] };
  const created = () => ({ ...el(), classList: { add() {} }, appendChild() {} });
  ui.context = vm.createContext({
    document: { createElement: created, body: { classList: { contains: () => false }, appendChild() {} }, querySelector: () => null, getElementById: id => id === 'new-msg-overlay' ? (overlay.isConnected ? overlay : null) : elements[id] || null },
    fetch, FormData, btoa, unescape, console,
    getProxy: () => base, API_VERSION: '9.9.9', token: 'jeton-test', twoFaToken,
    accountData: { accounts: [{ id: 123, typeCompte }] }, _childEleveView: null, getEleveId: () => 123,
    edCache: { delete: async key => { ui.deleted.push(key); } }, cachedMessages: {}, selectedMessageId: null, msgData: null,
    window: { confirm: m => { ui.confirms.push(m); return ui.accept; } }, alert: m => ui.alerts.push(m), openMessageDialog: id => ui.opened.push(id), b64d: s => Buffer.from(s, 'base64').toString(),
    getFileIcon: () => '', loadMessages: async () => { ui.reloaded++; ui.deletedBeforeReload = [...ui.deleted]; }, setTimeout: fn => ui.timers.push(fn), files, recipients,
  });
  const start = APP.indexOf('// ── Nouveau message ──'), end = APP.indexOf('// Restauration de session');
  assert.ok(start > 0 && end > start, 'reperes de app.js introuvables');
  const draftStart = APP.indexOf('async function editDraft('), draftEnd = APP.indexOf('function getFileIcon(');
  assert.ok(draftStart > 0 && draftEnd > draftStart, 'reperes du brouillon introuvables');
  vm.runInContext(APP.slice(start, end) + APP.slice(draftStart, draftEnd), ui.context);
  vm.runInContext(`newMsgRecipients = recipients; addMsgAttachments(files); ${set}`, ui.context);
  ui.run = code => vm.runInContext(code, ui.context);
  return ui;
}

test('proxy : un fichier binaire en multipart est transmis octet pour octet, avec son Content-Type', async () => {
  const body = Buffer.concat([Buffer.from([...Array(256).keys()]), crypto.randomBytes(300000), Buffer.from('\r\n--x--')]);
  const type = 'multipart/form-data; boundary=x';
  const r = await fetch(`${base}/v3/televersement.awp?verbe=post`, { method: 'POST', headers: { 'Content-Type': type, 'X-Token': 'jeton-test' }, body });
  assert.equal(r.status, 200);
  assert.equal(uploads()[0].headers['content-type'], type);
  assert.equal(uploads()[0].headers['content-length'], String(body.length));
  assert.ok(uploads()[0].body.equals(body), 'octets identiques');
});

test('proxy : les autres requetes partent toujours en formulaire', async () => {
  await fetch(`${base}/v3/x`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'data={"a":"é"}' });
  const call = calls.find(c => c.url === '/v3/x');
  assert.equal(call.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(call.body.toString(), 'data={"a":"é"}');
});

for (const [compte, typeCompte, dossier, role] of [['eleve', 'E', 'eleves', 'E'], ['parent', '1', 'familles', '1']]) {
  for (const [action, fn, brouillon] of [['envoi', 'sendNewMessage()', false], ['brouillon', 'saveMsgDraft()', true]]) {
    test(`compte ${compte}, ${action} : fichiers televerses puis references dans le message`, async () => {
      const bytes = [crypto.randomBytes(70000), crypto.randomBytes(10)];
      const ui = compose({ typeCompte, twoFaToken: '2fa-test', files: [new File([bytes[0]], 'photo été.jpg', { type: 'image/jpeg' }), new File([bytes[1]], 'b.pdf')] });
      await ui.run(fn);

      assert.equal(uploads().length, 2);
      for (const [i, name] of ['photo été.jpg', 'b.pdf'].entries()) {
        const { url, headers } = uploads()[i];
        assert.equal(url, '/v3/televersement.awp?verbe=post&v=9.9.9');
        assert.deepEqual([headers['x-token'], headers['2fa-token']], ['jeton-test', '2fa-test']);
        const file = (await formOf(uploads()[i])).get('file');
        assert.equal(file.name, name);
        assert.ok(Buffer.from(await file.arrayBuffer()).equals(bytes[i]), name);
      }
      assert.ok(calls.indexOf(posts()[0]) > calls.indexOf(uploads()[1]), 'le message part en dernier');
      assert.equal(posts().length, 1);
      assert.equal(posts()[0].url, `/v3/${dossier}/123/messages.awp?verbe=post&v=9.9.9`);
      const { message, anneeMessages } = sent();
      assert.equal(anneeMessages, '');
      assert.deepEqual(message.files, [1, 2].map(n => ({ id: '0', libelle: `serveur-${n}.bin`, displayText: `serveur-${n}.bin`, unc: `\\\\tmp\\fichier${n}` })));
      assert.deepEqual(message.transfertFiles, []);
      assert.equal(message.subject, 'Sujet é');
      assert.equal(Buffer.from(message.content, 'base64').toString(), '<b>Corps é</b>');
      assert.equal(message.brouillon, brouillon);
      assert.deepEqual(message.from, { role, id: 123, read: true });

      ui.timers.forEach(f => f());
      assert.equal(ui.overlay.isConnected, false);
      assert.equal(ui.reloaded, 1);
      assert.deepEqual(ui.deletedBeforeReload, ['messages:123:'], 'la liste ne doit pas etre relue dans le cache');
      for (const key of ['id', 'draftId', 'responseId']) assert.ok(!(key in message), key);
    });
  }
}

test('transfert : fichiers ajoutes ET fichiers du message d\'origine', async () => {
  const ui = compose({ files: [new File(['x'], 'neuf.txt')], set: '_newMsgMode = "forward"; _newMsgForwardId = 55; _newMsgForwardFiles = [{ id: 9, libelle: "origine.pdf", type: "PIECE_JOINTE" }];' });
  await ui.run('sendNewMessage()');
  const { message } = sent();
  assert.deepEqual(message.files.map(f => f.libelle), ['serveur-1.bin', 'origine.pdf']);
  assert.deepEqual(message.transfertFiles.map(f => f.id), [9]);
  assert.equal(message.forwardId, 55);
});

for (const fn of ['sendNewMessage()', 'saveMsgDraft()']) {
  test(`echec du 2e televersement (${fn}) : rien ne part, erreur affichee, saisie gardee, nouvel essai possible`, async () => {
    failUpload = n => n === 2 ? { code: 573, message: 'Espace plein' } : null;
    const ui = compose({ files: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt'), new File(['c'], 'c.txt')] });
    await ui.run(fn);
    assert.equal(uploads().length, 2, 'arret au premier echec');
    assert.equal(posts().length, 0);
    assert.match(ui.status.textContent, /b\.txt.*Espace plein/);
    assert.equal(ui.form.inert, false);
    assert.equal(ui.overlay.isConnected, true);
    assert.equal(ui.timers.length, 0);
    assert.equal(ui.elements['new-msg-subject'].value, 'Sujet é');
    assert.deepEqual([...ui.run('newMsgAttachments.map(f => f.name)')], ['a.txt', 'b.txt', 'c.txt']);

    failUpload = null;
    await ui.run(fn);
    assert.equal(sent().message.files.length, 3);
  });
}

test('reponse 200 sans `unc` : traitee comme un echec', async () => {
  failUpload = () => ({ code: 200, data: {} });
  const ui = compose({ files: [new File(['a'], 'a.txt')] });
  await ui.run('sendNewMessage()');
  assert.equal(posts().length, 0);
  assert.match(ui.status.textContent, /a\.txt/);
});

test('fenetre fermee pendant le televersement : le message ne part pas', async () => {
  const ui = compose({ files: [new File(['a'], 'a.txt')] });
  const pending = ui.run('sendNewMessage()');
  assert.equal(ui.form.inert, true, 'saisie figee');
  ui.overlay.remove();
  await pending;
  assert.equal(uploads().length, 1);
  assert.equal(posts().length, 0);
});

test('fichier de plus de 100 Mo : refuse avec un message, les autres sont gardes', () => {
  const ui = compose({ files: [{ name: 'film.mp4', size: 100 * 1024 * 1024 + 1 }, { name: 'ok.txt', size: 100 * 1024 * 1024 }] });
  assert.deepEqual([...ui.run('newMsgAttachments.map(f => f.name)')], ['ok.txt']);
  assert.match(ui.status.textContent, /100 Mo.*film\.mp4/);
});

test('destinataires : codes officiels, un groupe par type', async () => {
  const ui = compose({ typeCompte: '1', recipients: [
    { id: 1, nom: 'Mme Anne PROF', type: 'teachers' }, { id: 2, nom: 'M. Paul ADMIN', type: 'staff' },
    { id: 3, nom: 'M. Luc TUTEUR', type: 'tutors' }, { id: 4, nom: 'Membre', type: 'workspaces', _raw: { id: 4, type: 'E', nom: 'MEMBRE' } },
    { id: 5, nom: 'Expediteur', type: 'teachers', _raw: { id: 5, role: 'A', nom: 'EXP' } }, // reponse a un message recu
  ] });
  await ui.run('sendNewMessage()');
  const groupes = sent().message.groupesDestinataires.map(g => [g.selection.type, g.destinataires.map(d => `${d.type}:${d.id}`)]);
  assert.deepEqual(groupes, [['P', ['P:1']], ['A', ['A:2', 'A:5']], ['T', ['T:3']], ['W', ['E:4']]]);
});

test('destinataire sans type connu : rien ne part, meme pas les fichiers', async () => {
  const ui = compose({ files: [new File(['a'], 'a.txt')], recipients: [{ id: 5, nom: 'Inconnu', type: 'teachers', _raw: { id: 5 } }] });
  await ui.run('sendNewMessage()');
  assert.deepEqual([uploads().length, posts().length], [0, 0]);
  assert.match(ui.status.textContent, /Inconnu/);
  assert.equal(ui.form.inert, false);
});

// Brouillon 38 tel qu'EcoleDirecte le renvoie, ouvert par le bouton Modifier
const DRAFT = { id: 38, subject: 'Sortie é', content: Buffer.from('<i>Texte é</i>').toString('base64'), responseId: 12, forwardId: 0, brouillon: true,
  to: [{ id: 7, role: 'P', civilite: 'M.', prenom: 'Jean', nom: 'DUPONT', to_cc_cci: 'to' }, { id: 8, role: 'A', civilite: 'Mme', nom: 'DURAND', to_cc_cci: 'cci' }],
  files: [{ id: 91, libelle: 'photo.jpg', type: 'PIECE_JOINTE' }, { id: 92, libelle: 'doc.pdf', type: 'PIECE_JOINTE' }] };
async function openDraft({ typeCompte = '1', reply = { code: 200, data: DRAFT }, cached = {}, selected = 38 } = {}) {
  storedDraft = reply;
  const ui = compose({ typeCompte });
  Object.assign(ui.context, { selectedMessageId: selected, btn: {}, cachedMessages: { 38: cached } });
  await ui.run('editDraft(38, btn)');
  assert.equal(ui.run('btn.disabled'), false);
  return ui;
}

for (const [typeCompte, dossier] of [['1', 'familles'], ['E', 'eleves']]) {
  test(`brouillon rouvert (compte ${dossier}) : sujet, texte, destinataires et fichiers repris`, async () => {
    const ui = await openDraft({ typeCompte });
    assert.equal(calls[0].url, `/v3/${dossier}/123/messages/38.awp?verbe=get&mode=expediteur&v=9.9.9`);
    assert.equal(ui.elements['new-msg-subject'].value, 'Sortie é');
    assert.equal(ui.elements['new-msg-body'].innerHTML, '<i>Texte é</i>');
    assert.match(ui.elements['new-msg-to-chips'].innerHTML, /M\. Jean DUPONT[\s\S]*Mme DURAND \(Cci\)/);
    assert.match(ui.elements['new-msg-files-list'].innerHTML, /photo\.jpg[\s\S]*doc\.pdf/);
    assert.deepEqual(ui.alerts, []);
  });
}

for (const [fn, brouillon] of [['saveMsgDraft()', true], ['sendNewMessage()', false]]) {
  test(`brouillon modifie, ${fn} : le meme message est remplace, avec ses fichiers gardes et le nouveau`, async () => {
    const ui = await openDraft();
    ui.run('removeForwardFile(0)');
    assert.doesNotMatch(ui.elements['new-msg-files-list'].innerHTML, /photo/);
    ui.context.added = [new File(['x'], 'neuf.txt')];
    ui.run('addMsgAttachments(added)');
    await ui.run(fn);

    const { message } = sent();
    assert.deepEqual([message.id, message.draftId, message.responseId, message.brouillon], [38, 38, 12, brouillon]);
    assert.ok(!('forwardId' in message));
    assert.deepEqual(message.files.map(f => f.libelle), ['serveur-1.bin', 'doc.pdf']);
    assert.deepEqual(message.transfertFiles.map(f => f.id), [92]);
    assert.deepEqual(message.groupesDestinataires.map(g => [g.selection.type, g.destinataires.map(d => [d.id, d.type, d.to_cc_cci, d.alreadySave])]),
      [['P', [[7, 'P', 'to', true]]], ['A', [[8, 'A', 'cci', true]]]]);

    ui.context.msgData = { messages: { draft: brouillon ? [{ id: 38 }] : [] } };
    for (const f of ui.timers) await f();
    assert.deepEqual(ui.deletedBeforeReload, ['messages:123:', 'msg-content:123:38']);
    assert.deepEqual(ui.opened, brouillon ? [38] : [], 'detail recharge');
    assert.equal(ui.run('selectedMessageId'), brouillon ? 38 : null);
  });
}

test('brouillon illisible : rien ne s\'ouvre, erreur affichee', async () => {
  for (const [reply, error] of [[{ code: 500, message: 'Panne' }, /Panne/], [{ code: 200, data: {} }, /contenu absent/]]) {
    const ui = await openDraft({ reply });
    assert.equal(ui.alerts.length, 1);
    assert.match(ui.alerts[0], error);
    assert.equal(ui.run('_newMsgDraft'), null);
  }
});

test('brouillon : destinataires et fichiers absents de la reponse repris de la liste', async () => {
  const { to, files, ...rest } = DRAFT;
  const ui = await openDraft({ reply: { code: 200, data: rest }, cached: { to, files } });
  assert.equal(ui.run('newMsgRecipients.length + _newMsgForwardFiles.length'), 4);
});

test('autre message ouvert pendant le chargement du brouillon : la fenetre ne s\'ouvre pas', async () => {
  const ui = await openDraft({ selected: 99 });
  assert.equal(ui.run('_newMsgDraft'), null);
  assert.deepEqual(ui.alerts, []);
});

test('nouveau message apres un brouillon : rien n\'en reste', async () => {
  const ui = await openDraft();
  ui.run('openNewMessageDialog({ initialRecipient: { id: 7, nom: "M. Jean DUPONT", type: "teachers" } })');
  await ui.run('sendNewMessage()');
  const { message } = sent();
  assert.ok(!('id' in message));
  assert.deepEqual([message.files, message.transfertFiles], [[], []]);
});

async function removeDraft({ typeCompte = '1', accept = true } = {}) {
  const ui = compose({ typeCompte });
  ui.accept = accept;
  Object.assign(ui.context, { selectedMessageId: 38, btn: { disabled: false }, cachedMessages: { 38: { subject: 'Sortie é' } } });
  await ui.run('deleteDraft(38, btn)');
  return ui;
}

for (const [typeCompte, dossier] of [['1', 'familles'], ['E', 'eleves']]) {
  test(`brouillon supprime (compte ${dossier}) : apres confirmation, liste relue et detail ferme`, async () => {
    const ui = await removeDraft({ typeCompte });
    assert.match(ui.confirms[0], /Sortie é/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `/v3/${dossier}/123/messages.awp?verbe=delete&v=9.9.9`);
    assert.deepEqual(sent(), { action: 'supprimer', ids: [38], anneeMessages: '', idDossier: -5 });
    assert.deepEqual(ui.deletedBeforeReload, ['messages:123:']);
    assert.equal(ui.run('selectedMessageId'), null);
    assert.deepEqual(ui.alerts, []);
  });
}

test('suppression du brouillon refusee a la confirmation : rien ne part', async () => {
  const ui = await removeDraft({ accept: false });
  assert.equal(ui.confirms.length, 1);
  assert.equal(calls.length, 0);
  assert.equal(ui.run('selectedMessageId'), 38);
});

test('suppression en echec : erreur affichee, brouillon toujours ouvert', async () => {
  messageReply = { code: 500, message: 'Panne' };
  const ui = await removeDraft();
  assert.match(ui.alerts[0], /Panne/);
  assert.deepEqual([ui.run('selectedMessageId'), ui.run('btn.disabled'), ui.reloaded], [38, false, 0]);
});

test('archivage : requete inchangee', async () => {
  const ui = compose({ typeCompte: '1' });
  await ui.run('archiveMessage(5)');
  await ui.run('unarchiveMessage(6)');
  const archived = posts().map(c => [c.url, JSON.parse(new URLSearchParams(c.body.toString()).get('data'))]);
  const url = '/v3/familles/123/messages.awp?verbe=put&v=9.9.9';
  assert.deepEqual(archived, [[url, { action: 'archiver', ids: [5], anneeMessages: '' }], [url, { action: 'desarchiver', ids: [6], anneeMessages: '' }]]);
});
