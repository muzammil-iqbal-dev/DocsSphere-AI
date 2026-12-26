$ErrorActionPreference = "Stop"

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host " DocSphereAI - One-Command Dependency Setup" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# 1. Verify Node.js & npm
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js / npm not found. Install Node.js LTS from https://nodejs.org/" -ForegroundColor Red
  exit 1
}
Write-Host "[OK] Node $(node -v) | npm $(npm -v)" -ForegroundColor Green

# 2. Verify Flutter
if (-not (Get-Command flutter -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Flutter SDK not found in PATH. Install Flutter from https://docs.flutter.dev/get-started/install/windows" -ForegroundColor Red
  exit 1
}
Write-Host "[OK] Flutter detected" -ForegroundColor Green

# 3. Install Backend npm dependencies
Write-Host "`n[1/3] Installing backend Node.js dependencies (backend/package.json)..." -ForegroundColor Yellow
Push-Location (Join-Path $root "backend")
npm install
if ($LASTEXITCODE -ne 0) {
  Pop-Location
  Write-Host "[ERROR] backend npm install failed." -ForegroundColor Red
  exit $LASTEXITCODE
}
Pop-Location
Write-Host "[OK] Backend dependencies installed." -ForegroundColor Green

# 4. Install Flutter dependencies
Write-Host "`n[2/3] Installing Flutter packages (pubspec.yaml)..." -ForegroundColor Yellow
flutter pub get
if ($LASTEXITCODE -ne 0) {
  Write-Host "[ERROR] flutter pub get failed." -ForegroundColor Red
  exit $LASTEXITCODE
}
Write-Host "[OK] Flutter packages installed." -ForegroundColor Green

# 5. Prepare backend/.env if missing
Write-Host "`n[3/3] Checking environment & optional tools..." -ForegroundColor Yellow
$envFile = Join-Path $root "backend\.env"
$envExample = Join-Path $root "backend\.env.example"
if (-not (Test-Path $envFile) -and (Test-Path $envExample)) {
  Copy-Item $envExample $envFile
  Write-Host "[INFO] Created backend/.env from backend/.env.example - fill in MONGODB_URI, JWT_SECRET, and GEMINI_API_KEY." -ForegroundColor Yellow
} elseif (Test-Path $envFile) {
  Write-Host "[OK] backend/.env already exists." -ForegroundColor Green
}

# 6. Check LibreOffice (optional, needed for PPTX/DOCX/XLSX visual page previews)
$loPaths = @(
  $env:LIBREOFFICE_PATH,
  "C:\Program Files\LibreOffice\program\soffice.exe",
  "C:\Program Files (x86)\LibreOffice\program\soffice.exe"
) | Where-Object { $_ -and (Test-Path $_) }

if ($loPaths -or (Get-Command soffice -ErrorAction SilentlyContinue)) {
  Write-Host "[OK] LibreOffice detected (Office slide/page previews enabled)." -ForegroundColor Green
} else {
  Write-Host "[WARN] LibreOffice not found. PDF/Image previews work; install LibreOffice from https://www.libreoffice.org/download/ for PPTX/DOCX previews." -ForegroundColor Yellow
}

Write-Host "`n==========================================" -ForegroundColor Cyan
Write-Host " Setup Complete! Run the app:" -ForegroundColor Green
Write-Host "   Terminal 1: cd backend; node src/server.js"
Write-Host "   Terminal 2: flutter run -d chrome   (or -d windows)"
Write-Host "==========================================" -ForegroundColor Cyan
