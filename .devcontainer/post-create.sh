#!/usr/bin/env bash
# Prepara il Dev Container al primo avvio (devcontainer.json → postCreateCommand): dopo, ./mvnw e npm sono pronti.
# Si può rilanciare quando vuoi, dalla radice del progetto: bash .devcontainer/post-create.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# I volumi (docker-compose.yml) nascono di proprietà di root: li diamo all'utente del container.
sudo chown vscode:vscode /home/vscode/.m2 /var/lib/wallettracker-dev

echo "==> Backend: dipendenze di Maven"
(cd backend && ./mvnw -B -q dependency:go-offline)

echo "==> Frontend: dipendenze di npm (le versioni esatte di package-lock.json)"
(cd frontend && npm ci --no-audit --no-fund)

# Angular CLI anche come comando "ng", della stessa versione scritta in package.json (npm start usa comunque quella
# del progetto, in node_modules).
versione_cli=$(node -p "require('./frontend/package.json').devDependencies['@angular/cli']")
echo "==> Angular CLI ${versione_cli}"
npm install -g --no-audit --no-fund "@angular/cli@${versione_cli}"
# Al primo "npm start" Angular chiederebbe se attivare il completamento dei comandi con TAB: la domanda la diamo per fatta.
ng config --global cli.completion.prompted true

echo
echo "Pronto. Backend: cd backend && ./mvnw spring-boot:run   Dashboard: cd frontend && npm start"
if [ -s /opt/wallettracker-dev-banca/banca.env ] && [ -s /opt/wallettracker-dev-banca/enable-banking.pem ]; then
  echo "Enable Banking: credenziali trovate (~/.config/wallettracker-dev). Sincronizzazione automatica spenta: usa \"Aggiorna ora\"."
else
  echo "Enable Banking: nessuna credenziale in ~/.config/wallettracker-dev. L'app funziona, senza collegare banche"
  echo "(docs/sviluppo-dev-container.md, parte C)."
fi
