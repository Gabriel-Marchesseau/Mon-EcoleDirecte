#!/usr/bin/env bash
# Installe ou met a jour Mon EcoleDirecte sur la VM de la Freebox, deja preparee par Mon MELCloud
# (Node.js, pare-feu, SSH, mises a jour de Debian, nom DuckDNS). Rejouable. Ne touche pas a MELCloud.
# Lance par deployer.ps1 depuis le PC, ou a la main depuis l'archive extraite sur la VM :
#   sudo bash deploiement/vm/installer.sh
# Si la nouvelle version ne demarre pas, l'ancienne est remise.
# Code de sortie : 3 si le certificat manque encore, sinon cf. verifier.sh.
set -euo pipefail

APP=/opt/mon-ecoledirecte
CONF=/etc/mon-ecoledirecte
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SRC=$(cd "$HERE/../.." && pwd)

etape() { printf '\n== %s\n' "$*"; }
echec() { printf 'ERREUR : %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || echec "a lancer avec sudo"
[ "$SRC" != "$APP" ] || echec "a lancer depuis l'archive extraite, pas depuis $APP"
[ -f "$SRC/proxy.js" ] || echec "proxy.js introuvable dans $SRC"
[ -x /opt/node/bin/node ] || echec "Node.js absent : installer d'abord Mon MELCloud, qui prepare la VM"
/opt/node/bin/node --check "$SRC/proxy.js" || echec "proxy.js illisible par $(/opt/node/bin/node --version)"
grep -q '\b3131\b' <<< "$(nft list ruleset)" ||
  echo "ATTENTION : le pare-feu ne laisse pas passer le port 3131 (cf. README.md, « Pare-feu »)." >&2

etape "Compte et fichiers"
id ecoledirecte >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin ecoledirecte
install -d -m 755 "$CONF"
# Cle des identifiants gardes pour les notifications de messages. Jamais remplacee : ils seraient perdus.
[ -s "$CONF/coffre.key" ] || (umask 077; head -c 32 /dev/urandom > "$CONF/coffre.key")
rm -rf "$APP.nouveau"
cp -r "$SRC" "$APP.nouveau"
chown -R root:root "$APP.nouveau"
chmod -R u=rwX,go=rX "$APP.nouveau"

etape "Service"
installer_unite() { # $1 : dossier deploiement/vm de la version voulue
  install -m 644 "$1/mon-ecoledirecte.service" /etc/systemd/system/mon-ecoledirecte.service
  systemctl daemon-reload
}
installer_unite "$HERE"
systemctl stop mon-ecoledirecte 2>/dev/null || true
rm -rf "$APP.ancien"
[ ! -d "$APP" ] || mv "$APP" "$APP.ancien"
mv "$APP.nouveau" "$APP"
systemctl enable -q mon-ecoledirecte

if [ ! -f "$CONF/tls/fullchain.pem" ]; then
  printf '\nInstalle. Il reste a obtenir le certificat, sur la VM :\n  sudo bash %s/deploiement/vm/activer-https.sh\n' "$APP"
  exit 3
fi
code=0
systemctl start mon-ecoledirecte || code=1
[ "$code" = 1 ] || bash "$APP/deploiement/vm/verifier.sh" || code=$?

# EcoleDirecte injoignable (code 2) : panne chez eux ou d'Internet, l'ancienne version n'y changerait rien.
if [ "$code" = 1 ] && [ -d "$APP.ancien" ]; then
  etape "La nouvelle version ne demarre pas : retour a l'ancienne"
  systemctl stop mon-ecoledirecte || true
  rm -rf "$APP"
  mv "$APP.ancien" "$APP"
  installer_unite "$APP/deploiement/vm"
  systemctl start mon-ecoledirecte || true
  bash "$APP/deploiement/vm/verifier.sh" || true
fi
exit "$code"
