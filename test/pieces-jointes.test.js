// Pieces jointes des messages : televersement (televersement.awp), puis envoi ou brouillon.
//
// Le VRAI code de composition (app.js, de « Nouveau message » a « Restauration de session ») tourne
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

beforeEach(() => { calls = []; failUpload = null; });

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
    'new-msg-subject': { ...el(), value: 'Sujet é' }, 'new-msg-body': { ...el(), innerHTML: '<b>Corps é</b>' },
  };
  const ui = { form, status, overlay, elements, timers: [], reloaded: 0 };
  ui.context = vm.createContext({
    document: { getElementById: id => id === 'new-msg-overlay' ? (overlay.isConnected ? overlay : null) : elements[id] || null },
    fetch, FormData, btoa, unescape, console,
    getProxy: () => base, API_VERSION: '9.9.9', token: 'jeton-test', twoFaToken,
    accountData: { accounts: [{ id: 123, typeCompte }] }, _childEleveView: null, getEleveId: () => 123,
    getFileIcon: () => '', loadMessages: () => { ui.reloaded++; }, setTimeout: fn => ui.timers.push(fn), files, recipients,
  });
  const start = APP.indexOf('// ── Nouveau message ──'), end = APP.indexOf('// Restauration de session');
  assert.ok(start > 0 && end > start, 'reperes de app.js introuvables');
  vm.runInContext(APP.slice(start, end), ui.context);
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
