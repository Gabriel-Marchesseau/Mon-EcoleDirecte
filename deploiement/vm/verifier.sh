#!/usr/bin/env bash
# Controle rapide : service en route, EcoleDirecte joignable, certificat. Ne modifie rien.
# Code de sortie : 1 si le serveur ne repond pas, 2 s'il repond mais qu'EcoleDirecte est injoignable.
set -uo pipefail
URL=https://127.0.0.1:3131
# -k : le certificat porte le nom DuckDNS, pas 127.0.0.1 ; sa validite est controlee plus bas.
EMPREINTE=1252ce60 # debut du md5 de « mon-ecoledirecte », calcule par proxy.js

repond() { grep -q "\"$EMPREINTE" <<< "$(curl -fsk --max-time 2 "$URL/md5?s=mon-ecoledirecte")"; }
for _ in $(seq 1 15); do repond && break; sleep 1; done
if ! repond; then
  echo "Le serveur ne repond pas. Dernieres lignes du journal :" >&2
  journalctl -u mon-ecoledirecte -n 15 --no-pager >&2
  exit 1
fi
version=$(curl -fsk --max-time 5 "$URL/" | sed -n 's/.*data-version="\([0-9.]*\)".*/\1/p')
echo "Serveur en route : version ${version:-inconnue}"
relances=$(systemctl show mon-ecoledirecte -p NRestarts --value)
memoire=$(systemctl show mon-ecoledirecte -p MemoryCurrent --value)
[[ "$memoire" =~ ^[0-9]+$ ]] && memoire="$((memoire / 1048576)) Mo"
echo "Memoire : $memoire, relances depuis le demarrage : $relances"

code=0
# Comme l'ecran de connexion : un jeton GTK recu prouve qu'EcoleDirecte repond. Aucun identifiant envoye.
entetes=$(curl -sk --max-time 40 -D - -o /dev/null "$URL/v3/login.awp?gtk=1&v=4")
if grep -qi '^x-gtk-value: *[^[:space:]]' <<< "$entetes"; then
  echo "EcoleDirecte joignable"
else
  echo "EcoleDirecte injoignable : panne chez eux ou d'Internet ?" >&2
  code=2
fi

# Certificat renouvele 30 jours avant son expiration : a moins de 14 jours, quelque chose est casse.
certificat=$(openssl s_client -connect 127.0.0.1:3131 </dev/null 2>/dev/null | openssl x509 2>/dev/null)
if ! openssl x509 -noout -checkend 1209600 <<< "$certificat" >/dev/null 2>&1; then
  echo "ATTENTION : certificat expire ou expirant sous 14 jours. Voir journalctl -u certbot" >&2
else
  echo "Certificat valable jusqu'au $(date -d "$(openssl x509 -noout -enddate <<< "$certificat" | cut -d= -f2)" +%d/%m/%Y)"
fi
exit $code
