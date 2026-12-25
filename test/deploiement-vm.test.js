// Fichiers d'installation sur la VM de la Freebox (deploiement/vm) : ce qu'ils attendent de
// proxy.js, et ce qui casserait l'installation sans se voir depuis Windows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'deploiement', 'vm');
const read = name => fs.readFileSync(path.join(DIR, name), 'utf8');
const proxy = fs.readFileSync(path.join(ROOT, 'proxy.js'), 'utf8');

test('le service ne definit que des variables que proxy.js lit', () => {
  const names = [...read('mon-ecoledirecte.service').matchAll(/^Environment=([A-Z_]+)=/gm)].map(m => m[1]);
  assert.deepEqual(names.sort(), ['MED_SHARED', 'MED_TLS_CERT', 'MED_TLS_KEY']);
  for (const name of names) assert.ok(proxy.includes(`process.env.${name}`), name);
});

test('le certificat pose par duckdns.sh est celui que le service lit', () => {
  for (const file of ['fullchain.pem', 'privkey.pem']) {
    assert.ok(read('mon-ecoledirecte.service').includes(`=/etc/mon-ecoledirecte/tls/${file}\n`), file);
    assert.ok(read('duckdns.sh').includes(`$RENEWED_LINEAGE/${file}`), file);
  }
});

test('port et empreinte sondes par les scripts : ceux de proxy.js', () => {
  const port = proxy.match(/^const PORT\s*= (\d+);/m)[1];
  for (const name of ['verifier.sh', 'activer-https.sh', 'deployer.ps1', 'installer.sh']) assert.ok(read(name).includes(port), name);
  const prefix = read('verifier.sh').match(/^EMPREINTE=([0-9a-f]+)/m)[1];
  assert.ok(crypto.createHash('md5').update('mon-ecoledirecte').digest('hex').startsWith(prefix));
});

test('fins de ligne LF imposees a tous les fichiers lus par Linux', () => {
  const files = fs.readdirSync(DIR).filter(f => !f.endsWith('.ps1')).map(f => `deploiement/vm/${f}`);
  const out = execFileSync('git', ['check-attr', 'eol', '--', ...files], { cwd: ROOT, encoding: 'utf8' });
  for (const line of out.trim().split('\n')) assert.match(line, /eol: lf\s*$/);
});

test('aucune cle ni jeton dans le dossier', () => {
  for (const f of fs.readdirSync(DIR)) {
    assert.doesNotMatch(read(f), /AAAA[A-Za-z0-9+/]{20}|PRIVATE KEY|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/, f);
  }
});

// git archive HEAD n'emporte que ce qui est committe : une modification oubliee donnerait un
// deploiement « reussi » sans elle. Vrai script, depot jetable, adresse injoignable.
test('deployer.ps1 refuse de partir avec des modifications non committees', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-deployer-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'ignore' });
    fs.mkdirSync(path.join(dir, 'deploiement', 'vm'), { recursive: true });
    fs.copyFileSync(path.join(DIR, 'deployer.ps1'), path.join(dir, 'deploiement', 'vm', 'deployer.ps1'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "version": "1" }');
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'x');
    fs.writeFileSync(path.join(dir, 'oublie.js'), '');
    const res = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(dir, 'deploiement', 'vm', 'deployer.ps1'), '-Adresse', '127.0.0.1'], { encoding: 'utf8' });
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /oublie\.js/);
    assert.match(res.stdout, /non committees, rien n'est envoye/);
    assert.doesNotMatch(res.stdout, /copie impossible/, 'arret avant tout envoi');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('la cle des identifiants est creee avant le demarrage, lisible par root seul, et transmise au service', () => {
  assert.match(read('mon-ecoledirecte.service'), /^LoadCredential=coffre:\/etc\/mon-ecoledirecte\/coffre\.key$/m);
  const installer = read('installer.sh');
  assert.match(installer, /\[ -s "\$CONF\/coffre\.key" \] \|\| \(umask 077; head -c 32 \/dev\/urandom > "\$CONF\/coffre\.key"\)/);
  assert.ok(installer.indexOf('coffre.key') < installer.indexOf('systemctl start mon-ecoledirecte'));
  assert.ok(proxy.includes("'coffre'") && proxy.includes('CREDENTIALS_DIRECTORY'));
});
