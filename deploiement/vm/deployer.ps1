# Envoie le dernier commit de la branche en cours sur la VM de la Freebox et y lance installer.sh.
# Usage, depuis le PC :  .\deploiement\vm\deployer.ps1
#   -Adresse  adresse de la VM
param(
    [string]$Adresse = '192.168.1.38'
)
$ErrorActionPreference = 'Stop'
$racine = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$cle = Join-Path $HOME '.ssh\id_ed25519_appareils'

function Stop-Deploiement([string]$Message) {
    Write-Host "ERREUR : $Message" -ForegroundColor Red
    exit 1
}
# curl.exe -k : le certificat porte le nom DuckDNS, pas l'adresse. Simple lecture du numero de version.
function Get-VersionVM {
    $page = (curl.exe -sk --max-time 5 "https://${Adresse}:3131/") -join "`n"
    if ($page -match 'data-version="([0-9.]+)"') { $Matches[1] } else { $null }
}

# Seul ce qui est committe part : un oubli passerait inapercu.
$reste = git -C $racine status --porcelain
if ($LASTEXITCODE -ne 0) { Stop-Deploiement "git ne repond pas dans $racine" }
if ($reste) {
    $reste | ForEach-Object { Write-Host "  $_" }
    Stop-Deploiement 'modifications non committees, rien n''est envoye.'
}
$nouvelle = ((git -C $racine show HEAD:package.json) -join "`n" | ConvertFrom-Json).version
$avant = Get-VersionVM
Write-Host "VM $Adresse : $(if ($avant) { $avant } else { 'serveur arrete ou absent' }) -> $nouvelle ($(git -C $racine log -1 --format='%h %s'))"
if ($avant -eq $nouvelle) {
    Write-Host 'Meme numero de version : le controle final ne prouvera pas que le code a change.' -ForegroundColor Yellow
}

$archive = Join-Path ([IO.Path]::GetTempPath()) 'mon-ecoledirecte.tar.gz'
try {
    git -C $racine archive --format=tar.gz -o $archive HEAD
    if ($LASTEXITCODE -ne 0) { Stop-Deploiement 'archive impossible' }
    scp -q -o ConnectTimeout=10 -i $cle $archive "martial@${Adresse}:"
    if ($LASTEXITCODE -ne 0) { Stop-Deploiement 'copie impossible : VM allumee ? cle chargee (ssh-add -l) ?' }

    # Pas de guillemets doubles ici : Windows PowerShell 5.1 les perd en appelant ssh.
    $commande = 'rm -rf src-ecole; mkdir src-ecole && tar xzf mon-ecoledirecte.tar.gz -C src-ecole && ' +
        'sudo bash src-ecole/deploiement/vm/installer.sh; code=$?; rm -rf src-ecole mon-ecoledirecte.tar.gz; exit $code'
    ssh -o ConnectTimeout=10 -i $cle "martial@$Adresse" $commande
    $code = $LASTEXITCODE
} finally {
    Remove-Item -LiteralPath $archive -ErrorAction SilentlyContinue
}

Write-Host ''
if ($code -eq 3) {
    Write-Host 'Installe, pas encore demarre : lancer activer-https.sh (README.md, etape 3).' -ForegroundColor Yellow
    exit 3
}
$apres = Get-VersionVM
if ($apres -ne $nouvelle) {
    Stop-Deploiement "la VM repond avec la version '$apres' au lieu de '$nouvelle' (voir ci-dessus ; pare-feu ?)."
}
if ($code -eq 2) {
    Write-Host "Version $apres en route, mais EcoleDirecte est injoignable : panne chez eux ou d'Internet ?" -ForegroundColor Yellow
} elseif ($code -ne 0) {
    Stop-Deploiement "installer.sh a echoue (code $code), version $apres en route."
} else {
    Write-Host "Version $apres en route sur le port 3131 de $Adresse" -ForegroundColor Green
}
exit $code
