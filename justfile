set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

# Merge develop into main (pushes, returns to develop; branches are kept), then build and upload changed files
# in dist/ to FTPS_REMOTE_DIR over FTPS (https://gdm.tik-choco.com/worlds/). Flags: --dry --verify --full --prune --verbose
[windows]
deploy *args:
    if ((git rev-parse --abbrev-ref HEAD) -ne 'develop') { Write-Error 'run deploy from the develop branch'; exit 1 }
    if (git status --porcelain) { Write-Error 'commit your changes first (guru s)'; exit 1 }
    guru merge main; if ($LASTEXITCODE) { exit $LASTEXITCODE }
    if ((git rev-parse --abbrev-ref HEAD) -ne 'develop') { Write-Error 'expected to be back on develop after merge'; exit 1 }
    node scripts/ftps-upload.mjs --build {{args}}

# Linux/macOS: check settings, build and verify develop before merging and uploading over FTPS.
# With --dry, build and preview file changes without merging or uploading.
[unix]
[positional-arguments]
deploy *args: _deploy-node
    node scripts/ftps-upload.mjs --deploy "$@"

# Check Linux/macOS deployment prerequisites and FTPS settings locally.
[unix]
deploy-check: _deploy-node
    @node scripts/ftps-upload.mjs --check
    @command -v guru >/dev/null || { echo 'guru is required for a full deploy; install it or add it to PATH' >&2; exit 1; }

[unix]
_deploy-node:
    @command -v node >/dev/null || { echo 'Node.js 22.12 or newer is required; install it or add it to PATH' >&2; exit 1; }

# Store the FTPS password locally (Windows DPAPI or shared Linux/macOS credentials).
ftps-login:
    node scripts/ftps-upload.mjs --login
