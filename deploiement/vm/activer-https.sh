#!/usr/bin/env bash
# Obtient le certificat de https://ecole.<nom>.duckdns.org:3131 et demarre l'appli. Aucun port n'est
# ouvert sur Internet : Let's Encrypt verifie le nom par le DNS. Rejouable.
# Le nom et le jeton DuckDNS sont ceux deja enregistres par Mon MELCloud (son activer-https.sh).
# Usage, sur la VM : sudo bash /opt/mon-ecoledirecte/deploiement/vm/activer-https.sh
set -euo pipefail
APP=${MED_APP:-/opt/mon-ecoledirecte}
DUCKDNS_ENV=${MED_DUCKDNS_ENV:-/etc/mon-melcloud/duckdns.env}
DUCKDNS="$APP/deploiement/vm/duckdns.sh"
echec() { printf 'ERREUR : %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || echec "a lancer avec sudo"
[ -f "$DUCKDNS_ENV" ] || echec "nom DuckDNS absent : lancer d'abord activer-https.sh de Mon MELCloud"
nom=$(sed -n 's/^DUCKDNS_NOM=//p' "$DUCKDNS_ENV")
[[ "$nom" =~ ^[a-z0-9-]+$ ]] || echec "nom DuckDNS illisible dans $DUCKDNS_ENV"
hote="ecole.$nom.duckdns.org"
echo "L'appli aura l'adresse https://$hote:3131"
echo "Le certificat vient de Let's Encrypt. Conditions : https://letsencrypt.org/repository/"
read -rp "Les acceptes-tu ? (oui/non) : " accord
[ "$accord" = oui ] || echec "arret, rien n'est change"

DEBIAN_FRONTEND=noninteractive apt-get install -y -q certbot
echo "Demande du certificat (un peu plus d'une minute)..."
certbot certonly --non-interactive --agree-tos --register-unsafely-without-email \
  --cert-name mon-ecoledirecte -d "$hote" --key-type ecdsa \
  --keep-until-expiring --renew-with-new-domains \
  --manual --preferred-challenges dns \
  --manual-auth-hook "bash $DUCKDNS poser" --manual-cleanup-hook "bash $DUCKDNS retirer" \
  --deploy-hook "bash $DUCKDNS certificat"
# Deja obtenu lors d'un essai precedent : certbot ne relance pas le --deploy-hook.
RENEWED_LINEAGE=/etc/letsencrypt/live/mon-ecoledirecte bash "$DUCKDNS" certificat

bash "$APP/deploiement/vm/verifier.sh" || true
curl -fsS --retry 5 --retry-connrefused --max-time 10 --resolve "$hote:3131:127.0.0.1" \
  "https://$hote:3131/md5?s=x" >/dev/null || echec "https ne repond pas"
printf '\nPret. Sur le telephone, dans Chrome : https://%s:3131/installation\n' "$hote"
