# CLAUDE.md — Mon EcoleDirecte

> Contexte projet pour Claude Code. À lire au démarrage de chaque session.

---

## Présentation

Client web **local** pour EcoleDirecte (plateforme scolaire française), initialement développé à titre personnel, devenu un projet open-source partagé sur GitHub — utilisable par tout élève ou parent ayant un compte EcoleDirecte. Tourne entièrement en local via un proxy HTTPS Node.js — aucune donnée ne transite par un tiers.

**Stack** : vanilla HTML/CSS/JS (zéro framework), Node.js proxy, IndexedDB cache.  
**Plateforme** : Windows uniquement (scripts `.bat` / `.ps1`).  
**Port** : `https://localhost:3131` ou `https://monecoledirecte.local:3131`

---

## Architecture fichiers

```
proxy.js                    # Proxy HTTPS Node.js — cœur du serveur
ecoledirecte.html           # HTML + cache IndexedDB inline (objet edCache) + dark mode init
app.js                      # Toute la logique UI (~3300 lignes) — fichier principal
style.css                   # Thème light/dark via CSS variables
generate-cert.js            # Génère CA locale (ca.pem/ca-key.pem) + cert serveur signé (cert.pem/key.pem)
package.json                # node-forge, nodemon + "version" (numéro de version affiché dans l'UI)
bump-version.sh             # Incrémente le numéro de version — à lancer une fois par push
.githooks/pre-push          # Bloque le push sur main si la version n'a pas été bumpée
.gitattributes              # *.sh et .githooks/* en LF (core.autocrlf=true côté Windows)
install.sh / run.sh         # Installeur et lanceur Android/Termux (cf. section « Démarrage automatique sous Termux »)
install.ps1                 # Script d'installation PowerShell (configure hosts + portproxy)
run.ps1                     # Script de lancement PowerShell (cf. section « run.ps1 — détecter le proxy… »)
register-protocol.ps1       # Inscrit (ou retire, -Remove) le protocole mon-ecoledirecte-start:// dans HKCU (bouton « Démarrer le serveur » de la page d'attente, Windows)
test/run-ps1.test.js        # Tests de run.ps1 — `npm test` (node --test)
test/register-protocol.test.js  # Vrai script sur une clé HKCU temporaire
test/pieces-jointes.test.js # Pièces jointes des messages : vrai code d'app.js (vm) → vrai proxy.js → faux EcoleDirecte local
test/recherche-messages.test.js # Recherche dans les messages : vrai code d'app.js (vm) + faux fetch
test/sw.test.js             # Page d'attente de sw.js (vm + faux document) selon le user-agent
test/proxy.test.js          # Vrai proxy.js face à un faux EcoleDirecte : proxy local et serveur commun
test/deploiement-vm.test.js # Cohérence des fichiers de deploiement/vm avec proxy.js
test/reconnexion.test.js    # Jeton invalide (520/525/401) : reconnexion silencieuse puis rejeu, vrai code d'app.js (vm) + faux fetch
test/creneaux.test.js       # Créneaux personnels : routes du serveur commun et grille
creneaux-serveur.js         # Créneaux personnels gardés par le serveur commun (cf. CLAUDE-api.md)
push-serveur.js             # Notifications du serveur commun : abonnements, rappels de créneaux, surveillance d'EcoleDirecte
coffre.js                   # Identifiants gardés chiffrés pour les notifications de messages
veilleur-ed.js              # Connexion et lectures (messages, notes, devoirs, cours changés) faites par le serveur
web-push.js                 # Chiffrement et envoi Web Push (node:crypto, sans dépendance)
notifications.js            # Bloc Notifications des Paramètres et abonnement de l'appareil
test/push.test.js           # Chiffrement (vecteur RFC 8291), routes et rappels
test/test-api.test.js       # Paramètres → « Tester l'API EcoleDirecte » : vrai code d'app.js (vm) + faux fetch
deploiement/vm/             # Serveur commun sur la VM de la Freebox (cf. section dédiée)
Installer_Mon_EcoleDirecte.bat
Lancer_Mon_EcoleDirecte.bat
CLAUDE.md                   # Ce fichier
CLAUDE-api.md               # API EcoleDirecte, proxy, cache IndexedDB, téléchargements
CLAUDE-ui.md                # Composants UI notables
```

---

## Fonctionnalités implémentées

| Onglet | État |
|--------|------|
| Accueil | Post-its de l'établissement (`timelineAccueilCommun.awp`), colorés par type (info/alerte/urgence), date et auteur |
| Emploi du temps | **Créneaux personnels** de l'élève (temps de travail), enregistrés sur la VM (cf. CLAUDE-ui.md) ; grille hebdomadaire, nav semaines, sélecteur de semaine via calendrier natif (`edtOpenCalendar`), jours fériés (algo Pâques), jours Congés grisés (body uniquement), dialog au clic, color-coded, cours simultanés affichés côte à côte (`_layoutEdtDay`) |
| Notes | Tableau trié par trimestre + graphique Chart.js (zones colorées, hachures, légende cliquable, courbe moyenne classe par note) |
| Devoirs | Liste groupée par date, toggle fait/non-fait (API PUT), badge PJ, détail + PJ téléchargeables, sélection visuelle persistante, filtre "Faits" + filtre "Interros", badge count dans l'onglet |
| Cours | Trois sous-onglets : **Contenus de séances** (plage de dates, J-14 → aujourd'hui, groupé par jour, filtre par matière) + **Espaces de travail** (liste + explorateur arborescence, lazy-load sous-dossiers, ouverture fichiers dans Collabora Online via WOPI) + **Manuels** (liste manuels numériques, ouverture CAS) |
| Messages | Reçus/envoyés/brouillons/archivés, PJ téléchargeables, marquage lu, décoding entités HTML natif, sélection persistante, filtre "Non lus", **recherche** (objet, contenu, expéditeur, destinataires : filtre local + recherche d'EcoleDirecte), bouton Archiver/Désarchiver dans le dialog (selon onglet actif) |
| Messages — Correspondances | Carnet de correspondance élève (lettres/docs reçus), badge PJ PDF, badge signature, `fetchCorrespondanceCount()` en arrière-plan dès le chargement Messages |
| Messages — Contacts | Liste contacts (Professeurs / Personnels / Autres), bouton "Écrire" → ouvre composition avec destinataire pré-rempli |
| Nouveau message | Dialog composition : éditeur enrichi (contenteditable), PJ drop zone, sélecteur destinataires (contact picker tabulé), modes Répondre / Transférer avec message cité |
| Vie scolaire | Six onglets : Absences (liste avec justificatifs, bouton Justifier + état "En attente" en vue enfant) + Sanctions/Encouragements + QCM + Sondages + **Porte-monnaie** (soldes et historique des écritures) + **Vie de classe** (`viedelaclasse.awp`, classeId via `getClasseIdForView()`) |
| Vie scolaire — Demandes absences | Sous-onglet visible uniquement en vue enfant (compte parent) : tableau des **autorisations de sortie** par jour/demi-journée (arrivée tardive, intercours, sortie anticipée) + liste des demandes passées + bouton "Nouvelle demande" (WIP, dialog formulaire) |
| Documents (parent) | Page autonome : liste par catégorie avec filtre, détail et téléchargement (`familledocuments.awp`) |
| Situation financière (parent) | Quatre sous-onglets : **Factures** (compte standard : solde, avenir, historique hors factures) + **Porte-monnaie** (comptes portemonnaie/pmactivite avec consommations en cours + sous-écritures) + **Mode de règlement** (mode, IBAN, titulaire) + **Paiements en ligne** (groupes de services/pm avec image, montant, détail base64) |
| Vie scolaire (parent) | Deux sous-onglets : **Dossier d'inscription** + **Sondages** |
| Paramètres → « Tester l'API EcoleDirecte » | Diagnostic : interroge en lecture chaque adresse des onglets avec la session ouverte, affiche code et message d'EcoleDirecte, compare au test précédent, rapport à copier (cf. CLAUDE-ui.md). L'ancien onglet ··· (appel API libre) n'existe plus |

Fonctionnalités transversales : dark mode, cache IndexedDB stale-while-revalidate (TTL 30 min), badges nouveautés, mode hors-ligne (session expirée → reconnexion silencieuse automatique ou cache conservé + bannière reconnexion), routeur SPA (URL par onglet), label fraîcheur, refresh forcé, arrêt proxy, double auth 2FA avec QCM et réponses automatiques configurables + sauvegarde auto des réponses manuelles, **paramètres page par défaut** (dialog engrenage, configurable par compte), **support compte parent** (5 onglets : Accueil, Messages, Documents, Situation financière, Vie scolaire), **sélecteur compte enfant** (vue élève depuis compte parent — EDT, notes, devoirs, absences/vie scolaire, messages pleinement fonctionnels ; vue persistée dans localStorage).

---

## Patterns JS critiques

```js
// ── Encoder des données dans un onclick inline ──────────────────────────
// TOUJOURS ajouter .replace(/'/g, '%27') — encodeURIComponent ne encode pas '
const encoded = encodeURIComponent(JSON.stringify({...})).replace(/'/g, '%27');
html += `<div onclick="maFonction('${encoded}')">`;
// Décodage côté récepteur
const data = JSON.parse(decodeURIComponent(encodedData));

// ── Décodage base64 UTF-8 (contenu EcoleDirecte) ───────────────────────
const texte = b64d(m.contenu);

// ── Décoder entités HTML (messages) ────────────────────────────────────
function decodeHtmlEntities(html) {
  const ta = document.createElement('textarea');
  ta.innerHTML = html; return ta.value;
}
// Toujours utiliser cette fonction — jamais de replace manuel
```

---

## CSS variables thème

```css
/* Light */  --bg --bg2 --bg3 --bg4 --text --text2 --text3 --text4 --border --border2 --input-bg
/* Dark */   body.dark { /* surcharge les mêmes variables */ }
```

- Toujours utiliser `var(--text2)` etc. — jamais de couleurs fixes pour les éléments adaptatifs
- Dark mode injecté dynamiquement via un `<style>` dans `app.js` (début du fichier)

---

## Bugs corrigés — à ne pas réintroduire

### Apostrophes dans les onclick inline
`encodeURIComponent` n'encode pas `'` → toujours `.replace(/'/g, '%27')` sur les données passées en attribut HTML.

### Type de fichier cahier de texte
`FICHIER_CDT` (pas `CLOUD_ELEVE`) pour les pièces jointes du cahier de texte.

### Contenus de séances — documents joints invisibles
`_renderSeancesFiltered()` n'affichait que `contenuDeSeance.contenu` : les documents de `contenuDeSeance.documents` (mêmes champs et même type `FICHIER_CDT` que ceux des devoirs) étaient ignorés, et une séance avec un document mais sans texte était entièrement masquée.
Fix : `renderCdtDocs(docs)`, fonction commune aux devoirs et aux séances (ne pas la dupliquer) ; une séance n'est masquée que si elle n'a ni texte ni document. Le nom du fichier passe par `encodeURIComponent` + `%27` : l'ancien `.replace(/'/g,"\'")` des devoirs était sans effet et cassait le clic sur un nom avec apostrophe.

### Marquage lu messages — compte parent
Pour un compte élève, le marquage lu utilise une requête séparée `verbe=put`. Pour un compte parent (`/v3/familles/`), cette requête n'a pas d'effet → `openMessageDialog()` n'envoie le `verbe=put` que si `_childEleveView || typeCompte === 'E'`.  
Le fetch du contenu utilise `verbe=get` pour **tous** les comptes (élève et parent). `_contentVerbe` est donc une constante `'get'` — pas de conditionnelle élève/parent.

### Clé cache EDT — inclut l'eleveId
La clé cache EDT est `edt:{eleveId}:{YYYY-MM-DD}` (pas `edt:{YYYY-MM-DD}` sans eleveId) — sinon, basculer entre différents enfants sur compte parent retourne les données du premier enfant en cache.

### Jours Congés dans l'EDT (typeCours === 'CONGE')
Les cours CONGE ont des horaires 00:00 → 23:59 → `top` très négatif → débordaient hors du body.  
Fix : `isCongeDay` map dans `renderEdtGrid()`, cours CONGE exclus de `byDay`, remplacés par une overlay grise sur le body uniquement.

### Cours simultanés superposés (EDT)
`.edt-event` est en `position:absolute;left:2px;right:2px` → deux cours au même créneau (ex. séance photo pendant le cours de Physique-Chimie) se recouvraient totalement, seul le dernier rendu était visible/cliquable.
Fix : `_layoutEdtDay()` répartit les cours chevauchants en colonnes (cf. CLAUDE-ui.md) et `renderEdtGrid()` pose `left`/`width` en % inline. Ne jamais revenir à un rendu pleine largeur systématique.

### Cours annulé chevauchant un cours remplaçant (EDT)
Quand un cours `isAnnule: true` se chevauche avec un cours non-annulé le même jour, le cours annulé est masqué de la grille (`byDay` filtré) et ses infos sont attachées au cours remplaçant via `_annulePar[]`. Le dialog du cours remplaçant affiche une section "Cours annulé" en rouge avec les détails du cours supprimé.

### Événements exceptionnels sans texte (typeCours === 'EVENEMENT')
Certains événements EcoleDirecte ont `text: " "` vide. Dans ce cas, `renderEdtGrid()` affiche `typeCours` comme libellé principal et la première ligne de `classe` comme sous-détail. Le dialog reçoit `classe` et l'affiche dans une ligne dédiée (🏫).

### Envoi de message — pièces jointes affichées mais jamais envoyées
`newMsgAttachments` était rempli et affiché, mais lu par aucun envoi : les fichiers ajoutés ne partaient jamais (envoi, brouillon, Répondre, Transférer), sans avertissement.  
Fix (2026-12-14) : `submitNewMessage()`, commune à l'envoi et au brouillon, téléverse chaque fichier (`uploadMsgAttachment()`, protocole dans CLAUDE-api.md), **puis** poste le message. Au premier échec rien n'est posté, l'erreur s'affiche et la saisie reste. Le formulaire est figé (`inert`) pendant l'envoi ; fermer la fenêtre pendant le téléversement annule l'envoi.  
Côté `proxy.js`, le corps d'une requête `multipart/form-data` reste un `Buffer` et garde son `Content-Type` : ne pas revenir à `body += chunk`, qui abîme tout fichier binaire.  
**Deux erreurs corrigées au passage**, d'après le code public de l'appli officielle : le compte élève envoyait `{subject, body, to, isDraft}`, un format inconnu de l'appli officielle (elle utilise `{message, anneeMessages}` pour tous les comptes) ; le compte parent envoyait `2` pour un enseignant, `3` pour un personnel et `1` en réponse, alors que **`1` et `2` désignent des parents d'élèves**. Codes corrects dans `MSG_RECIPIENT_TYPES` ; un destinataire sans type connu bloque l'envoi, jamais de valeur par défaut.  
Vérifié sur le vrai EcoleDirecte par Martial le 2026-12-14 (compte parent) : brouillon avec pièces jointes, retrouvé sur ecoledirecte.com. Envoi d'un brouillon essayé le même jour. Compte élève (Gabriel, par la VM, même jour) : brouillon avec pièce jointe vérifié. **Pas encore essayé** : envoi réel depuis un compte élève.

### Messages — brouillon invisible après enregistrement, et impossible à modifier
Après un envoi ou un enregistrement, `loadMessages()` relisait la liste dans le cache encore frais (30 min) : le message n'apparaissait qu'après un rechargement. Fix : `submitNewMessage()` supprime d'abord l'entrée `messages:…` (et `msg-content:…` du brouillon modifié).  
Un brouillon ne proposait que Répondre / Transférer ; il a maintenant un bouton « Modifier » (`editDraft()`, protocole dans CLAUDE-api.md). Si son contenu ne peut pas être lu, la fenêtre ne s'ouvre pas : l'enregistrer à moitié chargé écraserait l'original. Bouton « Supprimer » à côté (`deleteDraft()`). Modification, suppression et envoi d'un brouillon vérifiés par Martial sur le vrai EcoleDirecte le 2026-12-14 (compte parent) ; compte élève pas encore essayé.

### Envoi de message — code 550
`getMsgPayload()` ne doit pas inclure `idDossier`, `idClasseur`, `mtype` → EcoleDirecte retourne code 550.  
`transfertFiles: []` et `files: []` doivent toujours être présents dans le payload (même sans transfert).

### Envoi de message — désactivé en vue enfant
EcoleDirecte n'expose pas le bouton d'envoi quand un parent visualise un enfant. En vue enfant (`_childEleveView` actif) : bouton "Nouveau" masqué (`#msg-new-btn`), boutons Répondre/Transférer non rendus, `openNewMessageDialog()` retourne immédiatement.

### Proxy — HTTP 200 systématique ignorait les erreurs EcoleDirecte
Le proxy renvoyait toujours HTTP 200 pour les réponses JSON, même quand `data.code !== 200`. Fix : le proxy parse le body et utilise `data.code` comme HTTP status (si valeur dans [100-599]).

### Périodes notes — période annuelle (BILAN / A000)
EcoleDirecte renvoie parfois des périodes de synthèse (ex. `A000`, bilan annuel) dont le `codePeriode` n'apparaît dans aucune note individuelle.  
Fix : `isAnnee = !_notesCodes.has(periode.codePeriode)` — si la période n'est pas dans les notes réelles, on affiche toutes les notes sans filtre de période.  
`detectCurrentPeriod()` restreint aussi la sélection automatique aux seules périodes ayant des notes réelles (évite de pointer sur une période vide au chargement).  
`buildNotesPeriodButtons()` ne filtre plus `A000` — tous les boutons de période sont affichés.

### run.ps1 — détecter le proxy par une vraie connexion TCP (plus de `Get-NetTCPConnection`, même `-State Listen`)
**Historique.** `run.ps1` lisait d'abord `Get-NetTCPConnection -LocalPort 3131` sans filtre : après un arrêt, une connexion `TimeWait` résiduelle (`OwningProcess = 0`) passait pour un proxy actif, `run.ps1` sautait le démarrage et le navigateur s'ouvrait sur une page inaccessible. Le correctif d'alors ajoutait `-State Listen` (3 usages : détection, boucle d'attente, `-stop`).  
**Pourquoi ce n'était pas fiable.** Mesuré le 2026-11-01 sur ce PC (Windows 11, build 26300) : `Get-NetTCPConnection`, `netstat` et l'API .NET **oublient par moments un port en écoute** (17 fois sur 40 et 25 sur 40, port système 135 compris), alors que 40 connexions sur 40 réussissent et que le PID ne change pas ; `-State Listen` donne en plus des résultats différents entre Windows PowerShell 5.1 et PowerShell 7. Conséquences : `run.ps1` pouvait croire le proxy arrêté et en lancer un second, ne pas trouver le process à arrêter (`-stop`), ou conclure « met du temps à démarrer » alors qu'il tournait.  
**Ce que fait `run.ps1` depuis le 2026-11-05** (même principe que le Gestionnaire d'applications et Mon MELCloud) — plus aucune lecture de la liste des connexions (un commentaire du fichier explique pourquoi, `npm test` refuse son retour) :
- **Le proxy tourne-t-il ?** `Test-ServerUp` = vraie connexion `TcpClient.ConnectAsync("127.0.0.1", $PORT).Wait(1000)`. `127.0.0.1` parce que `proxy.js` fait `server.listen(PORT, '127.0.0.1', …)` (jamais sur toutes les interfaces ; `monecoledirecte.local` vient du fichier hosts, pas sondé). **TimeWait** : sans écouteur, le port refuse la connexion, donc le bug d'origine ne revient pas — prouvé par essai (`TimeWait` bien présent, arrêt brutal + relance immédiate ×3 sous PowerShell 7, `-stop` puis relance sous 5.1 et 7 : démarrage à chaque fois).
- **Est-ce bien notre proxy ?** `Test-OurServer` : `GET /md5?s=mon-ecoledirecte` doit rendre `{"hash":"1252ce60…"}` (md5 de la chaîne, calculé par `proxy.js`). Aucune route de `proxy.js` ne rend un identifiant ou une version (la version n'est que dans le HTML servi) ; `/md5` est la seule route déterministe sans session ni réseau, et elle existe depuis longtemps (`git log -S"'/md5'"` : commit `db8458f`), donc un proxy déjà lancé avec un code ancien répond aussi. **HTTPS à certificat auto-signé** : `Invoke-WebRequest` exige un certificat valide et son contournement diffère entre 5.1 (pas de `-SkipCertificateCheck`) et 7 ; `Invoke-ProxyRequest` ouvre donc une connexion TLS à la main (`SslStream`, rappel de validation qui accepte tout — la cible est toujours `127.0.0.1`, c'est la réponse de l'API qui reconnaît le proxy), même code sous les deux versions, timeouts de 3 s. Un autre programme sur le port (TCP muet, HTTP, HTTPS à autre réponse) : « port occupé par un autre programme », jamais arrêté, `-stop` ne le touche pas (muet : 3 s de plus pour conclure).
- **Quel process arrêter ?** `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` filtré sur le chemin COMPLET de `proxy.js` dans la ligne de commande (`$SERVER_SCRIPT`) : d'autres projets ont aussi un `node proxy.js`, jamais à arrêter. Le proxy est donc lancé avec ce chemin complet. **Un proxy lancé à la main** (`node proxy.js`, `npm start` : chemin relatif) n'est pas retrouvé ainsi : `Stop-Proxy` repasse alors, s'il répond bien comme le proxy EcoleDirecte, par son propre `POST /shutdown` (essayé pour `-stop` et `-debug`, sous 5.1 et 7). Rien d'autre n'est jamais arrêté.
- **Mode debug (nodemon)** : `nodemon.cmd` lançait `node proxy.js` en chemin relatif, que le filtre ne retrouve pas ; `run.ps1` donne maintenant à nodemon le chemin complet (`… --watch ecoledirecte.html "<dossier>\proxy.js"`). Mesuré : `cmd.exe /k` → `node …\nodemon.js` (ligne de commande avec le chemin complet) → `node.exe <chemin complet>` (nodemon retire les guillemets). `--watch` marche toujours (modifier `style.css` ou `app.js` relance l'enfant, nouveau PID). `-stop` arrête nodemon puis son enfant (le parent d'abord, pour qu'il ne relance pas l'enfant) ; `-debug` sur un debug déjà lancé, ou sur un proxy normal, l'arrête avant de relancer. Reste, comme avant : la fenêtre `cmd /k` reste ouverte à l'invite après l'arrêt, et les fenêtres s'empilent à chaque `-debug`. Tuer l'enfant seul laisse nodemon vivant et sans enfant (il ne relance pas après un arrêt forcé) : c'est ce que faisait l'ancien `-stop` (il ne tuait que le propriétaire du port).
- **Démarrage** : `Start-Process -PassThru`, `$null = $server.Handle` (sinon `ExitCode` reste vide sous Windows PowerShell), attente bornée par une **horloge** (8 s ; 10 s en debug) et non par un nombre de tours : sur un port fermé `Test-ServerUp` dure jusqu'à 1 s à lui seul (délai de connexion de Windows), ce qui doublait l'attente (22 s mesurés avec un proxy planté en debug, 13 s ensuite). Plantage au démarrage en mode normal : « Le proxy s'est arrêté au démarrage (code 1) », vérifié sous 5.1 et 7 avec un `cert.pem` illisible (le message du proxy n'est pas visible, d'où « Relancez avec `-debug` ») ; en debug, la fenêtre `cmd /k` garde le message et le script avertit. `Node.js introuvable` est maintenant détecté avant le lancement (essayé sous 5.1 et 7 avec `node.exe` absent du `PATH` ; `-stop` reste utilisable). `-stop` attend 2 s avant de fermer sa fenêtre (double-clic sur le `.bat` : le message restait invisible).
- **Vérifié le 2026-11-05** (copie du dossier hors dépôt, port 3171, ouverture du navigateur neutralisée ; Windows PowerShell 5.1.26100 **et** PowerShell 7.6.9) : démarrage, déjà lancé, `-stop`, `-stop` sans proxy, relance juste après un arrêt, `-debug` (depuis rien, depuis un proxy normal, depuis un debug ; `--watch` ; arrêt de nodemon et de son enfant), programmes étrangers sur le port (3 types × normal/`-debug`/`-stop`), plantage au démarrage (normal et debug), proxy lancé à la main, lancement détaché sans fenêtre (`.bat` via `cmd /c` caché, puis `pwsh` caché : proxy démarré, aucune fenêtre visible, `Stop_Mon_EcoleDirecte.bat` et `--stop` arrêtent bien). **Non fait** : lancement du `run.ps1` du dossier réel sur le port 3131 (il aurait ouvert le navigateur de Martial sur `https://monecoledirecte.local`) ; seuls `$PORT` et la ligne d'ouverture du navigateur diffèrent entre la copie et le fichier du dépôt. Piège de test : `Start-Process -Wait` attend aussi les descendants, donc le proxy (le test ne rend jamais la main) ; lancer sans `-Wait` et sonder le port.
- **Tests** : `npm test` (`node --test`, `test/run-ps1.test.js`) — tests **statiques** : pas de `Get-NetTCPConnection` / `-State Listen` / `netstat` hors commentaires, chemin complet de `proxy.js` pour node et nodemon, `$PORT` identique à celui de `proxy.js`, écoute sur `127.0.0.1`, route `/md5` et `/shutdown` présentes, `$PROBE_HASH` = md5 de `$PROBE_INPUT`, en-tête d'usage en `-debug` / `-stop`, code en ASCII pur (Windows PowerShell 5.1 lit un fichier UTF-8 sans BOM comme de l'ANSI). 8 mutations (retour de `-State Listen`, nodemon relatif, hash faux, port ou adresse d'écoute modifiés dans `proxy.js`, `--debug` dans l'en-tête, accent dans une chaîne, filtre sans chemin complet) toutes détectées. Le comportement réel, lui, ne se teste qu'à la main (cf. ci-dessus).

### run.ps1 — lancement à distance (`-SansNavigateur`) et mode HTTP (`-http`, `mode-http`)
> **Gestionnaire de mes applications retiré le 2026-12-22** (dépôt GitHub archivé, dossier local supprimé) : plus aucun téléphone ni PC de la famille n'a l'appli en local, tous passent par la VM de la Freebox, mise à jour par `deploiement/vm/deployer.ps1`. Les options ci-dessous restent dans le code et sous test.

Demandé le 2026-11-06 pour l'étape 3 du Gestionnaire d'applications (installer, mettre à jour et redémarrer le serveur sur un PC Windows par SSH, sans personne devant l'écran). Le Gestionnaire appelle ce `run.ps1` plutôt que de refaire la logique de lancement (une seule source de vérité : détection par vraie connexion, chemin complet de `proxy.js`, arrêt).
- **`-SansNavigateur`** : démarre le proxy (ou constate qu'il tourne déjà), **n'ouvre pas le navigateur et ne pose aucune question** (`Wait-ForKey` remplace les `Read-Host` : un `Read-Host` figerait une session SSH). Code de sortie **0** si le proxy répond, **1** sinon (port pris par un autre programme, proxy planté au démarrage, proxy en vie mais muet après l'attente, installation incomplète). Incompatible avec `-debug` (fenêtre de logs) : refus, code 1, rien n'est lancé. `-stop` ne change pas.
- **Mode HTTP** (`-http`, ou **implicite si un fichier `mode-http` est dans le dossier**) : le proxy est lancé avec `HTTP_MODE=1`, comme sur Android (`http://localhost:3131`). Il ne faut alors ni `cert.pem`, ni entrée `hosts`, ni autorité de certification, ni `portproxy` : **aucun réglage de la machine**, donc rien à défaire. Décision de Martial du 2026-11-06 pour les PC installés par le Gestionnaire (choix « (b) » du plan de l'étape 3) ; l'installation HTTPS d'`Install_Mon_EcoleDirecte.bat` reste le défaut quand on lance `run.ps1` à la main sans `mode-http`. Le fichier `mode-http` fait aussi marcher un double-clic sur `Start_Mon_EcoleDirecte.bat`. Sans mode HTTP, `HTTP_MODE` est **retiré** de l'environnement du script : un `HTTP_MODE` hérité ferait tourner le proxy en HTTP pendant que le script le sonde en HTTPS. La sonde (`Invoke-ProxyRequest`) parle HTTP (hôte `localhost:3131`) ou TLS selon le mode ; `Test-OurServer` reste `GET /md5` dans les deux.
- **Tests** (`npm test`, `test/run-ps1.test.js`, 14 tests) : en plus des tests statiques d'avant, de **vrais lancements** du vrai `run.ps1` sous le vrai PowerShell 5.1, sur une copie dans un dossier temporaire et un port libre (le vrai proxy n'est jamais lancé : un faux `proxy.js` répond à `/md5` et `/shutdown` comme lui, en HTTP si `HTTP_MODE=1`, sinon en HTTPS avec un certificat de test fait par `openssl` de Git ; l'ouverture du navigateur est remplacée par un fichier-témoin) : démarrage en HTTP sans certificat, second passage, `-stop`, fichier `mode-http`, mode HTTPS d'avant (avec `HTTP_MODE` hérité retiré), HTTPS sans certificat, proxy lancé à la main arrêté par son `POST /shutdown` en HTTP et en HTTPS, proxy planté au démarrage, proxy muet, autre programme sur le port (jamais arrêté), `-SansNavigateur -debug`. **15 mutations** de `run.ps1` (script jetable, sans agent : remplacement des `Read-Host`, retrait de `HTTP_MODE`, codes de sortie, sonde HTTP, garde du certificat…), 15 détectées. Même piège de test qu'au 2026-11-05 : `Start-Process -Wait` attend aussi les descendants (le proxy), donc on lance sans `-Wait` et on sonde le port.

### run.ps1 — lancement proxy caché via cmd.exe silencieusement en échec
Le mode normal lançait `cmd.exe /c cd /d ... && node proxy.js` avec `-WindowStyle Hidden`. Ce wrapper échoue silencieusement (le port ne s'ouvre jamais, aucune erreur) dès que `run.ps1` lui-même est lancé de façon détachée/sans fenêtre (cas réel d'un double-clic sur `Start_Mon_EcoleDirecte.bat`).  
Fix : lancement direct de `node.exe` (`Start-Process -FilePath "node.exe" -ArgumentList "`"$SERVER_SCRIPT`"" -WorkingDirectory $DIR -WindowStyle Hidden -PassThru`, `$SERVER_SCRIPT` = chemin complet de `proxy.js`), sans wrapper `cmd.exe`. Impact côté `proxy.js` : `/shutdown` ne fait `taskkill` sur le process parent qu'en mode `DEBUG` (nodemon) — en mode normal le process node **est** le serveur, `process.exit(0)` suffit (tuer un ancien PID parent recyclé aurait été dangereux). Revérifié le 2026-11-05 avec la nouvelle version : `.bat` lancé sans fenêtre, proxy démarré, aucune fenêtre visible.

### Vie scolaire — code 210 affiché comme une erreur alors que le module est juste vide
L'onglet Absences affichait `Erreur : Code 210` en rouge. Ni l'endpoint ni la version d'API n'étaient en cause : `POST /v3/eleves/{eleveId}/viescolaire.awp?verbe=get` avec `data={}` reste correct. **Le code 210 (`message: "Aucune donnée à afficher !"`) signifie simplement qu'il n'y a aucune donnée** — cas normal en début d'année scolaire, ou pour un élève sans absence ni sanction. `loadAbsences()` le traitait comme un échec via son `if (d.code !== 200) throw`.  
Fix : `loadAbsences()` intercepte `d.code === 210` et retourne `{ absencesRetards: [], sanctionsEncouragements: [] }` — `renderAbsences()` / `renderSanctions()` gèrent déjà le vide ("Aucune absence enregistrée."). `d.data` null retombe aussi sur cet objet vide.  
**Leçon de diagnostic** : toujours afficher `d.message` avec le code avant de conclure. Un code ≠ 200 n'est pas forcément une erreur chez EcoleDirecte. Les messages d'erreur incluent désormais `d.message`.  
À noter : `API_VERSION` a été alignée sur l'appli officielle (`4.98.0` → `4.101.3`) au passage, mais ce **n'était pas** la cause du 210.

### Sélecteur d'année des messages — codé en dur, cassait à chaque rentrée
Le `<select id="msg-annee">` listait des années scolaires codées en dur (`2025-2026`, `2024-2025`, `2023-2024`). Une fois l'établissement basculé sur `2026-2027`, cette année n'apparaissait dans aucune option → messages de l'année en cours inaccessibles.  
Fix : l'option par défaut envoie désormais `anneeMessages: ""` (chaîne vide) au lieu d'une année codée en dur — comme le fait déjà `anneeScolaire: ""` pour les notes, le serveur résout lui-même l'année active. Libellé affiché : **"Année en cours"** (comme l'appli officielle), généré par `populateMsgAnneeSelect()` (appelée dans `onLoggedIn()`), qui ajoute aussi les 3 années précédentes calculées dynamiquement depuis la date du jour (bascule estimée début juillet) — plus jamais codées en dur, donc plus de régression à chaque rentrée.

### Jeton invalide (HTTP 520/525/401) — "Token invalide !" affiché dans les onglets
Le jeton EcoleDirecte peut être invalidé à tout moment ; la vérification de démarrage (1,5 s, sautée si le cache a < 30 min) ne suffisait pas et ne relançait rien après la reconnexion.  
Fix : un wrapper de `window.fetch` (`app.js`, près de `silentReauth`) intercepte les statuts 520/525/401 des requêtes `/v3/` authentifiées (hors `login`/`connexion`), appelle `refreshSession()` (reconnexion silencieuse, **promesse partagée** → une seule reconnexion pour N requêtes concurrentes) puis rejoue la requête avec le nouveau `X-Token`. Nécessite `u`/`p` dans `ed_session` (sinon `enterExpiredMode()`). Ne pas contourner en gérant 520 onglet par onglet.  
401 ajouté le 2026-12-25 par précaution : l'appli officielle traite ces trois codes de la même façon, mais un 401 d'EcoleDirecte sur `/v3/` n'a jamais été constaté ici. Tests : `test/reconnexion.test.js`.

### Badges d'onglets visibles seulement après la visite de l'onglet
Le badge (nombre de nouveaux messages, nouvelles notes…) n'était calculé que par le chargeur de l'onglet, donc à sa visite. Fix : `checkTabUpdates()` vérifie en arrière-plan, dès l'ouverture ou le rechargement, les onglets non affichés ; badges mémorisés dans `localStorage` jusqu'à la visite ; badge Messages = reçus non lus. Le badge Devoirs était en plus effacé par `updateDevoirsTabCount()` (réécriture du `innerHTML`). Détails : CLAUDE-ui.md, « Badges d'onglets ». **Non vérifié dans un vrai navigateur** au moment du correctif (2026-12-06).

### Cache — ne jamais vider le magasin IndexedDB en entier
`clear()` garde les clés `creneaux:*` (créneaux personnels hors serveur commun), qui n'existent que dans le navigateur. L'onglet Mémos, retiré le 2026-12-25, avait perdu ses données ainsi à la déconnexion.

### Messages — texte noir en mode sombre
Certains messages portent `color:#000 !important` inline, que la feuille de style ne peut pas surcharger. `renderMessageContent()` retire `color`/`background` des styles inline après `innerHTML` ; la règle CSS de `#msg-dialog-content` vise `*` (pas seulement div/p/span).

### PWA — page d'attente du service worker : bouton Termux affiché sous Windows
Quand le proxy ne répond pas, `sw.js` sert une page d'attente (`WAITING_PAGE`) dont l'aide, au bout de 6 s, proposait toujours « Démarrer le serveur (ouvre Termux) », PWA du PC comprise. Fix : la page choisit son aide d'après `/Android/i.test(navigator.userAgent)` — Android : bouton Termux inchangé ; sinon : consigne de lancer `Start_Mon_EcoleDirecte.bat` (une page web ne peut pas lancer le `.bat`). Une PWA déjà installée ne reçoit le nouveau `sw.js` qu'une fois le proxy relancé (le `__VERSION__` substitué dans `sw.js` change à chaque démarrage).  
**Bouton « Démarrer le serveur » sous Windows** (2026-11-15, même dispositif que Mon MELCloud, commit `b93571a` de ce dépôt-là) : sous `/Windows/i` seulement, l'aide affiche un bouton qui ouvre `mon-ecoledirecte-start://start` (une page web ne peut lancer aucun programme autrement). `register-protocol.ps1`, appelé par `install.ps1` (étape 7, un échec n'est qu'un avertissement), inscrit `HKCU:\Software\Classes\mon-ecoledirecte-start` avec la commande `powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<dossier>\run.ps1" -SansNavigateur` — **jamais `%1`** (l'adresse cliquée n'est transmise à rien ; au pire une page demande le démarrage, idempotent). Chrome demande confirmation au premier clic. **À rejouer si le dossier est déplacé** ; `-Remove` retire le protocole ; `-Key` (tests) est limité à `HKCU:\Software\Classes\`. `install.ps1` tournant en administrateur, HKCU est celui du compte qui l'a lancé : c'est le bon tant que l'utilisateur élève son propre compte (pas un autre compte administrateur). Mode HTTP (`mode-http`) : `run.ps1 -SansNavigateur` le respecte, mais les PC installés par le Gestionnaire n'exécutent pas `install.ps1`, donc pas de protocole inscrit. Tests : `test/sw.test.js` (vrai `sw.js` dans `vm`, faux document minimal — pas de jsdom ici ; user-agents Windows, macOS, Linux, Android) et `test/register-protocol.test.js` (vrai script, vrai PowerShell 5.1, clé temporaire retirée à la fin ; ASCII pur). Mutations « bouton pour tous » et « `%1` ajouté » détectées. **Non testé** : le clic réel dans Chrome.

---

## Démarrage automatique sous Termux (`install.sh`, `run.sh`, `proxy.js`)

But : sur Android (Termux, HTTP sur `localhost:3131` via `HTTP_MODE=1`), le proxy démarre tout seul à l'ouverture de Termux. Pièges communs à tous les projets Termux de Martial : `~/.claude/termux-android.md` (même famille de défauts que sur **Mon MELCloud**, corrigés en parallèle).

- **Chaîne de démarrage** : `install.sh` écrit `~/.termux/mon-ecoledirecte-boot.sh` (`termux-wake-lock`, puis `bash run.sh --no-open`) et un bloc balisé `# >>> mon-ecoledirecte >>>` … `# <<< mon-ecoledirecte <<<` dans `~/.bashrc`, supprimé puis réécrit à chaque installation (idempotent). Le bloc lance le script de démarrage en arrière-plan.
- **`bash install.sh --sans-chrome`** : n'ouvre pas Chrome à la fin et détache le serveur de la session (`setsid`, car Android tue les process d'une session SSH qui se ferme). C'est l'appel du bouton « Installer » du Gestionnaire d'applications (`D:\Documents\Apps\Gestionnaire-de-mes-applications`), par SSH. Le code de sortie est 1 s'il y a eu une erreur (`ERRORS`), 0 sinon. Sans l'option, comportement inchangé.
- **Bloc idempotent par shell** (`MED_BOOT_DONE`) : `$PREFIX/etc/profile` de Termux source déjà `~/.bashrc` pour un shell de connexion ; un `~/.bash_profile` qui le source aussi (créé par l'installeur de Mon MELCloud, présent sur le téléphone de Martial) le fait donc lire **deux fois par connexion**. Mesuré avec un `HOME` temporaire : 2 exécutions avec `.bash_profile`, 1 sans. L'ancien bloc lançait ainsi le script de démarrage deux fois en même temps, à chaque ouverture de Termux. Le bloc teste désormais une variable exportée (`if [ -z "${MED_BOOT_DONE:-}" ]; then export MED_BOOT_DONE=1; …`) et n'agit que dans un shell interactif (`case $- in *i*)`, comme celui de Mon MELCloud : un `source ~/.bashrc` depuis un script ou une commande SSH ne lance rien. Une 2ᵉ session Termux indépendante relance bien le script (sans effet si le proxy tourne). `install.sh` ne crée pas `~/.bash_profile`.
- **`run.sh --no-open`** (même nom que dans Mon MELCloud) : ne copie pas l'URL dans le presse-papier. Utilisée par le script de démarrage. Sans elle, chaque ouverture de Termux écrasait le presse-papier de l'utilisateur et `termux-clipboard-set` restait **bloqué** quand l'appli Termux:API ne répondait pas (constaté : deux processus `termux-api Clipboard` bloqués 40 et 48 min, chacun retenant un `run.sh` et son script de démarrage). Le lancement manuel garde la copie, mais sous `timeout 3` ; l'avertissement « Copie dans le presse-papier impossible » remplace alors « URL copiée ».
- **Démarrage sans course** : deux `run.sh` simultanés passaient tous deux le test « déjà lancé » ; le perdant échouait sur « port déjà utilisé » mais avait fait `rm -f` du fichier PID et du journal puis écrit son propre `$!` (process mort) → `bash run.sh stop` impuissant, journal du proxy vivant perdu. Désormais `run.sh` prend un **verrou `mkdir`** (`${TMPDIR:-/tmp}/med-proxy.pid.lock`, `flock` n'existe pas sous Termux), attend ~10 s au plus, ignore un verrou **périmé** (propriétaire mort, ou plus de 30 s) et le libère par `trap` (y compris sur SIGTERM) ; il re-vérifie « déjà lancé » **sous** le verrou, et ne remet le journal à zéro que sous verrou (le proxy y écrit en ajout `>>`). Si le verrou n'est pas obtenu en ~10 s, il continue sans lui : un double démarrage est alors sans gravité (cf. point suivant).
- **Fichier PID écrit par le proxy** : `run.sh` lance `node proxy.js` avec `MED_PID_FILE=$PID_FILE` ; `proxy.js` (`registerPidFile()`, appelée dans le callback de `listen`) y écrit `process.pid` (écriture atomique tmp + rename) **seulement une fois le port obtenu** : un perdant ne l'écrit jamais. À la sortie, il ne supprime le fichier que s'il contient encore son PID (gestionnaire `SIGTERM` → `process.exit(0)` pour que `kill` déclenche ce nettoyage ; `SIGHUP` volontairement non géré, `nohup` l'ignore). `run.sh` ne touche plus au fichier PID au démarrage et considère le proxy démarré quand le fichier contient le PID lancé (ou que `démarré` apparaît dans le journal). Sans `MED_PID_FILE` (Windows, `run.ps1`), le proxy n'écrit rien et ne démarre aucun minuteur.
- **Le proxy recrée son fichier PID s'il disparaît** (`registerPidFile()`, même fonction) : **constat mesuré le 2026-10-31 sur le téléphone de Martial** — après fermeture puis réouverture de la session Termux, `$TMPDIR` (où vit `med-proxy.pid`) a été vidé alors que le proxy tournait toujours : fichier absent, proxy vivant, donc plus d'arrêt par PID. Après sa 1ʳᵉ écriture réussie, le proxy démarre un `setInterval` de **30 s** (surchargeable par `MED_PID_CHECK_MS`, entier > 0 et ≤ 2 147 483 647 ; absente ou invalide → 30000 ; sert aux tests), en **`.unref()`** (il ne retient jamais le process en vie). À chaque tick il lit le fichier et **réécrit son PID** (même technique atomique tmp + rename, via un `writePid()` partagé avec la 1ʳᵉ écriture) seulement si le fichier est **absent** (`ENOENT`), **vide/non numérique/0**, ou contient le PID d'un process **mort** (`process.kill(pid, 0)` lève `ESRCH`). Il n'y touche **jamais** s'il contient son propre PID ou celui d'un **autre process vivant** (un autre proxy légitime ; `EPERM` compte comme vivant). Toute erreur (dossier absent, lecture ou écriture impossible) est ignorée silencieusement, le fichier tmp orphelin d'une écriture ratée est supprimé. Gestionnaire `SIGTERM` et suppression à la sortie (seulement si le fichier contient encore son PID) inchangés ; le perdant d'un « port déjà utilisé » n'appelle jamais `registerPidFile()`, donc ne touche jamais au fichier. **`run.sh stop` garde son repli `POST /shutdown`** : il reste nécessaire pour un proxy d'une version antérieure (sans minuteur) et pendant les 30 s au plus qui suivent la disparition du fichier.
- **PID absent ou périmé** : `run.sh` ne démarre pas un 2ᵉ proxy si quelque chose répond déjà sur le port (message « PID inconnu »), et `bash run.sh stop` demande alors l'arrêt via `POST /shutdown` (présent dans toutes les versions) — cas du téléphone de Martial avant correctif, où le fichier PID pointait vers un process mort alors que le proxy tournait sous un autre PID. `stop` attend aussi la fin réelle du process (3 s max, puis `kill -9`) pour qu'un redémarrage immédiat (`install.sh`) ne trouve pas le port encore pris.
- **`installation.html`** : `.ok` devient `.step .ok` — `.step p` (couleur `--text2`) battait `.ok` par spécificité, donc le « ✓ Application déjà installée » n'était pas vert (vérifié dans le navigateur : gris avant, `#16a34a` après).
- **Vérifié (2026-10-31, sur Windows + WSL Ubuntu, pas sur Termux)** : bloc `~/.bashrc` extrait d'`install.sh` (1 exécution contre 2 avec l'ancien bloc, 0 en non interactif) ; `run.sh` contre un faux « node » (python, mêmes contrats : port, `MED_PID_FILE`, `/shutdown`) en 5 manches de 2 puis de 3 lancements simultanés (proxy unique, fichier PID = PID vivant, `stop` l'arrête, 10/10) alors que l'ancien `run.sh` laissait 2 proxys vivants et un `stop` impuissant dans 1 manche sur 5 ; verrou périmé, PID absent/périmé, presse-papier bloqué ; `proxy.js` réel (copie sur le port 3150) : 2 proxys → le fichier garde le PID du gagnant, 2 mutations détectées. **Minuteur de recréation du fichier PID (2026-10-31, Windows, `proxy.js` copié sur le port 3150, `MED_PID_CHECK_MS=100`)** : fichier supprimé → de retour en 99 à 117 ms (5/5), y compris après suppression du dossier entier puis recréation ; PID d'un autre process vivant jamais écrasé (~15 ticks) ; PID mort, texte, vide, `0`, `-7`, PID géant → réécrits en 89 à 113 ms (7/7) ; `POST /shutdown` → sortie code 0 en 214 ms, fichier supprimé puis jamais recréé, fichier tenu par un autre process conservé ; perdant du port : code 1 (`EADDRINUSE`), fichier jamais modifié ; période par défaut mesurée à 30 040 ms ; `unref` prouvé (la fonction seule se termine en ~37 ms, bloquée sans `.unref()`) ; 7 mutations (retrait de la recréation, de la garde « process vivant », de la réécriture finale, du test `ESRCH`, du traitement du vide/non numérique, de `unref`, de la lecture de `MED_PID_CHECK_MS`) toutes détectées. **Pas encore confirmé sur le téléphone** : `SIGTERM` sous Linux (pas de `node` dans le WSL du PC), vidage réel de `$TMPDIR` par Termux avec le minuteur en place, `run.sh` avec le vrai `node`, comportement réel de `termux-clipboard-set`. Simulations manuelles, non committées (le fichier PID n'est pas couvert par `test/proxy.test.js`).

---

## Serveur commun sur la VM de la Freebox (`deploiement/vm/`)

But : un seul serveur pour la famille, dans la VM déjà créée pour **Mon MELCloud** (son `CLAUDE.md`, « Essai sur une VM de la Freebox Ultra »), en plus des installations existantes. Développé sur la branche `essai-vm-freebox`, **fusionnée dans `main` le 2026-12-20** (essai jugé concluant, bilan dans le `CLAUDE.md` de Mon MELCloud) ; la famille utilise la VM depuis le 2026-12-16. Marche à suivre et retour en arrière : `deploiement/vm/README.md`. **Installé sur la VM le 2026-12-14** (192.168.1.38, version 2026.12.14).

- **`MED_SHARED=1` active tout** ; absente (PC, téléphones), le proxy garde son fonctionnement local : `127.0.0.1`, une seule session, CORS `*`, arrêt depuis l'interface. Seuls changements communs : appel abandonné après 30 s sans donnée (`UPSTREAM_TIMEOUT_MS`, 502), adresse illisible (`//`) refusée en 400 au lieu d'arrêter le proxy, plus de jeton ni de ticket CAS dans le journal.
- **HTTPS obligatoire** (`MED_TLS_CERT`, `MED_TLS_KEY`) : identifiants et mots de passe traversent le proxy. Refus de démarrer avec `HTTP_MODE=1`. Côté serveur, seuls les **créneaux personnels** de l'emploi du temps et les **abonnements aux notifications** sont enregistrés (`/var/lib/mon-ecoledirecte`, cf. CLAUDE-api.md), ainsi que les **identifiants chiffrés** des seules personnes qui activent les notifications de messages : la session de l'interface reste dans le navigateur.
- **Une session EcoleDirecte par navigateur** (`sessionFor()`, cookies + GTK) : elle était globale, une connexion aurait remplacé les cookies et le GTK des autres. Cookie `__Host-med_sid` posé avec la page HTML (ses premières requêtes simultanées partagent ainsi la même session), jamais transmis à EcoleDirecte. En mémoire : 12 h d'inactivité, 200 au plus ; après un redémarrage, `ensureSession()` refait le GTK au premier appel.
- **`POST /shutdown`** : seulement depuis la machine elle-même (`isLocalRequest()`, adresse de la connexion, jamais un en-tête). **Pas de proxy inverse sur la même machine sans revoir ce point.**
- **Pièces jointes envoyées** (corrections de `main` reprises le 2026-12-14) : le fichier entier passe en mémoire. Mesuré sur la VM avec un faux EcoleDirecte : pic de 228 Mo pour un fichier de 100 Mo, 436 Mo pour deux en même temps, d'où `MemoryMax=500M` (au-delà, le service est relancé et l'envoi échoue). Délai sans réponse porté à 5 min pour ces envois (`UPLOAD_TIMEOUT_MS`), 30 s pour le reste.
- **`/cas-redirect`** : en serveur commun, n'envoie le jeton qu'à `https://*.ecoledirecte.com`. Domaine refusé : noté dans le journal (`[CAS] Refusé`), l'interface ouvre alors l'adresse telle quelle. Vérifié avec un vrai manuel (histoire-géographie de Gabriel, 2026-12-14) : le lien passe par `api.ecoledirecte.com/v3/cas/goToService.awp`, donc autorisé ; les autres manuels n'ont pas été essayés.
- **Interface** : le proxy remplace `__SHARED__` par `1` ou rien (`<body data-shared>` de `ecoledirecte.html` et `installation.html`, `sw.js`). Classe `.shutdown-btn` masquée ; page d'attente « Wi-Fi ou VPN » au bout de 10 s si le serveur ne répond pas du tout ; manifest à l'adresse utilisée (`sharedManifest()`).
- **Port 3131 dans l'adresse** (`https://ecole.<nom>.duckdns.org:3131`) : le 443 est pris par Mon MELCloud, le partager demanderait un aiguillage, donc de modifier MELCloud pendant son essai. Le préfixe `ecole.` suffit à séparer les deux PWA.
- **Dépend de Mon MELCloud sur la VM** : `/opt/node`, `/etc/mon-melcloud/duckdns.env`, et son `nftables.conf`, qui remplace tout le pare-feu et doit donc contenir 3131.
- **Vérifié le 2026-12-14** : tests, 12 mutations de `proxy.js` toutes détectées, GTK et `/collabora-url` obtenus du vrai EcoleDirecte en mode local (sans identifiants) ; scripts simulés sous WSL avec de fausses commandes système (première installation, mise à jour, EcoleDirecte en panne, retour à l'ancienne version, certificat). **Sur la VM, le même jour** : installation par `deployer.ps1` sans redémarrage de MELCloud, certificat obtenu (expire le 2027-03-14) et renouvellement réussi à blanc (`certbot renew --dry-run`), 28 Mo de mémoire, arrêt à distance et domaine CAS étranger refusés (403) depuis le PC, rien en `http://`. **Confirmé par Martial** : PWA installée sur son téléphone, connexion à son compte, session gardée après le redémarrage du serveur (page rafraîchie sans se reconnecter), téléchargement d'une pièce jointe de message et d'une pièce jointe de devoir (vue de Gabriel), hors du Wi-Fi : page d'attente sans le VPN, puis appli chargée une fois le VPN activé. Deux vrais comptes en même temps (le sien sur le téléphone, celui de Gabriel sur le PC de dev, où la PWA de la VM remplace la PWA locale), manuel ouvert dans Chrome au nom de Gabriel. **Essais prévus tous réussis.** **Redémarrage de la VM essayé le même soir** (`systemctl reboot`) : les deux applis répondent de nouveau 25 s après la commande, sans intervention, pare-feu compris.

---

## Notifications (serveur commun, depuis le 2026-12-25)

Périmètre choisi par Martial : rappels de créneaux, nouveaux messages, notes et devoirs, cours modifiés ou annulés, réglables par utilisateur, sur téléphones, tablettes et PC, **appli fermée** (il accepte pour cela que la VM garde un jour les identifiants EcoleDirecte et la réponse 2FA, chiffrés).

- **Lot 1 (fait)** : rappels de créneaux, compte élève, **aucun identifiant**. Web Push : la VM appelle le service du navigateur, rien à ouvrir depuis Internet ; les notifications arrivent hors de la maison, mais ouvrir l'appli demande toujours le Wi-Fi ou le VPN.
- **Essai des sessions** (`node outils/essai-sessions.js`, lancé par Martial le 2026-12-25, compte parent) : une seconde connexion **n'invalide pas** le jeton de la première ; la réponse 2FA (cn/cv) permet de se reconnecter **sans question** (essayé aussitôt après, pas des jours plus tard). Durée d'un jeton : suivi lancé le même jour, résultat dans `%TEMP%\essai-sessions-ed.txt` ; sans importance pour la conception, la VM pouvant se reconnecter. Piège : demander le GTK avec les cookies d'une connexion précédente fait répondre 505 à la suivante (les effacer d'abord, comme `initSession()`).
- **Lot 2 (fait le 2026-12-25, pas encore déployé)** : nouveaux messages du compte connecté (élève ou parent). La VM relève la liste toutes les 15 min de 7 h à 21 h (heure de Paris), sans ouvrir aucun message. Identifiants et réponse 2FA chiffrés (`coffre.js`), clé `/etc/mon-ecoledirecte/coffre.key` (root seul, créée par `installer.sh`, transmise par `LoadCredential=`), effacés dès qu'aucun appareil du compte ne veut les messages. **Mot de passe refusé ou question de sécurité redemandée : une seule tentative**, puis identifiants effacés et appareils prévenus (autres codes : 3 essais ; réseau coupé : sans limite). Sans « expéditeur et objet », la notification ne dit que « Nouveau message ». Changement par rapport au plan : l'alerte va à la personne concernée, pas à Martial, et la plage 7 h – 21 h tient lieu d'heures calmes (les rappels de créneaux, eux, partent à toute heure).
- **Lot 3 (fait le 2026-12-25, pas encore déployé)** : notes (toutes les 30 min), devoirs (30 min), cours annulés ou modifiés des 7 prochains jours (15 min). L'élève coche pour lui-même, le parent **enfant par enfant** ; choix propre à l'appareil. Première relève d'une case muette ; une case que plus aucun appareil ne suit est oubliée. Sans « détails » : « Gabriel : nouvelle note » ; avec : la matière (jour et heure d'un cours, jour d'un devoir). **La valeur d'une note n'est même pas lue.** Un cours est reconnu à son horaire et sa matière, pas à son identifiant : **stabilité non vérifiée sur de vrais cours** (rien à relever pendant les vacances). Une seule connexion tentée par passage, quel que soit le nombre de cases.
- La clé de chiffrement est sur la même VM que les identifiants : le disque de la VM doit rester hors de portée des partages. Décision de Martial du 2026-12-25 : le lot 2 commence, le disque de la VM ira dans un dossier protégé du SSD quand il sera installé (supprimer alors l'ancien fichier).
- **Notification d'essai reçue sur un téléphone** (Martial, 2026-12-25). **Rappel réel d'un créneau reçu** sur le téléphone de Gabriel le même jour (essai de Martial ; appli fermée et écran éteint non précisés).

---

## Numéro de version (`package.json`, hook `pre-push`)

But : savoir en un coup d'œil quelle version tourne sur quel appareil (PC de dev, téléphones), l'appli étant installée en plusieurs exemplaires. Même dispositif que dans **Mon MELCloud**.

- **Format** : date du jour (`AAAA.MM.JJ`, ex. `2026.09.16`), suffixe `.2`/`.3`… si plusieurs push le même jour (`bump-version.sh`, logique `case` par **préfixe** — pas égalité stricte, qui casserait la transition `.2 → .3` en retombant sur la date nue). Une date dit immédiatement l'ancienneté d'une install, sans croiser avec l'historique git.
- **`PROJECT_VERSION`** (`proxy.js`) : lu une fois au démarrage depuis `package.json`, en try/catch — un `package.json` illisible dégrade en badge absent, jamais en proxy qui refuse de démarrer. Nom délibérément distinct d'`API_VERSION` (version de l'API EcoleDirecte, aucun rapport).
- **Transport vers l'UI** : placeholder `__APP_VERSION__` substitué par le proxy dans le HTML/JS servi, à côté du `__VERSION__` déjà utilisé pour le cache-busting — pas de nouvel endpoint ni de fetch supplémentaire. Substitué **avant** `__VERSION__` (les deux motifs ne se recouvrent pas, mais l'ordre reste le plus sûr).
- **Affichage** : cf. CLAUDE-ui.md, section « Badge de version ».
- **`bump-version.sh`** : à lancer **une seule fois par push, juste avant `git add`/`git commit`** (pas à chaque modification, sinon le suffixe `.N` grimpe plus vite que le nombre réel de push). Étape systématique de tout push sur ce repo — la règle vit ici, le fichier de commande global `/push` (partagé entre projets) n'est pas modifié.
- **Hook `pre-push` bloquant** : refuse le push si la version n'a pas changé depuis le dernier push sur `main`. Compare les DEUX blobs committés (`git show <sha>:package.json`), jamais le working tree — un bump non committé ne compte pas. Vérifie `remote_ref` (branche de **destination**, pas `local_ref` — sinon `push origin ma-branche:main` échapperait au contrôle), `continue` si `remote_sha`/`local_sha` est tout-zéro (nouvelle branche / suppression). Asymétrique volontairement : fail-closed si la **nouvelle** version est illisible, fail-open si c'est l'**ancienne**. Le stdin est capturé en haut (`REFS=$(cat)`) puis relu via heredoc, pas via un pipe : un pipe placerait la boucle dans un sous-shell où `exit 1` ne terminerait que ce sous-shell.
- **Activation** (une fois par clone) : `git config core.hooksPath .githooks` — déjà fait sur le PC de Martial.
- **`.gitattributes`** : `*.sh` et `.githooks/*` en `text eol=lf`. Avec `core.autocrlf=true` (actif ici), un `\r` finirait dans le shebang et casserait l'exécution sous WSL/Termux — `install.sh` était déjà dans ce cas, corrigé au passage. Le hook est committé en mode `100755` (`git update-index --chmod=+x`), sinon un clone frais récupérerait un hook inerte.
- **Vérifié** : transitions de `bump-version.sh` (date → date, `.2 → .3 → .4`) et 4 scénarios du hook testés dans un dépôt git jetable (sans bump → bloque, avec bump → passe, nouvelle branche → ignorée, branche ≠ main → ignorée). Badge non encore vu sur un écran réel : demande un redémarrage du proxy.

---

## Workflow de développement

Martial travaille en itératif sur Windows. Claude Code lit/modifie les fichiers directement.

**À chaque session :**
1. Claude Code lit `CLAUDE.md` automatiquement au démarrage
2. Décrire le bug ou la fonctionnalité souhaitée
3. Claude Code patch directement les fichiers concernés

**Fichiers les plus souvent modifiés :**
- `app.js` — logique UI
- `ecoledirecte.html` — structure HTML des panels
- `style.css` — styles et thème
- `proxy.js` — si comportement serveur à changer

**Lancer en debug pour tester :**
```powershell
PowerShell -ExecutionPolicy Bypass -File run.ps1 -debug
```

**Arrêter le proxy** (mode normal = fenêtre `Hidden`, invisible barre des tâches/Alt+Tab, pas de fenêtre à fermer manuellement) :
```powershell
PowerShell -ExecutionPolicy Bypass -File run.ps1 -stop
```
Ou double-clic sur `Stop_Mon_EcoleDirecte.bat` / `Start_Mon_EcoleDirecte.bat --stop`.

**Tests** : `npm test` (pièces jointes des messages et transmission binaire du proxy, `test/pieces-jointes.test.js` ; recherche dans les messages, `test/recherche-messages.test.js` ; `run.ps1`, cf. section « run.ps1 — détecter le proxy… » ; page d'attente de `sw.js` et `register-protocol.ps1`, cf. « PWA — page d'attente… » ; `proxy.js` et `deploiement/vm/`, cf. « Serveur commun… » ; test de l'API, `test/test-api.test.js` ; reconnexion silencieuse, `test/reconnexion.test.js` ; notifications, `test/push.test.js`).

---

## Références détaillées

- @CLAUDE-api.md — API EcoleDirecte, endpoints, proxy, cache IndexedDB, téléchargements
- @CLAUDE-ui.md — Composants UI notables (EDT, espaces de travail, profil, messages…)
