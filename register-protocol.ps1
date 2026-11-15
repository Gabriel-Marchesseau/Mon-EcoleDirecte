# ============================================================
#  Mon EcoleDirecte - Bouton "Demarrer le serveur" de la page d'attente (Windows)
#
#  Une page web ne peut pas lancer un programme. Ce script inscrit donc le protocole
#  d'URL "mon-ecoledirecte-start://" dans le registre de l'utilisateur courant (HKCU, aucun
#  droit administrateur) : le bouton de la page d'attente (sw.js) ouvre
#  mon-ecoledirecte-start://start, Chrome demande confirmation, puis Windows execute
#  run.ps1 -SansNavigateur de CE dossier (proxy demarre sans fenetre, sans navigateur).
#
#  - La commande n'utilise JAMAIS %1 : l'adresse cliquee n'est transmise a rien, aucune
#    page web ne peut injecter quoi que ce soit. Au pire, une page demande le demarrage du
#    proxy, qui est idempotent (un proxy deja en marche n'est pas relance).
#  - A rejouer si le dossier de l'appli est deplace (la commande contient son chemin).
#  - Usage : .\register-protocol.ps1            (inscrit ou met a jour)
#            .\register-protocol.ps1 -Remove    (retire le protocole)
#  - -Key ne sert qu'aux tests (cle temporaire) ; limite a HKCU:\Software\Classes\.
# ============================================================

param(
    [string]$Key = "HKCU:\Software\Classes\mon-ecoledirecte-start",
    [switch]$Remove
)

$ErrorActionPreference = "Stop"
$DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$RUN = Join-Path $DIR "run.ps1"

# Garde-fou : ce script n'ecrit ni ne supprime jamais ailleurs que sous les classes de l'utilisateur.
if ($Key -notlike "HKCU:\Software\Classes\*") {
    Write-Host "[ERREUR] Cle refusee (hors HKCU:\Software\Classes\) : $Key" -ForegroundColor Red
    exit 1
}

if ($Remove) {
    if (Test-Path -LiteralPath $Key) {
        Remove-Item -LiteralPath $Key -Recurse -Force
        Write-Host "[OK] Protocole retire ($Key)" -ForegroundColor Green
    } else {
        Write-Host "[OK] Protocole deja absent ($Key)" -ForegroundColor Green
    }
    exit 0
}

if (-not (Test-Path -LiteralPath $RUN)) {
    Write-Host "[ERREUR] run.ps1 introuvable a cote de ce script : $RUN" -ForegroundColor Red
    exit 1
}

$powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
# -WindowStyle Hidden : pas de fenetre PowerShell (elle peut clignoter une fraction de seconde).
$command = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RUN`" -SansNavigateur"

try {
    New-Item -Path "$Key\shell\open\command" -Force | Out-Null
    Set-ItemProperty -LiteralPath $Key -Name "(default)" -Value "URL:Mon EcoleDirecte - demarrer le serveur"
    Set-ItemProperty -LiteralPath $Key -Name "URL Protocol" -Value ""
    Set-ItemProperty -LiteralPath "$Key\shell\open\command" -Name "(default)" -Value $command
} catch {
    Write-Host "[ERREUR] Ecriture du registre impossible : $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

Write-Host "[OK] Bouton de demarrage enregistre (mon-ecoledirecte-start://) pour $RUN" -ForegroundColor Green
exit 0
