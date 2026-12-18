/**
 * Proxy local HTTPS — EcoleDirecte
 * Gère automatiquement session + double auth
 * Usage : node proxy.js
 */

const https  = require('https');
const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const DEBUG     = process.env.DEBUG === '1';
const HTTP_MODE = process.env.HTTP_MODE === '1';
const CYAN   = s => DEBUG ? `[36m${s}[0m` : s;
const GREEN  = s => DEBUG ? `[32m${s}[0m` : s;
const RED    = s => DEBUG ? `[31m${s}[0m` : s;
const YELLOW = s => DEBUG ? `[33m${s}[0m` : s;
const GRAY   = s => DEBUG ? `[90m${s}[0m` : s;
const BOLD   = s => DEBUG ? `[1m${s}[0m` : s;

function log(...args)      { if (DEBUG) console.log(...args); }
function logAlways(...args) { console.log(...args); }

const BUILD_VERSION = Date.now();

// Numéro de version de Mon EcoleDirecte (package.json, format date "AAAA.MM.JJ[.N]" —
// cf. CLAUDE.md section « Numéro de version ») — affiché dans l'UI (badge discret) pour
// savoir en un coup d'œil quelle version tourne sur quel appareil (PC, téléphones).
// SANS RAPPORT avec API_VERSION ci-dessous, qui est la version de l'API EcoleDirecte.
// Lu une fois au démarrage, en try/catch : un package.json absent ou illisible dégrade
// juste en badge de version absent, sans jamais empêcher le proxy de démarrer.
let PROJECT_VERSION = '';
try {
  PROJECT_VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '';
} catch (e) {
  log('package.json illisible — numéro de version indisponible côté UI.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const PORT        = 3131;
const API_HOST    = 'api.ecoledirecte.com';
const API_VERSION = '4.104.8';

let sslOptions;
if (!HTTP_MODE) {
  try {
    sslOptions = { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') };
  } catch {
    console.error('❌  Certificat introuvable. Lance : node generate-cert.js');
    process.exit(1);
  }
}

let session = { cookies: {}, gtk: '' };

function parseCookies(setCookieHeaders) {
  const jar = {};
  (setCookieHeaders || []).forEach(c => {
    const [pair] = c.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  });
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

function apiRequest(method, path, body, extraHeaders) {
  return new Promise((resolve, reject) => {
    const cookieStr = cookieHeader(session.cookies);
    const isPJ = path.includes('/pj/');
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent':   'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
      'Accept':       isPJ ? '*/*' : 'application/json, text/plain, */*',
      'Referer':      'https://www.ecoledirecte.com/',
      'Origin':       'https://www.ecoledirecte.com',
      'X-ApisVer':    API_VERSION,
      ...(session.gtk ? { 'X-Gtk': session.gtk } : {}),
      ...(cookieStr   ? { 'Cookie': cookieStr }  : {}),
      ...(extraHeaders || {}),
      ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
    };

    const req = https.request({ hostname: API_HOST, port: 443, path, method, headers }, res => {
      const newCookies = parseCookies(res.headers['set-cookie']);
      Object.assign(session.cookies, newCookies);
      if (newCookies['GTK']) session.gtk = newCookies['GTK'];

      const chunks = [];
      res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const contentType = res.headers['content-type'] || '';
        // Pour les pièces jointes ou réponses non-JSON, transmettre le buffer brut
        const isBinary = path.includes('/pj/') || path.includes('telechargement') || path.includes('/wopi/') || (!contentType.includes('json') && !contentType.includes('text'));
        resolve({ status: res.statusCode, headers: res.headers, body: isBinary ? buffer : buffer.toString('utf8'), isBinary });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function initSession() {
  log(CYAN('  → Init session (GET gtk)...'));
  session = { cookies: {}, gtk: '' };
  await apiRequest('GET', `/v3/login.awp?gtk=1&v=${API_VERSION}`, null);
  log(GREEN(`  → GTK: ${session.gtk ? session.gtk.substring(0, 20) + '...' : 'VIDE'}`));
  log(GRAY(`  → Cookies: ${Object.keys(session.cookies).join(', ')}`));
}

const server = HTTP_MODE
  ? http.createServer()
  : https.createServer(sslOptions);

server.on('request', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', '*');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const parsedUrl = new URL(req.url, 'https://localhost');
  const targetPath = parsedUrl.pathname + (parsedUrl.search || '');

  // Endpoint CAS redirect — suit la redirection authentifiée et renvoie l'URL finale
  if (parsedUrl.pathname === '/cas-redirect' && req.method === 'GET') {
    const casUrl = parsedUrl.searchParams.get('url');
    if (!casUrl) { res.writeHead(400); res.end(JSON.stringify({ error: 'missing url' })); return; }
    try {
      const parsed = new URL(casUrl);
      const extraHeaders = {};
      if (req.headers['x-token'])   extraHeaders['X-Token']   = req.headers['x-token'];
      if (req.headers['2fa-token']) extraHeaders['2fa-token'] = req.headers['2fa-token'];
      if (req.headers['x-gtk'])     extraHeaders['X-Gtk']     = req.headers['x-gtk'];
      const casResult = await new Promise((resolve, reject) => {
        const cookieStr = cookieHeader(session.cookies);
        const headers = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
          'Accept': 'text/html,*/*',
          'Referer': 'https://www.ecoledirecte.com/',
          'Origin':  'https://www.ecoledirecte.com',
          'X-ApisVer': API_VERSION,
          ...(session.gtk  ? { 'X-Gtk': session.gtk } : {}),
          ...(cookieStr    ? { 'Cookie': cookieStr }  : {}),
          ...extraHeaders,
        };
        // Ajouter le token comme paramètre URL (certains endpoints CAS ignorent le header)
        const tokenVal = extraHeaders['X-Token'] || '';
        const sep = parsed.search ? '&' : '?';
        const casPath = parsed.pathname + parsed.search + (tokenVal ? `${sep}token=${encodeURIComponent(tokenVal)}` : '');
        const casBody = 'data={}';
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        headers['Content-Length'] = Buffer.byteLength(casBody);
        logAlways(`[CAS] POST ${parsed.hostname}${casPath}`);
        logAlways(`[CAS] Headers envoyés: X-Token=${(extraHeaders['X-Token']||'').substring(0,20)}... X-Gtk=${(headers['X-Gtk']||'').substring(0,20)}... Cookie=${cookieStr.substring(0,60)}...`);
        const r = https.request({ hostname: parsed.hostname, port: parsed.port || 443, path: casPath, method: 'POST', headers }, res2 => {
          const newCookies = parseCookies(res2.headers['set-cookie']);
          Object.assign(session.cookies, newCookies);
          const location = res2.headers['location'] || '';
          const chunks = [];
          res2.on('data', c => chunks.push(c));
          res2.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            logAlways(`[CAS] Status: ${res2.statusCode} | Location: ${location || '(aucune)'}`);
            logAlways(`[CAS] Body: ${body.substring(0, 500)}`);
            // Page HTML de redirection → extraire l'URL cible
            let htmlRedirect = '';
            if (!location && body.includes('<html')) {
              // <meta http-equiv="refresh" content="0;url=...">
              const metaMatch = body.match(/meta[^>]+refresh[^>]+content=["'][^;]*;url=([^"']+)/i);
              if (metaMatch) { htmlRedirect = metaMatch[1]; logAlways(`[CAS] meta refresh → ${htmlRedirect}`); }
              // window.location = "..." ou window.location.href = "..."
              if (!htmlRedirect) {
                const jsMatch = body.match(/window\.location(?:\.href)?\s*=\s*["']([^"']+)/i);
                if (jsMatch) { htmlRedirect = jsMatch[1]; logAlways(`[CAS] window.location → ${htmlRedirect}`); }
              }
              // <a href="..."> (fallback)
              if (!htmlRedirect) {
                const aMatch = body.match(/<a[^>]+href=["']([^"']+)/i);
                if (aMatch) { htmlRedirect = aMatch[1]; logAlways(`[CAS] <a href> → ${htmlRedirect}`); }
              }
            }
            resolve({ status: res2.statusCode, location: location || htmlRedirect });
          });
        });
        r.on('error', reject);
        r.write(casBody);
        r.end();
      });
      // 302 → renvoyer l'URL de redirection (URL finale avec ticket CAS)
      const finalUrl = casResult.location || casUrl;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ url: finalUrl }));
    } catch(e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Endpoint discovery Collabora — récupère l'URL cool.html depuis libreoffice.ecoledirecte.com
  if (parsedUrl.pathname === '/collabora-url' && req.method === 'GET') {
    try {
      const xml = await new Promise((resolve, reject) => {
        const r = https.request({
          hostname: 'libreoffice.ecoledirecte.com', port: 443,
          path: '/hosting/discovery', method: 'GET',
          headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' }
        }, res2 => {
          const chunks = [];
          res2.on('data', c => chunks.push(c));
          res2.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        });
        r.on('error', reject);
        r.end();
      });
      const match = xml.match(/urlsrc="([^"]*cool\.html[^"]*)"/);
      const viewUrl = match ? match[1] : 'https://libreoffice.ecoledirecte.com/browser/cool.html?';
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ viewUrl }));
    } catch(e) {
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Endpoint MD5 local (pour construire les WOPI file IDs)
  if (parsedUrl.pathname === '/md5' && req.method === 'GET') {
    const s = parsedUrl.searchParams.get('s') || '';
    const hash = crypto.createHash('md5').update(s, 'utf8').digest('hex');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ hash }));
    return;
  }

  // Endpoint d'arrêt propre
  if (targetPath === '/shutdown' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true }));
    logAlways('\n  Arrêt demandé depuis le navigateur.');
    setTimeout(() => {
      // Mode normal : run.ps1 lance node.exe directement (pas de wrapper
      // cmd.exe), ce process EST le serveur -> process.exit() suffit.
      // Mode debug : node.exe est un enfant de nodemon (lui-même dans une
      // fenêtre cmd /k visible) -> on tue l'arbre nodemon via son PID pour
      // que la fenêtre debug se referme proprement avec le proxy.
      if (DEBUG) {
        const { execSync } = require('child_process');
        try {
          execSync(`taskkill /PID ${process.ppid} /F /T`, { stdio: 'ignore' });
        } catch(e) {}
      }
      process.exit(0);
    }, 200);
    return;
  }

  // Pour les fichiers statiques GET, pas besoin d'attendre le body
  const parsedPathOnly = new URL(req.url, 'https://localhost').pathname;
  const staticFiles2 = { '/': 'ecoledirecte.html', '/app.js': 'app.js', '/style.css': 'style.css', '/cache.js': 'cache.js', '/ecoledirecte.html': 'ecoledirecte.html', '/favicon.ico': 'favicon.ico', '/manifest.webmanifest': 'manifest.webmanifest', '/sw.js': 'sw.js', '/icon-192.png': 'icon-192.png', '/icon-512.png': 'icon-512.png', '/installation': 'installation.html' };
  // Routes SPA — toute URL non-API non-statique sert l'app HTML (routeur côté client)
  const SPA_ROUTES = ['/accueil', '/edt', '/notes', '/devoirs', '/seances', '/messages', '/vie-scolaire', '/perso', '/memos', '/documents-parent', '/finances-parent', '/vie-scolaire-parent'];
  const isSpaRoute = SPA_ROUTES.includes(parsedPathOnly);
  const fileKey = isSpaRoute ? '/' : parsedPathOnly;
  if ((staticFiles2[fileKey] || isSpaRoute) && req.method === 'GET') {
    const filePath = path.join(__dirname, staticFiles2[isSpaRoute ? '/' : fileKey] || 'ecoledirecte.html');
    try {
      let fileContent = fs.readFileSync(filePath);
      const ext = path.extname(filePath) || '.html';
      // Remplacer __VERSION__ (cache-busting) et __APP_VERSION__ (badge de version) dans HTML et JS
      if (ext === '.html' || ext === '.js') {
        fileContent = fileContent.toString()
          .replace(/__APP_VERSION__/g, PROJECT_VERSION)
          .replace(/__VERSION__/g, BUILD_VERSION);
      }
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      res.end(fileContent);
    } catch(e) {
      res.writeHead(404); res.end('Not found');
    }
    return;
  }

  // Page 404 pour les chemins inconnus (hors API /v3/)
  if (req.method === 'GET' && !parsedPathOnly.startsWith('/v3/') && !staticFiles2[parsedPathOnly] && !isSpaRoute) {
    const page404 = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page introuvable — Mon EcoleDirecte</title>
  <link rel="icon" href="/favicon.ico">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #f3f4f6;
      color: #111827;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      gap: 1.5rem;
      text-align: center;
      padding: 2rem;
    }
    .code { font-size: 6rem; font-weight: 800; color: #4f46e5; line-height: 1; }
    .title { font-size: 1.4rem; font-weight: 600; color: #374151; }
    .path { font-size: 0.9rem; color: #9ca3af; font-family: monospace; }
    a {
      margin-top: 0.5rem;
      display: inline-block;
      padding: 0.65rem 1.8rem;
      background: #4f46e5;
      color: #fff;
      border-radius: 10px;
      text-decoration: none;
      font-weight: 600;
      font-size: 0.95rem;
      transition: background 0.15s;
    }
    a:hover { background: #4338ca; }
    @media (prefers-color-scheme: dark) {
      body { background: #111827; color: #f9fafb; }
      .title { color: #e5e7eb; }
    }
  </style>
</head>
<body>
  <div class="code">404</div>
  <div class="title">Cette page n'existe pas</div>
  <div class="path">${parsedPathOnly}</div>
  <a href="/">Retour à l'accueil</a>
</body>
</html>`;
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(page404);
    return;
  }

  const bodyChunks = [];
  req.on('data', chunk => bodyChunks.push(chunk));
  req.on('end', async () => {
    // Pièce jointe (multipart) : octets transmis tels quels, une conversion en texte abîmerait le fichier
    const isUpload = /^multipart\/form-data/i.test(req.headers['content-type'] || '');
    const body = isUpload ? Buffer.concat(bodyChunks) : Buffer.concat(bodyChunks).toString('utf8');
    const t0 = Date.now();
    const method = req.method;
    if (DEBUG) {
      const methodColor = method === 'GET' ? CYAN(method) : method === 'POST' ? GREEN(method) : YELLOW(method);
      log(BOLD(`[${new Date().toLocaleTimeString()}]`) + ` ${methodColor} ${targetPath}`);
      if (isUpload) log(GRAY(`  → Body: [multipart, ${body.length} octets]`));
      else if (body) {
        try { log(GRAY('  → Body: ') + decodeURIComponent(body).substring(0, 200)); }
        catch(e) { log(GRAY('  → Body: ') + body.substring(0, 200)); }
      }
      if (targetPath.includes('login.awp') && method === 'POST') {
        log(YELLOW('  → GTK session: ') + (session.gtk ? session.gtk.substring(0,30)+'...' : RED('VIDE')));
        log(YELLOW('  → X-Gtk client: ') + (req.headers['x-gtk'] ? req.headers['x-gtk'].substring(0,30)+'...' : RED('ABSENT')));
      }
    }

    try {
      const extraHeaders = {};
      if (req.headers['x-token'])    extraHeaders['X-Token']    = req.headers['x-token'];
      if (req.headers['2fa-token'])  extraHeaders['2fa-token']  = req.headers['2fa-token'];
      if (req.headers['x-gtk'])      extraHeaders['X-Gtk']      = req.headers['x-gtk'];
      if (req.headers['x-apisver'])  extraHeaders['X-ApisVer']  = req.headers['x-apisver'];
      if (isUpload)                  extraHeaders['Content-Type'] = req.headers['content-type'];
      // Pour les PJ en GET, récupérer le token depuis le query string si absent du header
      if (targetPath.includes('/pj/')) {
        const qs = new URLSearchParams(parsedUrl.search || '');
        const qtok = qs.get('X-Token');
        if (qtok && !extraHeaders['X-Token']) extraHeaders['X-Token'] = qtok;
      }

      // Le GTK est initialisé au démarrage du proxy et renouvelé uniquement
      // quand le client fait lui-même un GET gtk=1 (ce que le HTML fait avant chaque login)
      if (targetPath.includes('login.awp') && targetPath.includes('gtk=1')) {
        await initSession();
      }

      const result = await apiRequest(req.method, targetPath, body || null, extraHeaders);

      if (DEBUG) {
        const duration = Date.now() - t0;
        let responseCode = '?';
        try { responseCode = (typeof result.body === 'string' ? JSON.parse(result.body) : {}).code ?? '—'; } catch(e) {}
        const codeColor = responseCode === 200 ? GREEN(responseCode) : RED(responseCode);
        log(GRAY(`  ← Code API: `) + codeColor + GRAY(` | ${duration}ms`));
        if (result.body && !result.isBinary) {
          const bodyStr = typeof result.body === 'string' ? result.body : '[binary]';
          if (bodyStr.length < 500) log(GRAY('  ← Body: ') + bodyStr.substring(0, 300));
          else log(GRAY(`  ← Body: [${bodyStr.length} chars]`));
        } else if (result.isBinary) {
          log(GRAY(`  ← Binary: [${result.body.length} bytes]`));
        }
      }

      // Pour les fichiers binaires, transmettre directement sans parser JSON
      if (result.isBinary) {
        const contentType = result.headers['content-type'] || 'application/octet-stream';
        const disposition = result.headers['content-disposition'] || '';

        res.writeHead(result.status, {
          'Content-Type': contentType,
          'Content-Disposition': disposition || `attachment; filename="${targetPath.split('/').pop().split('?')[0]}"`,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(result.body);
        return;
      }

      const resHeaders = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Gtk-Value, WOPI-Token',
      };
      // Renvoyer le GTK actuel au client après chaque initSession
      if (session.gtk) resHeaders['X-Gtk-Value'] = session.gtk;
      // Retransmettre le WOPI-Token si présent (utilisé par le viewer Collabora)
      if (result.headers['wopi-token']) resHeaders['WOPI-Token'] = result.headers['wopi-token'];

      let httpStatus = 200;
      if (typeof result.body === 'string') {
        try {
          const parsed = JSON.parse(result.body);
          if (parsed.code && parsed.code !== 200) {
            httpStatus = (parsed.code >= 100 && parsed.code <= 599) ? parsed.code : 500;
          }
        } catch(e) {}
      }
      res.writeHead(httpStatus, resHeaders);
      res.end(result.body);

    } catch (err) {
      logAlways(RED(`Erreur : ${err.message}`));
      res.writeHead(502);
      res.end(JSON.stringify({ error: err.message }));
    }
  });
});

// Fichier PID écrit par le proxy LUI-MÊME (variable MED_PID_FILE, définie par run.sh
// sous Termux), et non par run.sh avec le `$!` du process lancé : quand deux run.sh
// démarrent en même temps (~/.bashrc lu deux fois), le perdant échoue sur « port déjà
// utilisé » mais écrivait quand même son PID (mort) dans le fichier, rendant
// `bash run.sh stop` impuissant. Appelée dans le callback de listen() : seul le process
// qui a réellement obtenu le port peut écrire son PID. Écriture atomique (tmp + rename)
// pour qu'un lecteur ne voie jamais un fichier vide. Toute erreur est ignorée : sans
// fichier PID le proxy fonctionne normalement.
// Un minuteur (30 s, MED_PID_CHECK_MS pour les tests) recrée le fichier s'il disparaît :
// mesuré le 2026-10-31 sur le téléphone de Martial, `$TMPDIR` (où il vit) est vidé à la
// réouverture de la session Termux alors que le proxy tourne toujours. Voir ci-dessous.
function registerPidFile() {
  const pidFile = process.env.MED_PID_FILE;
  if (!pidFile) return;
  const tmp = `${pidFile}.${process.pid}.tmp`;
  // Écrit NOTRE PID de façon atomique (tmp + rename). Renvoie false en cas d'échec
  // (dossier absent, disque plein…), en nettoyant le fichier tmp orphelin éventuel.
  const writePid = () => {
    try {
      fs.writeFileSync(tmp, String(process.pid));
      fs.renameSync(tmp, pidFile);
      return true;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch {}
      return false;
    }
  };
  if (!writePid()) return;
  // Vérification périodique. On réécrit notre PID seulement si le fichier est absent,
  // vide/non numérique, ou contient le PID d'un process MORT (ESRCH). On n'y touche
  // JAMAIS s'il contient notre PID ou celui d'un autre process vivant (un autre proxy
  // légitime, ou un process dont on ne peut pas signaler l'existence : EPERM). Toute
  // erreur est ignorée. `unref()` : le minuteur ne retient jamais le process en vie.
  const rawMs = String(process.env.MED_PID_CHECK_MS || '').trim();
  const checkMs = /^\d+$/.test(rawMs) && Number(rawMs) > 0 && Number(rawMs) <= 2147483647
    ? Number(rawMs) : 30000;
  setInterval(() => {
    try {
      let content;
      try {
        content = fs.readFileSync(pidFile, 'utf8').trim();
      } catch (e) {
        if (e.code !== 'ENOENT') return; // illisible pour une autre raison : on n'insiste pas
        writePid(); // fichier absent
        return;
      }
      const pid = /^\d+$/.test(content) ? Number(content) : 0;
      if (pid === process.pid) return;
      if (pid > 0 && pid <= 2147483647) {
        try {
          process.kill(pid, 0);
          return; // process vivant (autre proxy) : on n'y touche pas
        } catch (e) {
          if (e.code !== 'ESRCH') return; // EPERM : existe mais pas à nous
        }
      }
      writePid(); // vide, non numérique, ou PID d'un process mort
    } catch {}
  }, checkMs).unref();
  // À la sortie, ne supprime le fichier que s'il contient encore NOTRE PID (un autre
  // proxy a pu le réécrire entre-temps).
  process.on('exit', () => {
    try {
      if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidFile);
    } catch {}
  });
  // `kill <pid>` (run.sh stop) : sans gestionnaire, SIGTERM tue le process sans
  // déclencher l'événement 'exit' ci-dessus. SIGHUP volontairement NON géré : nohup
  // l'ignore, et un gestionnaire annulerait cette protection.
  process.on('SIGTERM', () => process.exit(0));
}

server.listen(PORT, '127.0.0.1', async () => {
  registerPidFile();
  const localUrl = HTTP_MODE ? `http://localhost:${PORT}` : `https://monecoledirecte.local (port ${PORT})`;
  logAlways(`\n✅  Proxy Mon EcoleDirecte démarré sur ${localUrl}${DEBUG ? ' [MODE DEBUG]' : ''}\n`);
  if (DEBUG) {
    logAlways(CYAN('  Logs activés : URL, body, réponse, GTK, durée'));
    logAlways(GRAY('  GTK initial: ') + (session.gtk ? GREEN(session.gtk.substring(0,20)+'...') : RED('VIDE')));
    logAlways(GRAY('  ─────────────────────────────────────────────'));
  }
  try {
    await initSession();
  } catch (e) {
    log(`⚠️  Init session échouée au démarrage (${e.message}) — nouvelle tentative à la première connexion`);
  }
  logAlways(DEBUG ? GRAY('  Prêt — en attente de connexions.\n') : '  Prêt.\n');
});
