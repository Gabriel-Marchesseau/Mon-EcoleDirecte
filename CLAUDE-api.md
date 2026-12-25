# CLAUDE-api.md — API, Proxy & Cache

---

## API EcoleDirecte

- **Base** : `https://api.ecoledirecte.com/v3/`
- **Version d'API** : constante `API_VERSION` — définie **deux fois** (`app.js` et `proxy.js`), à garder synchronisée. Envoyée en `?v=` et en header `X-ApisVer`. EcoleDirecte rejette les versions trop anciennes sur certains modules avec un **code 210** (cf. bug corrigé dans CLAUDE.md) — à bumper en recopiant la valeur d'un curl capturé sur l'appli officielle. Valeur actuelle : `4.104.9`, relevée le 2026-12-25 dans le code public de la nouvelle appli officielle (`packageVersion`, mise en ligne le 2026-12-22 ; `4.104.8` auparavant) ; les `v=` des exemples ci-dessous sont cette même constante.
- **Auth** : token GTK + session cookie + `X-Token` header après login
- **Double auth** : code 250 → QCM base64 → PUT → re-login avec `fa:[{cn,cv}]`
- **Contenus** (devoirs, messages) encodés en base64 → `b64d()` pour décoder
- **Téléchargement PJ messages** : `leTypeDeFichier=PIECE_JOINTE`
- **Téléchargement docs cahier de texte** : `leTypeDeFichier=FICHIER_CDT` ← (pas CLOUD_ELEVE)
- **Toggle devoir fait/non-fait** : `PUT /v3/Eleves/{id}/cahierdetexte.awp?verbe=put` avec `{idDevoirsEffectues:[id], idDevoirsNonEffectues:[]}`
- **Vie scolaire** : `POST /v3/eleves/{id}/viescolaire.awp?verbe=get` → `{ absencesRetards, sanctionsEncouragements }`. **Code 210 = "Aucune donnée à afficher !"** — ce n'est pas une erreur mais un module vide (aucune absence/sanction, fréquent en début d'année) : à traiter comme un jeu de données vide, pas comme un échec.
- **Contacts messagerie** : `/v3/messagerie/contacts/professeurs.awp`, `personnels.awp`, `entreprises.awp`
- **Espaces de travail** : `POST /v3/E/{eleveId}/espacestravail.awp?verbe=get&typeModule=espaceTravail` → liste des espaces
- **Contenu espace** : `POST /v3/cloud/W/{espaceId}.awp?verbe=get` → arborescence `children[]` (dossiers/fichiers)
- **Téléchargement fichier espace** : même endpoint avec `&idFichier={id}` → binaire via `triggerDownload()`
- **Sous-dossiers espaces** : `POST /v3/cloud/W/{espaceId}.awp?verbe=get&idFolder={path}` → recharge uniquement le sous-dossier (chemin extrait de `folder.id` après `\W\{espaceId}`)
- **QCM** : `GET /v3/eleves/{id}/qcms/0/associations.awp?verbe=get` → liste des QCM à répondre
- **Sondages** : `GET /v3/edforms.awp?verbe=getlist` → liste des sondages
- **Manuels** : ouverts via endpoint CAS `/cas-redirect?url=...` (proxy suit la redirection authentifiée)
- **Accueil / post-its** : `POST /v3/E/{eleveId}/timelineAccueilCommun.awp?verbe=get` → `{ postits: [{type, contenu (base64), dateDebut, dateFin, auteur}] }`
- **Accueil parent** : `POST /v3/1/{accountId}/timelineAccueilCommun.awp?verbe=get&v=4.104.9` (vs `/v3/E/{eleveId}/...` pour l'élève)
- **Porte-monnaie (élève)** : `POST /v3/comptes/detail.awp?verbe=get&v=4.104.9` avec `data={eleveId}` → comptes portemonnaie de l'élève
- **Finances parent** : `POST /v3/comptes/detail.awp?verbe=get&v=4.104.9` avec `data={}` (sans eleveId) → tous les comptes famille `{ comptes: [{typeCompte, libelle, solde, accomptesEtCautions, avenir, ecritures}], parametrage }`
- **Mode de règlement parent** : `POST /v3/famillemodedereglement.awp?verbe=get&v=4.104.9` avec `data={}` → `{ demandeencours, modedereglement, iban, domiciliation, bic, tire }`
- **Paiements en ligne parent** : `POST /v3/boutique/paiementsenligne.awp?verbe=get&v=4.104.9` avec `data={}` → tableau de groupes `[{ libelle, paiements: [{id, idEleve, img, libelle, libellePanier, montant, montantModifiable, quantiteModifiable, typePaiement (pm|service), detail (base64), isPMPayable}] }]`
- **Soldes porte-monnaie (sans détail)** : `POST /v3/comptes/sansdetails.awp?verbe=get&v=4.104.9` avec `data={}` → `{ comptes: [{typeCompte, idEleve, solde, …}] }` — utilisé pour afficher le solde pm à côté des items de paiement
- **Documents famille** : `POST /v3/familledocuments.awp?archive=&verbe=get&v=4.104.9` → `{ administratifs, notes, factures, inscriptions, viescolaire, entreprises, listesPiecesAVerser }`
- **Messages parent** : `/v3/familles/{eleveId}/messages.awp` (lecture et envoi) à la place de `/v3/eleves/{eleveId}/messages.awp`
- **Recherche dans les messages** : même requête que la liste (`fetchMessagesFolder()`), avec `query=<texte>` (encodé). EcoleDirecte cherche dans l'objet **et le contenu**, mais **dans un seul dossier** (`typeRecuperation`) : les autres listes de la réponse reviennent vides. Les résultats ne sont pas limités aux 100 messages chargés. Constaté par Martial sur l'appli officielle le 2026-12-18 (« sachet », présent seulement dans le corps, trouve le message « BANQUE ALIMENTAIRE », compte parent). Couverture des noms d'expéditeur côté serveur non vérifiée : le filtre local s'en charge. La réponse donne aussi les totaux (`data.pagination.messagesRecusCount`, `messagesEnvoyesCount`, `messagesArchivesCount`, `messagesDraftCount`, `messagesRecusNotReadCount`), non utilisés pour l'instant
- **Année des messages (`anneeMessages`)** : envoyer `""` (vide) pour l'année scolaire en cours — le serveur la résout lui-même, comme `anneeScolaire: ""` pour les notes. Ne jamais coder une année en dur (`"2025-2026"`) : elle deviendrait obsolète à la rentrée suivante (cf. bug corrigé dans CLAUDE.md). Seules les années passées doivent être passées explicitement (`"YYYY-YYYY"`), pour consulter les archives.
- **Marquage lu messages parent** : pas de requête `verbe=put` séparée (contrairement au compte élève) ; le fetch du contenu utilise `verbe=get` comme pour l'élève
- **Autorisations de sortie** : `POST /v3/eleves/{eleveId}/niveaux/0/autorisationsSortie.awp?verbe=get&v=4.104.9` avec `data={}` → `{ autorisations: [{jour, autorisationsMatin:{arriveeTardive,intercours,sortieAnticipee:{etat}}, autorisationsApresMidi:{…}}], demandesFamille, demandesEtab, parametrage:{libellesAutorisations} }` — disponible uniquement en vue enfant depuis compte parent
- **Porte-monnaie enfant (depuis compte parent)** : `POST /v3/comptes/detail.awp?verbe=get&v=4.104.9` avec `data={"eleveId": id}` → comptes de cet enfant uniquement (même endpoint que porte-monnaie élève mais appelé depuis `loadVspPorteMonnaieParent()` séparément)
- **Vie de classe** : `POST /v3/Classes/{classeId}/viedelaclasse.awp?verbe=get&v=4.104.9` avec `data={}` → messages/actualités de la classe. `classeId` extrait de `eleve.classe.id` (profil) — stocké dans `_childEleveView.classeId` pour la vue enfant, ou via `getIdClasse()` pour un compte élève direct.
- **Espaces de travail (messagerie — élève)** : `POST /v3/E/{eleveId}/espacestravail.awp?verbe=get&typeModule=messagerie` → liste des espaces ; pour compte parent : `/v3/1/{accountId}/...` (accountId = `accountData.accounts[0].id`). L'onglet "Espace de travail" est masqué dans le contact picker pour les comptes parent.
- **Contacts espace de travail (messagerie)** : `POST /v3/messagerie/contacts/espacesTravail.awp?idEspace={id}&verbe=get` → `{ contacts: [{id, civilite, nom, prenom, matiere|fonction|profil, …}] }`. Body : `{eleveId}` pour compte élève, `{}` pour compte parent.
- **Téléversement d'une pièce jointe de message** : `POST /v3/televersement.awp?verbe=post&v=…`, un fichier par requête, en `multipart/form-data` dans le champ `file`, avec `X-Token` (et `2fa-token`). Réponse `{ code: 200, data: { unc, libelle } }` : `unc` est le chemin du fichier temporaire. 100 Mo au plus par fichier (limite de l'appli officielle). Pas de paramètre `mode` (`mode=CLOUD` + `dest` dépose dans le cloud, pas dans un message)
- **Envoi d'un message ou d'un brouillon** : `POST /v3/eleves/{id}/messages.awp?verbe=post` (élève) ou `/v3/familles/{id}/…` (parent), même corps pour tous : `{ message: { subject, content (base64), groupesDestinataires: [{ destinataires, selection: { type } }], transfertFiles, files, date, read, from: { role, id, read }, brouillon, forwardId? }, anneeMessages }`. `files` = fichiers téléversés `{ id: "0", libelle, displayText, unc }` **suivis** des fichiers du message transféré (aussi dans `transfertFiles`). Un groupe par type de destinataire
- **Modification d'un brouillon** : lire `POST …/messages/{id}.awp?verbe=get&mode=expediteur` (`data` = le message : `content`, `to[]` avec `role` et `to_cc_cci`, `files`, `responseId`, `forwardId`), puis poster comme un message neuf avec en plus `id` et `draftId` = id du brouillon, et `responseId` / `forwardId` s'il y en a. Fichiers gardés : dans `files` **et** `transfertFiles` ; un fichier retiré n'y est plus. Destinataires repris : `alreadySave: true` et leur `to_cc_cci` d'origine (ne jamais passer un Cci en `to`)
- **Suppression d'un brouillon** : `POST messages.awp?verbe=delete` avec `data={action:'supprimer', ids:[msgId], anneeMessages, idDossier:-5}` (`-5` = brouillons ; `-1` reçus, `-2` envoyés, `-3` archivés)
- **Types de destinataire** (`type` / `role`) : `P` enseignant, `A` personnel, `E` élève, `T` entreprise, `W` espace de travail, `1` et `2` **parents d'élèves** (responsable, conjoint). En réponse, le type est le `role` de l'expéditeur
- Source de ces trois points : code public de l'appli officielle (modules JS d'ecoledirecte.com, lus le 2026-12-14), recoupé avec `EduWireApps/ecoledirecte-api-docs` et `ClementWalter/ecoledirecte-cli` sur GitHub
- **Archiver/Désarchiver un message** : `POST messages.awp?verbe=put` avec `data={action:'archiver'|'desarchiver', ids:[msgId], anneeMessages}` — même URL élève/parent que pour la lecture. Invalide le cache et recharge la liste.

---

## Proxy (`proxy.js`)

- Détecte les réponses binaires via `content-type` ou path (`telechargement`, `/pj/`, `/wopi/`)
- Corps `multipart/form-data` (téléversement) : octets transmis tels quels avec le `Content-Type` reçu ; toute autre requête part en `application/x-www-form-urlencoded`
- Renvoie le GTK au client via header `X-Gtk-Value` après `initSession()`
- Fichiers statiques servis directement, `__VERSION__` remplacé par timestamp (cache-busting) et `__APP_VERSION__` par `PROJECT_VERSION` (numéro de version du projet lu dans `package.json` — cf. CLAUDE.md section « Numéro de version »)
- Endpoint `POST /shutdown` pour arrêter le serveur depuis l'UI — accepté seulement depuis la machine elle-même (403 sinon)
- Serveur commun (`MED_SHARED=1`) : session (cookies + GTK) par navigateur, HTTPS, pas de CORS — cf. CLAUDE.md « Serveur commun sur la VM de la Freebox »
- Endpoint `GET /cas-redirect?url=...` — suit la redirection CAS authentifiée (headers X-Token, 2fa-token, X-Gtk transmis), gère les redirections HTML (`<meta refresh>`, `window.location`)
- Endpoint `GET /collabora-url` — fetche `libreoffice.ecoledirecte.com/hosting/discovery`, extrait l'URL `cool.html` et la renvoie en JSON (`{ viewUrl }`)
- Header `WOPI-Token` retransmis au client via `Access-Control-Expose-Headers` (nécessaire pour construire l'access_token Collabora)
- Routes SPA `/accueil`, `/documents-parent`, `/finances-parent`, `/vie-scolaire-parent` ajoutées (servent l'app HTML pour le routeur client)
- Page 404 personnalisée en français pour les chemins inconnus (hors `/v3/` et fichiers statiques)
- HTTP status reflète `data.code` EcoleDirecte : si la réponse JSON contient `code !== 200`, le proxy retourne ce code comme HTTP status (clamped à [100-599], sinon 500)

---

## Créneaux personnels (`creneaux-serveur.js`, serveur commun seulement)

Rien à voir avec l'API EcoleDirecte : ce sont des routes du proxy, actives avec `MED_SHARED=1`.

- `GET /creneaux/{eleveId}` (liste), `POST /creneaux/{eleveId}` (ajoute, ou remplace si même `id`), `DELETE /creneaux/{eleveId}/{id}`. Réponse `{ code, data: [liste à jour] }` ou `{ code, message }`, le code étant aussi le statut HTTP
- Créneau : `{ id, titre (≤ 100), date 'AAAA-MM-JJ', debut 'HH:MM', fin 'HH:MM' (08:00–22:00), note (≤ 1000), fait }` ; 500 au plus par élève ; les champs inconnus sont ignorés
- **Accès** : en-têtes `X-Token` (et `2fa-token`). Le serveur demande l'emploi du temps de cet élève à EcoleDirecte avec ce jeton ; seul un `code` 200 ouvre l'accès (mémorisé 5 min). 520/525 sont rendus tels quels (l'interface se reconnecte et rejoue), tout autre code donne 403. Repose sur le refus par EcoleDirecte de l'emploi du temps d'un élève étranger au compte : vérifié par Martial sur le vrai serveur le 2026-12-25 (compte élève, `/creneaux/` d'un autre élève → 403). À revérifier si EcoleDirecte change de version
- Dossier : `MED_DATA_DIR`, sinon `STATE_DIRECTORY` (posé par `StateDirectory=` du service). Fichier abîmé : erreur 500, jamais écrasé. Le journal ne reçoit aucun contenu de créneau

---

## Notifications (`push-serveur.js`, `web-push.js`, `coffre.js`, `veilleur-ed.js`, serveur commun seulement)

- `GET /push/cle` (clé publique VAPID)
- `POST /push/{eleveId}` `{ appareil: { endpoint, p256dh, auth }, preferences?: { delai } }` : rappels de créneaux (jeton EcoleDirecte, `creerControle()`)
- `POST /push/compte` `{ appareil, identifiant, motdepasse, fa, jeton2fa, messages?, suivi? }` : surveillance. Les identifiants sont vérifiés par une vraie connexion, qui donne aussi le compte (`123` élève, `P123` parent) et ses élèves. `suivi` = `{ eleveId: ['notes','devoirs','cours'] }`, limité aux élèves du compte
- `POST /push/appareil` `{ endpoint, delai?, apercu?, creneaux?, messages?, suivi? }` : état et réglages ; `/appareil/essai` ; `/desabonner`. Sans jeton : l'adresse d'abonnement est secrète. `messages: true` et `suivi` ne sont acceptés que si `serveur` est vrai (identifiants déjà gardés pour cet appareil) ; sinon passer par `/compte`
- Réponse d'état : `{ abonne, creneaux, messages, suivi, serveur, delai, apercu, avis, messagesPossibles }`. `creneaux`, `messages` et `suivi` sont propres à l'appareil, `delai` et `apercu` au compte
- `delai` : 0, 5, 15 (défaut), 30 ou 60 minutes. Un appareil n'est rattaché qu'au dernier compte qui l'a abonné ; 10 par compte
- **Envoi seulement vers les services de notification connus** (`adresseAutorisee()`) : l'adresse vient du navigateur
- Fichiers : `push-cles.json` (le perdre invalide tous les abonnements), `push-abonnements.json`, `coffre.json` (AES-256-GCM, le nom du compte authentifié avec ; purgé à chaque écriture des abonnements). Le journal ne reçoit ni adresse, ni titre, ni identifiant
- Vérification chaque minute, heures de **Paris** quel que soit le fuseau de la VM. Créneaux : un rappel par appareil et par créneau (`id|date|debut`), réessayé si aucun appareil n'a été joint ; 404/410 retirent l'appareil. Surveillance : une « tâche » (`messages`, `notes:123`…) par relève, avec sa période et ses clés déjà vues (`releve.connus`) ; est annoncé ce qui a une clé jamais vue (et non lu pour un message) ; règles d'arrêt dans CLAUDE.md « Notifications »
- Adresse ouverte par la notification : `/messages|notes|devoirs|edt?maj[&eleve=…][&date=…]` (cache oublié et vue de l'enfant choisie par notifications.js)
- La VM garde sa connexion en mémoire et ne se reconnecte que sur 401/520/525 ou après un redémarrage

---

## Cache IndexedDB (`edCache` — inline dans `ecoledirecte.html`)

```js
// Pattern stale-while-revalidate
await edCache.load(cacheKey, fetchFn, { onSpinner, onCached, onFresh, diffFn });

await edCache.get(key)        // → { data, ts } | null
await edCache.set(key, data)
await edCache.delete(key)
await edCache.clear()
edCache.isStale(entry)        // > 30 min ?
edCache.defaultDiff(a, b)     // JSON.stringify compare
```

**Clés de cache utilisées :**
```
edt:{eleveId}:{YYYY-MM-DD}    ← eleveId OBLIGATOIRE pour éviter collision entre enfants sur compte parent
notes:{eleveId}
messages:received:{YYYY-YYYY}
messages:sent:{YYYY-YYYY}
absences:{eleveId}            ← données vie scolaire (absences + sanctions)
devoirs:{eleveId}
devoirs-detail:{eleveId}:{date}
seances:{eleveId}:{YYYY-MM-DD}    ← une entrée par jour
qcm:{eleveId}
sondages:{eleveId}
correspondances:{eleveId}
espaces:{eleveId}
espace-content:{espaceId}
manuels:{eleveId}
contacts:{tab}:{eleveId}      ← tab = teachers | staff | tutors
creneaux:{eleveId}            ← créneaux personnels hors serveur commun (gardés à la déconnexion)
creneaux-copie:{eleveId}      ← copie de consultation des créneaux de la VM (effacée à la déconnexion)
accueil:{eleveId}             ← post-its de l'établissement
portemonnaie:{eleveId}        ← soldes et écritures porte-monnaie
documents-parent:{eleveId}    ← documents famille (page Documents parent)
sondages-parent:{eleveId}     ← sondages parent (page Vie scolaire parent)
dossier-inscription:{eleveId} ← dossier d'inscription (page Vie scolaire parent)
finances-parent:{eleveId}     ← comptes/detail.awp data={} — onglets Factures (compte standard)
portemonnaie-parent:{eleveId} ← comptes/detail.awp data={eleveId} — onglet Porte-monnaie parent (par enfant)
mode-reglement:{eleveId}      ← famillemodedereglement.awp — Mode de règlement parent
paiements-enligne:{eleveId}   ← { paiements, soldesParEleve } — boutique/paiementsenligne.awp + comptes/sansdetails.awp
autorisations-sortie:{eleveId} ← autorisationsSortie.awp — vue enfant depuis compte parent
viedeclasse:{eleveId}         ← viedelaclasse.awp — onglet Vie de classe (élève et vue enfant)
```

---

## Téléchargement de fichiers

Toujours passer par `triggerDownload()` — jamais de `fetch()` direct pour les fichiers.

```js
// Signature
async function triggerDownload(url, fetchOptions, filename)
// Gère automatiquement : binaire brut, JSON+base64 (atob), erreur HTML EcoleDirecte

// PJ messages
leTypeDeFichier=PIECE_JOINTE
// Docs cahier de texte
leTypeDeFichier=FICHIER_CDT      ← IMPORTANT : pas CLOUD_ELEVE

// Headers obligatoires pour les téléchargements
const headers = {
  'Content-Type': 'application/x-www-form-urlencoded',
  'X-Token': token,
  'X-ApisVer': '4.104.9'         ← version récente requise
};
if (twoFaToken) headers['2fa-token'] = twoFaToken;
```
