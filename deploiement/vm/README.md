# Mon EcoleDirecte sur la VM de la Freebox Ultra (essai)

Un seul serveur pour toute la famille, en PWA sur `https://ecole.<nom>.duckdns.org:3131`, dans la même VM
que **Mon MELCloud**. Aucun port n'est ouvert vers Internet : l'adresse ne marche que sur le Wi-Fi de la
maison ou par le VPN WireGuard de la Freebox. Les installations des téléphones et des PC ne changent pas.

Chacun se connecte à son compte depuis son navigateur, qui garde sa session. **Aucun identifiant
n'est enregistré sur la VM** ; ils ne font qu'y passer, d'où l'absence de version `http://`. La seule donnée qu'elle
garde : les **créneaux personnels** que les élèves ajoutent à leur emploi du temps, dans
`/var/lib/mon-ecoledirecte/creneaux-<élève>.json`. Ils survivent aux mises à jour ; aucune sauvegarde n'en est faite.
Au même endroit, les abonnements aux **notifications** (`push-abonnements.json`), les clés du serveur
(`push-cles.json`) et, pour les personnes qui demandent à être prévenues des messages, notes, devoirs ou cours, leurs identifiants
EcoleDirecte chiffrés (`coffre.json`). La clé, `/etc/mon-ecoledirecte/coffre.key`, est créée par
`installer.sh`. **Qui copie le disque de la VM a les deux** : le garder hors de portée des partages.
La VM doit pouvoir joindre en HTTPS le service de notification du navigateur (`fcm.googleapis.com` pour
Chrome) ; rien à ouvrir dans le pare-feu.

| Fichier | Rôle |
|---|---|
| `deployer.ps1` | depuis le PC : envoie le dernier commit sur la VM et y lance `installer.sh` |
| `installer.sh` | compte `ecoledirecte`, fichiers, service (rejouable) ; remet l'ancienne version si la nouvelle ne démarre pas |
| `activer-https.sh` | certificat Let's Encrypt et son renouvellement (rejouable) |
| `duckdns.sh` | appels à DuckDNS et pose du certificat ; appelé par `certbot` |
| `verifier.sh` | contrôle rapide, sans rien modifier |

**Fourni par Mon MELCloud** (son dossier `deploiement/vm/`) : la VM, SSH, `/opt/node`, le pare-feu, le nom et
le jeton DuckDNS (`/etc/mon-melcloud/duckdns.env`). Ne pas le retirer de la VM sans reprendre ces éléments.

## 1. Pare-feu (une fois)

Le port 3131 est ouvert par `deploiement/vm/nftables.conf` **de Mon MELCloud**, qui remplace tout le pare-feu à
chaque déploiement. Pour l'appliquer sans redéployer ni redémarrer MELCloud, depuis le dossier `Mon-melcloud` :

```powershell
scp -i "$HOME\.ssh\id_ed25519_appareils" deploiement\vm\nftables.conf martial@192.168.1.38:nftables.conf
```

```powershell
ssh -i "$HOME\.ssh\id_ed25519_appareils" martial@192.168.1.38 "sudo nft -c -f nftables.conf && sudo install -m 755 nftables.conf /etc/nftables.conf && sudo systemctl restart nftables; rm -f nftables.conf"
```

## 2. Installer ou mettre à jour (depuis le PC)

Committer, puis :

```powershell
.\deploiement\vm\deployer.ps1
```

Le script refuse de partir s'il reste des modifications non committées, et vérifie à la fin que la VM répond
avec la bonne version. `-Adresse <ip>` pour une autre adresse (192.168.1.38 par défaut).

## 3. HTTPS (la première fois)

Depuis le PC, puis répondre à la question :

```powershell
ssh -t -i "$HOME\.ssh\id_ed25519_appareils" martial@192.168.1.38 sudo bash /opt/mon-ecoledirecte/deploiement/vm/activer-https.sh
```

Puis, sur chaque téléphone, dans Chrome : `https://ecole.<nom>.duckdns.org:3131/installation`. Ne pas oublier
`:3131` : sans lui, c'est Mon MELCloud qui répond, avec une erreur de certificat.

C'est une nouvelle adresse pour le navigateur : se reconnecter et refaire ses réglages.

## 4. Suivre

```bash
sudo bash /opt/mon-ecoledirecte/deploiement/vm/verifier.sh   # état, mémoire, certificat
journalctl -u mon-ecoledirecte -n 50                         # journal
sudo systemctl restart mon-ecoledirecte                      # les navigateurs gardent leur session
```

Le certificat se renouvelle seul (`certbot.timer`). Une mise à jour de Node.js par Mon MELCloud n'est prise en
compte ici qu'au redémarrage du service : depuis le 2026-12-21, l'`installer.sh` de Mon MELCloud le fait
lui-même quand Node.js change. La veille de la VM (Mon MELCloud, `deploiement/vm/README.md` § 4 bis)
prévient aussi par ntfy si ce service ne tourne plus ou si son certificat n'est plus renouvelé.

## 5. Tout défaire (sans toucher à Mon MELCloud)

```bash
sudo systemctl disable --now mon-ecoledirecte
sudo certbot delete --cert-name mon-ecoledirecte
sudo rm -rf /opt/mon-ecoledirecte /opt/mon-ecoledirecte.ancien /etc/mon-ecoledirecte /etc/systemd/system/mon-ecoledirecte.service
sudo systemctl daemon-reload
sudo rm -rf /var/lib/mon-ecoledirecte   # créneaux, abonnements et identifiants gardés : perdus
sudo userdel ecoledirecte
```

Puis retirer 3131 de `nftables.conf` dans Mon MELCloud.
