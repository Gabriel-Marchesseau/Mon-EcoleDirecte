# Mon EcoleDirecte — Installation Android (Termux)

> Ce guide permet de faire tourner Mon EcoleDirecte en local sur une tablette ou un téléphone Android, sans PC.

---

## Ce dont vous avez besoin

- Une tablette ou un téléphone Android (Android 8 minimum)
- Google Chrome (pour installer l'application avec son icône)
- Une connexion Wi-Fi (pour le téléchargement initial)

---

## Étape 1 — Installer Termux

Termux est un terminal Linux pour Android qui permet de faire tourner Node.js.  
Termux:API permet à Android de garder le proxy en vie quand Termux est en arrière-plan.

**Via F-Droid** *(recommandé — les deux apps sont disponibles)*

F-Droid est un store alternatif qui propose les versions à jour de Termux.

1. Ouvrez [f-droid.org](https://f-droid.org) dans votre navigateur et téléchargez l'APK F-Droid
2. Android va vous demander d'autoriser l'installation → acceptez
3. Installez F-Droid, ouvrez-le, puis installez **Termux** et **Termux:API**

**Via le Play Store** *(alternative si F-Droid pose problème)*

Recherchez **Termux** sur le Play Store et installez-le.

> Note : Termux:API n'est pas disponible sur le Play Store, mais l'application reste utilisable normalement.

---

## Étape 2 — Préparer Termux

Ouvrez Termux et tapez ces commandes une par une :

```bash
pkg update && pkg upgrade
```
*(Répondez `y` si on vous demande de confirmer les mises à jour)*

```bash
pkg install nodejs git
```

Vérifiez que Node.js est bien installé :

```bash
node --version
```
Vous devriez voir quelque chose comme `v25.x.x`.

---

## Étape 3 — Télécharger l'application

```bash
git clone https://github.com/Gabriel-Marchesseau/Mon-EcoleDirecte.git
cd Mon-EcoleDirecte
```

---

## Étape 4 — Installer l'application

```bash
bash install.sh
```

L'installeur va :
- Vérifier les fichiers nécessaires
- Installer les dépendances Node.js
- Générer les certificats (utilisés uniquement par le proxy côté serveur)
- Configurer le démarrage du proxy à l'ouverture de Termux (étape 6)
- Démarrer le proxy puis ouvrir **Chrome** sur la page de fin d'installation (`http://localhost:3131/installation`), qui liste les réglages restants

---

## Étape 5 — Ajouter l'icône sur l'écran d'accueil

Installée comme PWA, l'application s'ouvre dans sa propre fenêtre, réutilisée à chaque fois, depuis une icône sur l'écran d'accueil.

À la fin de l'étape 4, Chrome affiche la page de fin d'installation (sinon ouvrez `http://localhost:3131/installation` dans **Chrome**) :
- **Bouton « Installer l'application PWA et ajouter un raccourci »** (affiché quand Chrome le permet) : confirmez dans la fenêtre de Chrome, où vous pouvez aussi modifier le nom du raccourci
- **Sinon**, menu **⋮** → **Installer et créer un raccourci** → choisissez la **première option** (« Installer »)
- N'utilisez **pas** l'option **« Créer un raccourci »** : ce raccourci s'ouvre dans un onglet de Chrome, pas dans la fenêtre de l'application
- Si Chrome indique **« Cette appli est déjà installée »** alors que l'icône a disparu de l'écran d'accueil (supprimer l'icône ne désinstalle pas toujours l'application) : Paramètres Android → **Applis** → **Mon EcoleDirecte** → **Désinstaller**, puis recommencez. Les données (session, réglages) sont conservées par Chrome

---

## Étape 6 — Démarrer le proxy à l'ouverture de Termux

Quand vous ouvrez Termux, le proxy se lance tout seul (s'il ne tourne pas déjà). Combiné à l'icône installée à l'étape 5, cela donne un usage très simple, sans application supplémentaire. *(Termux:Boot n'est pas installable sur tous les téléphones et les applications d'automatisation sont fragiles ; ce mécanisme simple repose sur `~/.bashrc`.)*

1. Lancez (ou relancez) l'installeur : `bash install.sh`. Il crée le script `~/.termux/mon-ecoledirecte-boot.sh` et ajoute lui-même un bloc `# >>> mon-ecoledirecte >>>` dans `~/.bashrc` — rien à modifier à la main
2. Réglages Android → Apps → **Termux** → Batterie → **Sans restriction** — sinon Android peut arrêter le proxy en arrière-plan

**Au quotidien**, ouvrez simplement l'icône **Mon EcoleDirecte** (la PWA de l'étape 5) :
- si le proxy tourne, l'application s'ouvre normalement ;
- sinon (par exemple après un redémarrage du téléphone), une page **« Démarrage de Mon EcoleDirecte… »** s'affiche. Au bout de quelques secondes, un bouton **« Démarrer le serveur (ouvre Termux) »** apparaît : appuyez dessus (si le Play Store s'affiche, appuyez sur **« Ouvrir »**), puis revenez dans la PWA. Termux démarre le proxy et la page se recharge toute seule.

Le script laisse une notification Termux permanente (c'est ce qui garde le proxy en vie). Pour arrêter le proxy : `bash run.sh stop`.

Détails utiles :
- le bloc `~/.bashrc` ne lance le script qu'**une seule fois par session**, même si `~/.bashrc` est lu plusieurs fois à la connexion (Termux le lit déjà pour un shell de connexion, et un `~/.bash_profile` qui le lit aussi le ferait lire deux fois) ;
- si plusieurs `run.sh` se lancent en même temps, un verrou n'en laisse démarrer qu'un ; le fichier PID est écrit par le proxy lui-même, une fois le port obtenu, et **il le recrée tout seul (vérification toutes les 30 s) s'il disparaît** — constaté : le dossier temporaire de Termux est vidé à la réouverture d'une session alors que le proxy tourne encore (cause non établie) ;
- `bash run.sh stop` arrête aussi un proxy dont le fichier PID est perdu ou périmé (il lui demande de s'arrêter lui-même) — ce repli reste utile dans les ~30 s qui suivent la disparition du fichier, avant que le proxy ne le recrée ;
- `bash run.sh --no-open` démarre le proxy **sans copier l'adresse dans le presse-papier** : c'est ce qu'utilise le démarrage automatique (le lancement manuel `bash run.sh` copie l'adresse).

> Une page web ne peut pas ouvrir Termux automatiquement (Chrome bloque ce genre de lien sans geste de votre part) : l'appui sur le bouton est donc nécessaire. Pour un démarrage sans aucune action au démarrage du téléphone, il faut une application tierce qui ouvre Termux (Termux:Boot ou une application d'automatisation) — le bloc `~/.bashrc` fonctionne avec n'importe laquelle.

---

## Utilisation quotidienne

Appuyez sur l'icône **Mon EcoleDirecte** sur votre écran d'accueil.  
Si le proxy ne tourne pas, la page d'attente propose d'ouvrir Termux (étape 6) ; sinon l'application s'ouvre directement.

Pour arrêter le proxy (depuis Termux) :
```bash
cd Mon-EcoleDirecte && bash run.sh stop
```

> L'application utilise HTTP en local — c'est normal et sécurisé : toutes les communications avec EcoleDirecte restent chiffrées en HTTPS côté serveur.

---

## Mise à jour de l'application

```bash
cd Mon-EcoleDirecte
git pull
```

Aucune réinstallation nécessaire — redémarrez simplement le proxy.

---

## En cas de problème

**Le proxy ne démarre pas**
```bash
cat proxy.log
```
Le fichier `proxy.log` contient les détails de l'erreur.

**npm install échoue**
```bash
pkg install python make
npm install
```

**Node.js introuvable**
```bash
pkg install nodejs
```
