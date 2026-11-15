// register-protocol.ps1 : inscription du protocole d'URL mon-ecoledirecte-start:// (bouton « Demarrer le
// serveur » de la page d'attente, sous Windows). Lancer : npm test
//
// Les tests lancent le VRAI script avec le vrai PowerShell, mais sur une CLE TEMPORAIRE
// (HKCU:\Software\Classes\mon-ecoledirecte-start-test-<pid>, option -Key), retiree a la fin : la vraie cle
// mon-ecoledirecte-start de l'utilisateur n'est jamais touchee.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const skip = process.platform === 'win32' && fs.existsSync(POWERSHELL) ? false : 'PowerShell de Windows introuvable';
const SCRIPT = path.join(ROOT, 'register-protocol.ps1');
const SOURCE = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');
// Sans les lignes de commentaire : un commentaire peut expliquer pourquoi on n'utilise pas une commande.
const code = SOURCE.replace(/^\s*#.*$/gm, '');

function ps(args) {
  return spawnSync(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 30000 });
}

function register(key, extra = []) {
  return ps(['-File', SCRIPT, '-Key', key, ...extra]);
}

// Valeurs lues dans le registre par une 2e commande PowerShell, en JSON.
function readKey(key) {
  const script = [
    `$k = '${key}'`,
    'if (-not (Test-Path -LiteralPath $k)) { "null"; exit 0 }',
    '$root = Get-Item -LiteralPath $k',
    '$cmd = Get-Item -LiteralPath "$k\\shell\\open\\command"',
    '@{ description = $root.GetValue(""); urlProtocol = $root.GetValue("URL Protocol"); urlProtocolKind = [string]$root.GetValueKind("URL Protocol"); command = $cmd.GetValue("") } | ConvertTo-Json -Compress',
  ].join('\n');
  const res = ps(['-Command', script]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout.trim());
}

function tempKey() {
  return `HKCU:\\Software\\Classes\\mon-ecoledirecte-start-test-${process.pid}-${Date.now()}`;
}

test('register-protocol.ps1 : le protocole inscrit lance run.ps1 -SansNavigateur de ce dossier, sans jamais utiliser %1', { skip }, (t) => {
  const key = tempKey();
  t.after(() => { register(key, ['-Remove']); });

  const res = register(key);
  assert.equal(res.status, 0, res.stdout + res.stderr);

  const value = readKey(key);
  assert.ok(value, 'la cle doit exister');
  // « URL Protocol » vide (type chaine) : c'est ce qui declare un protocole d'URL a Windows
  assert.equal(value.urlProtocol, '');
  assert.equal(value.urlProtocolKind, 'String');
  assert.match(value.description, /^URL:/);
  // Commande : PowerShell cache, run.ps1 de CE dossier, sans navigateur ni question
  assert.ok(value.command.toLowerCase().includes(POWERSHELL.toLowerCase()), value.command);
  assert.ok(value.command.includes(`-File "${path.join(ROOT, 'run.ps1')}"`), value.command);
  assert.match(value.command, /-WindowStyle Hidden/);
  assert.match(value.command, / -SansNavigateur$/);
  // L'adresse cliquee n'est jamais transmise : aucune page web ne peut rien injecter dans la commande
  assert.doesNotMatch(value.command, /%\d|%\*/);
  assert.doesNotMatch(code, /%1/);
});

test('register-protocol.ps1 : rejouable (met a jour sans erreur) et -Remove retire la cle', { skip }, (t) => {
  const key = tempKey();
  t.after(() => { register(key, ['-Remove']); });

  assert.equal(register(key).status, 0);
  assert.equal(register(key).status, 0, 'rejouer ne doit pas echouer');
  assert.ok(readKey(key));

  assert.equal(register(key, ['-Remove']).status, 0);
  assert.equal(readKey(key), null, 'la cle doit avoir disparu');
  // Deja absente : pas d'erreur non plus
  assert.equal(register(key, ['-Remove']).status, 0);
});

test('register-protocol.ps1 : refuse toute cle hors de HKCU:\\Software\\Classes\\ (rien n\'est ecrit ni supprime)', { skip }, () => {
  for (const key of ['HKCU:\\Software\\Microsoft\\mon-ecoledirecte-start-test', 'HKLM:\\Software\\Classes\\mon-ecoledirecte-start-test', 'HKCU:\\Environment']) {
    for (const extra of [[], ['-Remove']]) {
      const res = register(key, extra);
      assert.equal(res.status, 1, `${key} ${extra.join(' ')} doit etre refusee : ${res.stdout}`);
      assert.match(res.stdout, /Cle refusee/);
    }
  }
});

test('le protocole est le meme dans register-protocol.ps1, sw.js et install.ps1', () => {
  // Cle par defaut du script = protocole du bouton de sw.js (le nom du schema, sans « :// »)
  const keyMatch = SOURCE.match(/\[string\]\$Key = "HKCU:\\Software\\Classes\\([^"]+)"/);
  assert.ok(keyMatch, 'cle par defaut introuvable');
  const scheme = keyMatch[1];
  assert.equal(scheme, 'mon-ecoledirecte-start');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(sw.includes(`href="${scheme}://start"`), 'le bouton de sw.js doit ouvrir ' + scheme + '://start');
  // install.ps1 appelle le script et ne fait de l'enregistrement qu'un avertissement (facultatif)
  const install = fs.readFileSync(path.join(ROOT, 'install.ps1'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.match(install, /& "\$DIR\\register-protocol\.ps1"/);
  assert.match(install, /catch \{\s*Write-Warn "Bouton de demarrage non enregistre/);
});

test('register-protocol.ps1 est en ASCII pur (Windows PowerShell 5.1 lit un UTF-8 sans BOM comme de l\'ANSI)', () => {
  assert.doesNotMatch(SOURCE, /[^\x00-\x7F]/);
});
