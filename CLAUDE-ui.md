# CLAUDE-ui.md — Composants UI notables

---

## Badge PJ (pièces jointes)
```html
<span class="pj-badge" style="font-size:11px;background:#eff6ff;color:#1d4ed8;padding:2px 8px;border-radius:10px;font-weight:500;margin-left:6px;white-space:nowrap">📎 N</span>
```

## Styles de boutons communs (style.css)
Réglés pour rester visibles **dans les deux thèmes** — en dark, `--bg3` (#2a2a2a) et `--text4` (#555) se confondent avec le fond : ne pas les utiliser seuls pour un état actif ou un bouton.
- **Retour** : `.back-pill` (pill blanche, bordure `#d0d0c8`, ombre ; dark `#3a3a3a` / `#555`) + chevron `BACK_CHEVRON_SVG` (app.js, même SVG en dur dans le HTML). Partagée par `.split-back-btn`, `.profile-dlg-back` (profil mobile) et le Retour du menu de navigation mobile. Ne pas revenir au texte « ← Retour ».
- **Filtres toggle** (`#devoirs-hide-done`, `#devoirs-interro-only`, `#msg-unread-only`, `.vsp-cat-filter-btn`) : inactif `--text3`, actif `aria-pressed="true"` en bleu = couleurs de `.pj-badge` (`#eff6ff`/`#1d4ed8`, dark `#1e3a5f`/`#93c5fd`).
- **Sous-onglet actif** (`.sub-tab.active`, `.notes-period-btn.active`) : fond `--bg4` + liseré `inset 0 0 0 1px` aux couleurs de bordure de `.back-pill` (dark `#3a3a3a` / `#555`).
- **Icônes rondes** : `.refresh-btn` (32px) et `.header-icon-btn` (30px : mode sombre, paramètres, déconnexion, fermer, et 🌙 de l'écran de connexion) — survol fond `--bg4`. Bouton hamburger : survol sous `@media (hover: hover)` seulement (sinon l'effet reste collé après un toucher).
- **Fond des dialogs** : tous les overlays d'app.js utilisent `background:var(--overlay-bg)` (0.55 en clair, 0.75 en dark) — ne pas remettre de `rgba(0,0,0,…)` en dur dans un nouveau dialog.

## Sélection visuelle devoir
```js
el.classList.add('devoir-selected');   // box-shadow inset #1d4ed8
```

## Détail devoir — bouton « fait / non fait »
- `#devoir-detail-fait-btn` (classe `.devoir-fait-btn`, pill comme `.back-pill`, verte `#dcfce7`/`#15803d` quand fait, dark `#14532d`/`#86efac`) sous « Donné le » : valider un devoir sans revenir à la liste. **Mobile seulement** (≤ 768px, seuil du split-pane : wrapper `.devoir-fait-row` masqué au-delà) — sur desktop la case de la liste est visible à côté, et le titre garde le badge « Fait ✅ » (`#devoir-detail-fait-badge`, classe `.devoir-fait-desktop`, masqué sur mobile ; attribut `hidden` piloté par `syncDevoirDetailFait()`)
- Appelle la même `toggleDevoirEffectue()` que la case de la liste ; l'id et la date du devoir affiché sont dans `#devoir-detail-panel.dataset` (`devoirId`, `devoirDate`), l'id est transmis par la liste dans les données encodées (`id: dId`)
- `syncDevoirDetailFait()` met le bouton et le badge à jour depuis `devoirsCache` ; appelée en fin de `renderDevoirsFromCache()`, donc après bascule, rollback et rafraîchissement en arrière-plan
- Survol sous `@media (hover: hover)` seulement (effet collé après un toucher sinon)

## Dialog notes — bilan compétences
Couleurs dans `openNoteDialog()` via `COMP_LABEL_COLORS` :
- 1 → rouge, 2 → jaune, 3 → bleu, 4 → vert (adaptatif dark mode)

## EDT — sélecteur semaine via calendrier
- Bouton `.edt-week-label-btn` avec `#edt-week-label` affichant la semaine courante
- `edtOpenCalendar(e)` : ouvre `#edt-date-picker` (input date caché), calcule le lundi de la semaine choisie et met à jour `edtWeekOffset`

## Séances — date range picker
HTML dans `ecoledirecte.html` : classes `.seances-date-range`, `.seances-date-field`  
`onclick` sur le wrapper → `showPicker()` avec fallback `.click()`  
Dark mode : `color-scheme: dark` + `filter: invert(1)` sur l'icône calendrier

## Séances — filtre matière
- Menu déroulant `#seances-matiere-menu` (position absolute, z-index:100) avec cases à cocher par matière
- Boutons "Tout" / "Aucun" pour sélection rapide
- Badge `#seances-matiere-badge` sur le bouton filtre quand un sous-ensemble est sélectionné
- `_seancesMatieresFilter = null` → toutes les matières affichées ; `Set<string>` → filtre actif

## Séances et devoirs — pièces jointes
- `renderCdtDocs(docs)` : encadré « Pièces jointes (N) », une ligne cliquable par fichier → `downloadDevoirDoc()`. Utilisée par le détail d'un devoir et par les contenus de séances (`contenuDeSeance.documents`)

## Espaces de travail — explorateur
- Layout `.espaces-layout` (flex row) : `#espaces-list` (liste gauche, 200px) + `#espaces-detail` (contenu droit)
- Arborescence : `_espaceNavPath` est une pile de nœuds ; `renderEspaceExplorer()` affiche toujours le dernier
- Dossiers détectés via `Array.isArray(c.children)`, fichiers sinon
- Breadcrumb cliquable via `navigateEspaceTo(depth)` → tronque la pile
- Icône breadcrumb racine : SVG maison (remplace l'emoji `⌂`)
- Fichiers ouverts via `openEspaceFile()` → Collabora Online (WOPI) ; `_openCollaboraViewer()` fait un form POST vers `_blank` car `libreoffice.ecoledirecte.com` bloque l'iframe

## Profil — dialog Compte/Sécurité
- `openProfile()` charge `/v3/profil.awp` ; fallback sur `accountData` si le fetch échoue
- Téléphone : affiché en `formatFrPhone()`, renvoyé en `normalizeFrPhone()` (format E.164 `+33…`)
- MDP : placeholder `••••••••` géré par `data-pfPlaceholder` → ignoré à la sauvegarde si non modifié
- Validation inline : `pfValidateField(id)` / `pfShowError(id, msg)` / `pfCheckDirty()` — bouton Valider activé uniquement si champs modifiés et sans erreur
- Question secrète "Autre" : affiche le champ `#pf-question-custom-wrap` dynamiquement via `onchange`
- Hauteur stable sans défilement : les `.pf-section` sont superposées dans une grille (`visibility`, pas `display`), comme les Paramètres ; fenêtre de 680px, Sécurité et Informations personnelles sur deux colonnes. ≤ 667px (page pleine) : une colonne, chaque onglet à sa hauteur
- Boutons Annuler/Valider communs en bas (hors des sections), `#pf-save-btn` détecte l'onglet actif

## Arrêt de l'application — `shutdownApp()`
- Bouton « Fermer » présent en deux endroits (menu sandwich sur mobile, barre d'actions desktop `#profile-bar-actions`) — les deux appellent `shutdownApp()`
- Icône : SVG « power » (Feather, même famille que l'engrenage du header), via `powerIcon(size)` en JS et le même SVG en dur dans `ecoledirecte.html`. **Ne pas revenir au glyphe ⏻ (U+23FB)** : absent des polices Android, il s'affichait en tofu ▯ sur téléphone.
- Confirmation via un dialog `.dlg-overlay` in-app (pas de `window.confirm()` natif — visible dans la barre du navigateur/OS, pas dans le style de l'appli) : boutons `#shutdown-cancel-btn` (Annuler, style neutre habituel) / `#shutdown-confirm-btn` (Fermer, rouge `#dc2626`, seul bouton destructif de l'appli). Backdrop cliquable pour annuler, comme les autres dialogs.
- À la confirmation : `POST /shutdown` vers le proxy, puis un second overlay plein écran bloquant (`z-index:3000`, au-dessus de tous les autres dialogs), sans bouton de fermeture ni backdrop cliquable cette fois (la confirmation est déjà faite) : message "Mon EcoleDirecte est arrêté" + invitation à fermer l'onglet manuellement
- `window.close()` n'est plus utilisé : il échoue silencieusement sur un onglet non ouvert via `window.open()` depuis du script (cas normal ici, onglet ouvert par l'OS/le navigateur)

## Accueil — post-its
- Classes CSS : `.postits-list`, `.postit-card`, `.postit-card.type-{info|alerte|urgence}`, `.postit-meta`, `.postit-type`, `.postit-content`, `.postit-author`
- Couleurs de bordure gauche : info → `#1d4ed8`, alerte → `#ca8a04`, urgence → `#dc2626`
- Contenu décodé en base64 (`b64d()`) — peut contenir du HTML riche
- Images/vidéos/iframes/tableaux bornés à `max-width:100% !important; height:auto !important` : le HTML d'EcoleDirecte porte des `width`/`height` fixes (attributs ou style inline) qui faisaient déborder les photos sur mobile (scroll horizontal + vertical)

## Badge de version
- `#version-tag` — `<span class="version-tag" data-version="__APP_VERSION__">` dans `#profile-bar-actions` (header), juste après le libellé « Mon EcoleDirecte ». Le proxy substitue le placeholder ; `getProjectVersion()` (app.js) ne retourne la valeur que si elle commence par un chiffre — sinon (fichier ouvert hors proxy) le badge reste vide et `.version-tag:empty { display:none }` l'escamote
- Texte discret (`11px`, `var(--text3)`) et non un badge coloré : un numéro de version est une information calme, pas une alerte — même choix que dans Mon MELCloud
- Le texte (`vAAAA.MM.JJ`) est écrit par un listener `DOMContentLoaded` dans app.js, pas en dur dans le HTML : évite d'afficher le placeholder brut avant substitution
- `#profile-bar-actions` étant masqué ≤667px, le menu sandwich porte la même information tout en bas (`.mobile-nav-version`, « Mon EcoleDirecte — version … ») — seul accès sur mobile

## Label de fraîcheur des données
- `#freshness-label` (à côté du bouton ↻) rendu par `renderFreshnessLabel()`, rafraîchi chaque minute
- `formatFreshness(ms)` : unité adaptative `à jour` → `N min` → `N h` → `N j` → `N mois`. Heures/jours arrondis **à l'inférieur** (3 h 59 → « 3 h ») pour ne jamais surestimer l'âge ; libellé volontairement court (place limitée sur mobile)
- `title` = date exacte (« Données du mardi 14 septembre à 18:42 ») — lève l'ambiguïté de l'arrondi
- Classe `.stale` au-delà de 48 h : orange `#b45309` (même orange que « En attente » / « À faire »), `#f59e0b` en dark mode pour la lisibilité

## Badges d'onglets (nouveautés)
- `setBadge(tabId, n)` / `clearBadge(tabId)` : pastille rouge `.tab-badge` dans l'onglet + point `#mobile-nav-badge` sur le hamburger ; état dans `tabBadges`, **mémorisé dans `localStorage`** (`ed_badges_{_currentAccountId}_{eleveId affiché}`) pour survivre à un F5, retiré à la déconnexion. `_rebuildTabBar()` appelle `restoreTabBadges()` (connexion, changement de vue enfant)
- **Messages** : badge = nombre de **reçus non lus** de l'année en cours (`countUnreadMessages`), mis à jour au chargement de la liste et à l'ouverture d'un message non lu ; **pas** effacé par `switchTab('messages')` (il baisse à la lecture). Rien n'est touché quand une année passée est affichée
- **Notes, Devoirs, Vie scolaire, EDT (semaine en cours)** : badge « du nouveau » = données fraîches ≠ cache (`badgeCountChanged`, `badgeCountNotes` = nombre de notes en plus), posé par `_setChangeBadge` (n'efface jamais), effacé à la visite de l'onglet. Pas de badge au tout premier chargement (rien à comparer)
- **`checkTabUpdates()`** (appelée en fin d'`onLoggedIn`, de `switchChildAccountView` et au début de `forceRefresh`) : vérifie en arrière-plan les onglets **non affichés**, ne refait une requête que si leur cache est périmé (> 30 min) et réécrit le cache. Sans elle, un badge n'apparaissait qu'à la visite de l'onglet (seul moment où son chargeur comparait au cache). Les requêtes sont partagées avec les chargeurs (`fetchMessagesData`, `fetchNotesData`, `fetchDevoirsData`, `fetchAbsencesData`, `fetchEdtData`) : ne pas dupliquer leur URL. Elle renseigne aussi le libellé « Devoirs (faits/total) » dès l'ouverture
- `updateDevoirsTabCount()` réécrit le `innerHTML` de l'onglet Devoirs : il **remet le badge** ensuite (sinon il l'effaçait aussitôt posé)

## Paramètres — dialog page par défaut
- Bouton engrenage (SVG) dans le header, déclenche `openSettingsDialog()`
- Sélection mémorisée dans `localStorage` clé `ed_default_tab_{_currentAccountId}`
- Boutons de sélection avec état actif (fond `#1d4ed8`, texte blanc)
- `_settingsOverlayEl` — référence globale vers l'overlay (pour fermeture depuis inline onclick)

## Paramètres — fenêtre à onglets
- `.settings-dlg` (520px au plus) : onglets `.sub-tabs` **Affichage** (page par défaut, sur deux colonnes, une sous 420px), **Notifications** (serveur commun seulement), **Diagnostic** ; `switchSettingsTab(id)`
- ≤ 667px : page pleine comme le Profil (`.settings-dlg-overlay`, bouton « Retour » à la place de ×). Plein écran pour les pages où l'on navigue (Profil, Paramètres), fenêtre pour les actions courtes
- Panneaux superposés dans une grille (`visibility`, pas `display`) : la fenêtre garde la hauteur du plus grand
- Tous les réglages s'appliquent aussitôt, page par défaut comprise : pas de bouton « Annuler / Valider » ; fermeture par la croix ou le fond
- Un nouveau réglage : dans l'onglet qui convient, ou un nouvel onglet dans `openSettingsDialog()`

## Paramètres — Notifications (serveur commun)
- Bloc `#settings-notifs` (`.settings-notifs`, style.css), rempli par `renderNotifSettings()` (notifications.js) ; caché hors serveur commun
- « Rappels de créneaux » + délai (compte élève, hors vue enfant) ; « Nouveaux messages » (compte connecté) ; notes, devoirs, cours (`_elevesSuivis()` : soi-même, ou un groupe par enfant) ; « Afficher les détails ». Appliqués aussitôt, sans « Valider » ; l'état affiché vient du serveur
- Pendant l'enregistrement, un `.spinner` de 12px au bout de la ligne modifiée (`.notif-attente`)
- **Aucun message de succès** : seul un échec s'affiche, en rouge, dans une place réservée de deux lignes (`.notif-erreur`), pour que la fenêtre garde sa hauteur ; au redessin, pas de « Chargement… »
- Le bouton d'essai est dans l'onglet **Diagnostic** (`#settings-notif-essai`, rempli par `_boutonEssai()`), désactivé tant que rien n'est activé sur l'appareil
- La première case qui demande au serveur de surveiller ouvre une confirmation qui dit ce qu'il gardera ; les identifiants viennent de `ed_session`. Ensuite (`etat.serveur`), cocher ne reconnecte plus
- `.notif-avis` : raison d'un arrêt par le serveur (mot de passe changé, question de sécurité)
- La déconnexion désabonne l'appareil (`desabonnerNotifications()` dans `logout()`), ce qui efface les identifiants si c'était le dernier
- Les choix de l'appareil (créneaux, messages, suivi ; aucun identifiant) sont alors notés dans `localStorage` (`ed_notifs_{compte}`) et remis à la reconnexion du même compte par `reappliquerNotifications()` (`onLoggedIn()`), sans redemander l'accord ; en cas d'échec ils attendent l'ouverture suivante. `delai` et `apercu`, propres au compte, restent sur le serveur
- Notification touchée : `sw.js` ouvre l'adresse (`/edt`, `/messages?maj`, `/notes?maj&eleve=…`), ou envoie `{type:'ouvrir'}` à la fenêtre ouverte. Le cache de l'onglet est d'abord effacé (`_oublierCache()`) et, sur un compte parent, la vue de l'enfant concerné est choisie (le compte parent pour ses messages)
- Le navigateur intégré de Claude refuse notifications et service worker : réception à essayer sur un vrai appareil

## Paramètres — « Tester l'API EcoleDirecte »
- Bouton sous le choix de la page par défaut (`#settings-api-diag-btn`, `.btn` pleine largeur), désactivé sans session (`!token || sessionExpired`). Fait pour le jour où EcoleDirecte change (nouvelle version du 2026-12-23) : un clic au lieu d'ouvrir chaque onglet
- `openApiDiagnostic()` ferme les Paramètres et ouvre `.api-diag-dlg` : une ligne par adresse, remplie au fil des réponses, **une requête à la fois** (pas de rafale vers EcoleDirecte). Fermer la fenêtre arrête le test (`_apiDiagRun`)
- `apiDiagGroups()` : compte élève → un groupe (avec accueil, QCM, sondages, espaces, manuels, contacts) ; compte parent → « Compte parent » puis un groupe « Vue enfant : prénom » **par enfant** (mêmes adresses qu'en vue enfant, plus autorisations de sortie). **Lecture seule** : jamais `verbe=put/post/delete`, ni connexion, ni téléchargement, ni contenu d'un message (le lire le marque comme lu)
- Requêtes écrites à part, pas via les fonctions des onglets : celles-ci perdent le message ou changent le 210 en liste vide, justement ce qu'on veut voir. **Une adresse changée dans un onglet est à changer aussi dans `apiDiagGroups()`**
- `probeApi()` : pastille verte (200), orange (210 « aucune donnée » — module vide, ou version d'API trop ancienne si le module était rempli avant), rouge (autre code, erreur réseau, ou page HTML : « Réponse non JSON (HTTP …) » + extrait sans balises). À côté : message d'EcoleDirecte, sinon forme de `data` (clés triées, ou « tableau de N »), et durée
- Comparaison : résultat mémorisé par compte (`localStorage` `ed_api_diag_{_currentAccountId}` : date, `API_VERSION`, code et clés par adresse). Au test suivant, « changé » (orange, l'ancien résultat en infobulle) si le code ou les clés de `data` diffèrent — pas le nombre d'éléments, qui change d'un jour à l'autre. **Clés en forme de date** (`AAAA-MM-JJ`, ex. Devoirs : une clé par jour) comptées comme « des dates » (`_apiDiagSig()`, affichage « N dates »), appliqué aussi à un résultat mémorisé avant cette règle : sinon « changé » tous les jours (constaté sur le premier rapport réel, 2026-12-18). Bilan en rouge s'il y a une erreur ou un changement
- « Copier le rapport » : texte (versions, bilan, une ligne par adresse, sans les identifiants) à coller dans une conversation ; repli `execCommand('copy')` hors contexte sécurisé
- ≤ 667px : durée masquée, message sur plusieurs lignes (pas d'infobulle au toucher)
- Tests : `test/test-api.test.js` (adresses en lecture seule par type de compte, codes 200/210/erreur/HTML/réseau, une requête à la fois, mémorisation et « changé », arrêt à la fermeture). Vérifié à l'écran avec un faux EcoleDirecte (clair, sombre, 375 px) le 2026-12-18 ; lancé par Martial sur le vrai EcoleDirecte le 2026-12-18 par la VM (compte parent, deux enfants) : 31 adresses sur 31 en 200

## Mode hors-ligne / session expirée
- `sessionExpired = true` quand le token est révoqué
- Avant d'entrer en mode hors-ligne, `silentReauth(savedSession)` tente un re-login automatique
- Si la reconnexion échoue : bannière `#offline-banner` avec bouton "Se reconnecter" → `logout()`
- Le cache IndexedDB est conservé — navigation dans les données en cache possible sans token
- `maybeAutoSaveSecRule(question, label)` — sauvegarde automatiquement la réponse 2FA après un clic manuel

## Routeur SPA
- `switchTab(id, fromPopstate)` → `history.pushState` si `!fromPopstate`
- `window.onpopstate` → `switchTab(tab, true)` pour navigation arrière/avant
- Tab `absences` → URL `/vie-scolaire`

## Composition message — dialog
- `openNewMessageDialog({initialRecipient, recipients, mode, subject, quotedHtml, bodyHtml, forwardId, forwardFiles, draft})`
- Modes : `null` (nouveau) | `'reply'` (répondre) | `'forward'` (transférer) | `'draft'` (modifier un brouillon, ouvert par `editDraft()`)
- Détail d'un brouillon : boutons « Modifier » et « Supprimer » (`deleteDraft()`, confirmation `window.confirm()`) à la place de Répondre / Transférer
- `forwardFiles` (message transféré ou brouillon) : affichés avec les fichiers ajoutés, chacun avec sa croix pour le retirer
- `submitNewMessage()` (envoi et brouillon) : téléverse les pièces jointes, puis poste `getMsgPayload(isDraft, uploadedFiles)`, même format pour les comptes élève et parent (cf. CLAUDE-api.md)
- Pendant l'envoi, `setMsgFormLocked()` fige tout sauf le premier enfant du dialog (en-tête, bouton ×) et le dernier (`#new-msg-status`) : garder cet ordre
- `addMsgAttachments()` refuse un fichier de plus de 100 Mo (`MSG_MAX_FILE_MB`)

## Messages — recherche
- Champ `#msg-search` (`type="search"`, croix native pour vider) dans `.msg-toolbar`, après « Non lus » ; bordure et fond de `#contact-search`, 34px de haut. Masqué dans l'onglet Correspondances. ≤ 667px : ligne à part sous les filtres, police 16px (pas de zoom iOS au focus)
- Deux temps (`onMsgSearchInput()`) : filtre local immédiat sur la liste chargée (objet décodé, expéditeur, **tous** les destinataires, `normalizeSearchText()` = minuscules sans accents), puis après 400 ms sans frappe et dès 2 caractères, `runMsgServerSearch()` : `query=` d'EcoleDirecte sur le dossier affiché et l'année choisie (cf. CLAUDE-api.md). Résultats réunis par id, l'objet déjà chargé gardé (état lu à jour) ; un message trouvé hors des 100 chargés est ajouté à `cachedMessages` pour pouvoir s'ouvrir
- `_msgSearch.key` = `[élève, dossier, année, texte]` : une réponse dont la clé n'est plus la courante est ignorée (« sac » arrivé après « sachet ») ; la même recherche n'est jamais refaite (`applyMessages()` passe deux fois). `loadMessages()` remet la clé à zéro (liste relue = recherche refaite), `switchMsgTab()` relance la recherche dans le nouveau dossier, `resetMsgSearch()` vide tout (déconnexion, changement d'enfant)
- Ligne d'état `.msg-search-status` au-dessus de la liste : chargement, nombre trouvé, hors ligne (filtre local seul), erreur (message d'EcoleDirecte). Texte trouvé surligné par `highlightSearch()` (`mark.msg-search-hit`, jaune ; dark `#854d0e`), qui échappe le HTML ; sans recherche, l'objet reste affiché tel qu'avant
- En recherche, la ligne « À : » montre le destinataire qui correspond, pas forcément le premier
- `refreshMsgList()` réaffiche la liste du dossier actif (filtres + recherche) en gardant le conteneur `#msg-list`
- Rien n'est mis en cache IndexedDB. Tests : `test/recherche-messages.test.js` ; vérifié par Martial sur le vrai EcoleDirecte le 2026-12-18, par la VM (version 2026.12.18), avec son compte parent : ses propres messages et ceux des enfants en vue enfant (adresse `/v3/eleves/`). Pas encore essayé : un compte élève connecté directement

## Sélecteur compte enfant (compte parent)
- `#child-account-bar` avec `#child-account-selector` — visible uniquement sur compte parent
- `switchChildAccountView(eleveId, initialTab?)` — bascule entre vue parent (5 onglets) et vue élève associé
- Vue enfant persistée dans `localStorage` clé `ed_child_view_{_currentAccountId}` — restaurée automatiquement au rechargement via `onLoggedIn()`
- En vue enfant : QCM et Sondages masqués (`#vs-tab-qcm`, `#vs-tab-sondages`), Demandes absences affiché (`#vs-tab-demandesabsences`)
- `_rebuildTabBar(tabs)` — centralise la création des onglets
- `getCorrespondancesEleveId()` — résout l'ID élève pour les correspondances (vue enfant → `_childEleveView.id` ; compte parent → premier enfant ; compte élève → `getEleveId()`)

## Vie scolaire — Demandes absences (vue enfant)
- Sous-onglet `#vs-tab-demandesabsences` (hidden par défaut, visible uniquement quand `_childEleveView` est actif)
- `loadDemandesAbsences()` → endpoint `autorisationsSortie.awp`, cache `autorisations-sortie:{eleveId}`
- `renderDemandesAbsences(data)` : tableau HTML des autorisations par jour/demi-journée (Lundi–Vendredi × Matin/Après-midi × 3 types), puis liste des demandes passées
- Types : `arriveeTardive`, `intercours`, `sortieAnticipee` — libellés depuis `data.parametrage.libellesAutorisations`
- Bouton "Justifier" sur chaque absence non justifiée → `openJustifierAbsenceDialog(absIdx)` (dialog avec confirmation OTP WIP)
- Bouton "+ Nouvelle demande" → `openNouvelleDemandeAbsenceDialog()` (dialog formulaire date/heure/motif, WIP — bouton Enregistrer valide le formulaire sans appel API)

## Responsive split-pane master/detail (≤ 768px)
- Classe `.split-pane` sur le wrapper flex des panneaux à deux colonnes (liste + détail)
- Sur mobile : les deux colonnes passent en `min-width:100%;width:100%` et se décalent via `translateX` (CSS transition 0.28s)
- `.split-pane.show-detail` → panneau gauche sort à gauche, panneau droit glisse en vue (+ `padding-bottom:72px` pour éviter que le bouton retour couvre le contenu)
- Bouton `.split-back-btn` placé **immédiatement après** le `.split-pane` dans le HTML — pill `position:absolute;top:30px;right:0`, visible uniquement via `adjacent sibling` CSS (`.split-pane.show-detail + .split-back-btn`) ; son apparence est celle de `.back-pill` (cf. « Styles de boutons communs »)
- Toolbars (`.msg-toolbar`, `.devoirs-toolbar`, `#vsp-doc-toolbar`) masquées via `:has(.show-detail)` quand le détail est affiché
- `_initSplitSwipe(el, backFn)` — attache un swipe droit → retour (seuil 60 px, annulé si vertical) ; idempotent via `el._swipeInit`
- Panneaux concernés : `.devoirs-split`, `.msg-split`, `#cours-panel-espaces`, `.docs-split`
- Fonctions retour : `devoirBack()`, `msgBack()`, `espaceBack()`, `vspDocBack()`
- `msgBack()` remet aussi `selectedMessageId = null`
- `switchMsgTab()` retire `.show-detail` pour éviter de rester en vue détail au changement d'onglet messages
- `openVspDocDetail()` ajoute `.show-detail` sur `.docs-split` ; `selectCorrespondance()` l'ajoute sur `.msg-split`

## Dark mode — règles importantes déjà définies
```css
body.dark .pj-badge { background: #1e3a5f !important; color: #93c5fd !important; }
body.dark .devoir-selected { box-shadow: inset 0 0 0 2px #1d4ed8; }
body.dark .child-account-select { ... }
body.dark .postit-content [style*="background"] { background: transparent !important; }
```

## Paiements en ligne — layout panier fixe en bas
- `#finances-result` passe en `flex-direction:column` via `switchFinancesTab('paiementsenligne')` (style.cssText direct)
- Layout : zone catalogue scrollable (`flex:1;overflow-y:auto`) + panier fixe en bas (`flex-shrink:0`)
- `_paiementsData` / `_panierPaiements` (Map) — état global du panier ; réinitialisés au forceRefresh
- `addToPanier(id)` / `removeFromPanier(id)` / `updatePanierQte(id, delta)` / `updatePanierMontant(id, value)`
- `_refreshPanierUI()` — re-render `#panier-paiements` + met à jour les boutons "Ajouter" dans le catalogue
- `openPaiementDialog()` — récapitulatif overlay (WIP, bouton Payer sans action réelle)
- Dark mode : `.btn-remove-panier:hover` couleur spécifique dans le bloc `darkStyle`

## Tab bar — défilement horizontal mobile (≤ 768px) et menu hamburger (≤ 667px)
- À 768px et moins : `.tab-bar` passe en `overflow-x: auto; scrollbar-width: none`
- `_updateTabBarOverflow()` : ajoute `.overflow-right` / `.overflow-left` → fade gradient via `mask-image` CSS (dégradé de 40px)
- `switchTab()` appelle `scrollIntoView({ block:'nearest', inline:'nearest' })` sur l'onglet actif puis `_initAllSubTabs()` (timeout 0) pour initialiser les overflow des sub-tabs du panel actif
- À 667px et moins (portrait + paysage compact) : `.tab-bar` est masquée entièrement (`display:none`)
  - `#mobile-nav-btn` (bouton hamburger SVG) apparaît dans le header — ouvre `openMobileNav()`
  - `#mobile-current-tab` affiche le nom de l'onglet courant (mis à jour dans `switchTab()`)
  - `#mobile-nav-badge` (point rouge) sur l'icône hamburger quand un onglet a un badge — mis à jour dans `setBadge()`
  - `openMobileNav()` crée un overlay fullscreen (`.mobile-nav-overlay`, styles dans style.css) : tous les onglets de `_currentTabs` avec leurs badges (clic → ferme l'overlay et `switchTab()`), puis `.mobile-nav-actions` en bas : thème, Paramètres, Fermer l'application (`.shutdown-btn`, masqué sur le serveur commun), Déconnexion à l'écart, numéro de version. En paysage, le menu défile
  - Changer de thème laisse le menu ouvert : couleurs en variables CSS seulement, et `applyDark()` met à jour `#mobile-nav-dark-btn`
  - `#profile-bar-actions` masqué sur mobile : le menu sandwich est le seul accès à ces actions (déplacées du dialog profil le 2026-12-25 : elles concernent l'application, pas le profil)

## Profil — page pleine sur mobile (≤ 667px)
- Sur mobile, le dialog profil passe en page pleine : `.profile-dlg-overlay` perd le fond semi-transparent, `.profile-dlg` prend `min-height:100vh;border-radius:0`
- Le bouton `×` (`.profile-dlg-close`) est masqué ; le bouton `← Retour` (`.profile-dlg-back`) est affiché
- Dialog profil utilise CSS variables (`var(--bg)`, `var(--text)`, `var(--border)`, `var(--input-bg)`) — pas de couleurs inline hardcodées

## Sub-tabs — défilement horizontal et fade overflow sur mobile (≤ 667px)
- Les `.sub-tabs` passent en `flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none` à ≤667px
- Classes `.overflow-right` / `.overflow-left` ajoutées dynamiquement → `mask-image` gradient fade de 40px (même pattern que la tab bar principale)
- `_initSubTabsOverflow(bar)` — attache un listener `scroll` + calcule l'état initial (idempotent via `bar._subTabsOverflowInit`)
- `_scrollSubTabActive(bar)` — scrolle le `.sub-tab.active` en vue (`scrollIntoView nearest`)
- `_initAllSubTabs()` — initialise tous les `.sub-tabs` du panel actif ; appelé dans `switchTab()` (timeout 0)
- Appelé également dans : `switchMsgTab()`, `switchCoursTab()`, `switchVieScolaireTab()`, `switchVspTab()`, `switchFinancesTab()`, `buildNotesPeriodButtons()` / `updateNotesPeriodButtons()`
- `#notes-period-btns` utilise désormais la classe `.sub-tabs` (plus de styles inline)

## Profile bar — nom + classe sur mobile (≤ 667px) pour compte élève
- `onLoggedIn()` set `body.is-eleve` si `typeCompte === 'E'` et remplit `#user-class` avec le nom de classe
- `#user-class` est `display:none` par défaut ; affiché via `body.is-eleve #user-class { display:block !important }` à ≤667px
- `#user-name` tronqué (`text-overflow:ellipsis`) en font-size 13px sur mobile élève

## EDT — créneaux personnels
- **Compte élève seulement** (`_creneauxActifs()`) : jamais en vue enfant ni sur un compte parent. Bloc « Créneaux personnels » d'app.js, après `renderEdtGrid()`
- Ajout : toucher un espace libre (`edtSlotClick`, une heure, au quart d'heure) ou bouton `#edt-add-btn` « + ». Détail : Supprimer / Modifier / Fait. Ctrl+Entrée (Cmd+Entrée) enregistre le formulaire. Dialogs `.creneau-dlg` (style.css, variables de thème)
- Apparence `.edt-perso` : pointillés violets, crayon SVG (masqué ≤ 667px, titre sur plusieurs lignes), `.fait` : bordure et coche vertes en gras (`.creneau-coche`), jamais grisé même un jour passé. Chevauchement : côte à côte, via `_layoutEdtDay()`
- `renderEdtGrid(cours, monday, perso)` : la grille s'allonge jusqu'à l'heure de fin du dernier créneau **de la semaine affichée** (22h au plus, `_edtFinH` suit pour la ligne « heure actuelle ») ; samedi et dimanche n'apparaissent que s'ils portent un créneau. Les cours y sont rangés **par date**, pas par jour de semaine (la plage demandée à EcoleDirecte contient le dimanche précédent)
- `paintEdt()` réaffiche la grille à partir de `_edtView` (cours + lundi), sans refaire de requête ; `loadCreneaux()` est lancé par `runEdt()` sans être attendu
- Titre et note échappés (`_escCreneau`) : saisie libre
- Samedi ou dimanche, l'emploi du temps s'ouvre sur la semaine suivante (règle existante) : un créneau du week-end en cours se voit en revenant d'une semaine
- Tests : `test/creneaux.test.js`

## EDT — badge « cours modifié »
- Triangle orange SVG (`#f59e0b`, `!` noir) positionné en **bas à droite** de la case (`bottom:2px;right:2px`) — il était auparavant en haut à droite et amputait le nom de la matière
- La classe `.edt-has-modifie` ne pad plus toute la case : la gouttière de 27px n'est réservée que sur la ligne réellement recouverte — `.edt-event-detail`, ou `.edt-event-name:last-child` quand la case est trop courte (`hPx <= 28`) pour afficher une ligne de détail

## EDT — ligne « heure actuelle »
- `.edt-now-line` : trait rouge `#dc2626` (2px) + pastille à gauche via `::before`, `z-index:4` (au-dessus des cours `z-index:2`), `pointer-events:none`
- Rendue uniquement dans la colonne du jour en cours (`isToday`, donc jamais un jour férié) et hors jours de congés, et seulement si l'heure courante est dans la plage `EDT_START_H`–`EDT_END_H` (8h–18h)
- Constantes `EDT_START_H` / `EDT_END_H` / `EDT_SLOT_H` sorties au niveau module — `renderEdtGrid()` les réutilise via ses locales `START_H` / `END_H` / `SLOT_H`
- `_edtNowTop()` calcule la position en px ; `_startEdtNowTimer()` (appelé en fin de `renderEdtGrid`, idempotent) lance un `setInterval` d'1 min qui repositionne `#edt-now-line` via `_updateEdtNowLine()` et la supprime une fois 18h passées

## EDT — swipe horizontal
- `_initEdtSwipe()` attache un listener `touchstart`/`touchend` sur `#panel-edt` (idempotent via `el._edtSwipeInit`)
- Swipe gauche → semaine suivante (`edtNav(1)`) ; swipe droit → semaine précédente (`edtNav(-1)`)
- Seuil : 60 px ; annulé si geste plus vertical qu'horizontal

## EDT — cours simultanés (côte à côte)
- `_layoutEdtDay(list)` répartit en colonnes les cours d'une même journée qui se chevauchent (ex. séance photo pendant un cours de Physique-Chimie) — algorithme type Google Calendar : tri par début (durée décroissante à égalité), regroupement transitif des chevauchements, placement glouton dans la première colonne libre
- Retourne `[{ c, s, e, col, nCols }]` — `renderEdtGrid()` itère dessus au lieu de `byDay[i]` directement
- Positionnement : `left:calc(col*100/nCols% + 2px);width:calc(100/nCols% - 4px);right:auto` en style inline (surcharge le `left:2px;right:2px` de `.edt-event`) — un cours sans chevauchement garde donc exactement la largeur d'avant
- Les cours annulés chevauchant un cours actif restent masqués (traitement `_annulePar` fait **avant** le calcul des colonnes)

## Notes — graphique responsive (≤ 768px)
- `#notes-chart-wrap` passe en `flex-direction:column` sur mobile
- `#notes-legend` perd ses contraintes de largeur et passe en `flex-direction:row;flex-wrap:wrap` (légende horizontale au-dessus du graphique)

## Largeur onglets stable au bold
`.tab::before` avec `data-label` — empêche le saut de largeur lors du bold de l'onglet actif :
```css
.tab { display: inline-grid; }                                   /* texte : ligne 1, colonne 1 */
.tab::before { content: attr(data-label); grid-area: 2 / 1; height: 0; visibility: hidden; font-weight: 500; }
.tab-badge { grid-area: 1 / 2; }                                  /* pastille à droite du texte */
```
Ne pas revenir à un flex en colonne : la pastille `.tab-badge` passait alors **sous** le texte de l'onglet.
