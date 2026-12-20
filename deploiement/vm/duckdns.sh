#!/usr/bin/env bash
# Appels a DuckDNS et mise en place du certificat. Lance par certbot, a la demande et a chaque
# renouvellement (root) : ne pas le renommer ni le deplacer sans relancer activer-https.sh.
# Usage : duckdns.sh poser | retirer | certificat
set -euo pipefail
CONF=${MED_CONF:-/etc/mon-ecoledirecte}
# Nom et jeton deja enregistres pour Mon MELCloud : un seul nom sert a toutes les applis de la VM.
DUCKDNS_ENV=${MED_DUCKDNS_ENV:-/etc/mon-melcloud/duckdns.env}

appeler() { # $1 : parametres. L'adresse passe par l'entree standard : le jeton n'est pas visible dans ps.
  local reponse
  # shellcheck disable=SC1090
  . "$DUCKDNS_ENV"
  reponse=$(printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&%s"\n' \
    "$DUCKDNS_NOM" "$DUCKDNS_JETON" "$1" | curl -fsS --retry 3 --max-time 30 -K -) || return 1
  [ "$reponse" = OK ] || { echo "DuckDNS a refuse la demande : nom ou jeton incorrect ?" >&2; return 1; }
}

case "${1:-}" in
  # Let's Encrypt lit cette valeur dans le DNS : laisser aux serveurs de DuckDNS le temps de la publier.
  poser) appeler "txt=$CERTBOT_VALIDATION"; sleep "${MED_ATTENTE_DNS:-60}" ;;
  retirer) appeler "txt=x&clear=true" ;;
  certificat)
    install -d -o root -g ecoledirecte -m 750 "$CONF/tls"
    install -o root -g ecoledirecte -m 640 "$RENEWED_LINEAGE/fullchain.pem" "$RENEWED_LINEAGE/privkey.pem" "$CONF/tls/"
    systemctl restart mon-ecoledirecte # les navigateurs gardent leur session
    ;;
  *) echo "Usage : duckdns.sh poser | retirer | certificat" >&2; exit 1 ;;
esac
