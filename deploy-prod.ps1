# Deploys the Partzit PRODUCTION site (real customers, real money) to Google Cloud Run (Mumbai).
#
# Run from the project folder:   .\deploy-prod.ps1 -Project YOUR-PROD-PROJECT-ID
#
# - Reads server\.env.production (never server\.env, which is the test site).
# - Stores the keys in Google Secret Manager of the PRODUCTION project. Keys are never printed.
# - Demo mode and test payments are OFF. Demo logins and demo data are not created.
# - Asks you to type PRODUCTION before it changes anything.
# The test site is deployed with .\deploy-test.ps1 and is not touched by this script.

param(
  [Parameter(Mandatory = $true)][string]$Project,
  [string]$Account = "harsivautotechpvt@gmail.com",
  [string]$Region = "asia-south1",
  [string]$Service = "partzit",
  [string]$TestProject = "partpilot-test-5170"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

if ($Project -eq $TestProject) { throw "$Project is the TEST project. Use the production project id." }

function Invoke-Gcloud {
  # Runs gcloud for the production project and account; stops the script if it fails.
  $global:LASTEXITCODE = 0
  & gcloud @args --project=$Project --account=$Account --quiet
  if ($LASTEXITCODE -ne 0) { throw "gcloud $($args[0]) $($args[1]) failed (exit $LASTEXITCODE)" }
}

function Test-Secret([string]$name) {
  $ErrorActionPreference = "Continue"
  & gcloud secrets describe $name --project=$Project --account=$Account --format="value(name)" 2>$null | Out-Null
  return ($LASTEXITCODE -eq 0)
}

function Set-Secret([string]$name, [string]$value) {
  # Write the value to a temporary file (no trailing newline), hand it to Secret Manager, delete the file.
  $tmp = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($tmp, $value, (New-Object Text.UTF8Encoding $false))
    if (Test-Secret $name) {
      Invoke-Gcloud secrets versions add $name "--data-file=$tmp" | Out-Null
    } else {
      Invoke-Gcloud secrets create $name "--data-file=$tmp" --replication-policy=automatic | Out-Null
    }
  } finally {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  }
  Write-Host "  saved secret $name"
}

function Read-EnvFile([string]$path) {
  $map = @{}
  foreach ($line in Get-Content $path) {
    $t = $line.Trim()
    if ($t -eq "" -or $t.StartsWith("#") -or -not $t.Contains("=")) { continue }
    $i = $t.IndexOf("=")
    $map[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
  }
  return $map
}

# ---- 1. Read server\.env.production and check it ---------------------------------------------
$envFile = Join-Path $root "server\.env.production"
if (-not (Test-Path $envFile)) { throw "server\.env.production not found. Copy server\.env.production.example and fill it." }
$cfg = Read-EnvFile $envFile

$dbUrl = $cfg["DATABASE_URL"]
$supabaseUrl = ($cfg["SUPABASE_URL"] -replace "/+$", "")
$supabaseKey = $cfg["SUPABASE_SECRET_KEY"]
$bucket = $cfg["PARTPILOT_MEDIA_BUCKET"]; if (-not $bucket) { $bucket = "media" }
if (-not $dbUrl -or $dbUrl -match "localhost|127\.0\.0\.1") { throw "DATABASE_URL in server\.env.production must be the production Supabase address" }
if ($dbUrl -match "\[YOUR-PASSWORD\]") { throw "DATABASE_URL still has [YOUR-PASSWORD]: put the database password there" }
if (-not $supabaseUrl -or -not $supabaseKey) { throw "SUPABASE_URL and SUPABASE_SECRET_KEY must be set in server\.env.production" }

# Never point production at the test database.
$testFile = Join-Path $root "server\.env"
if (Test-Path $testFile) {
  $test = Read-EnvFile $testFile
  if ($test["DATABASE_URL"] -and $test["DATABASE_URL"] -eq $dbUrl) { throw "DATABASE_URL is the same as the TEST database. Use the new production database." }
  if ($test["SUPABASE_URL"] -and ($test["SUPABASE_URL"] -replace "/+$", "") -eq $supabaseUrl) { throw "SUPABASE_URL is the same as the TEST project. Use the new production project." }
}
if ($dbUrl -notmatch "ap-south-1") { Write-Host "  Note: the database is not in Mumbai (ap-south-1); the site will be slower" -ForegroundColor Yellow }

$rzpKeyId = $cfg["RAZORPAY_KEY_ID"]
$rzpKeySecret = $cfg["RAZORPAY_KEY_SECRET"]
$rzpWebhookSecret = $cfg["RAZORPAY_WEBHOOK_SECRET"]
if ($rzpKeyId -and $rzpKeyId -notlike "rzp_live_*") { throw "RAZORPAY_KEY_ID must be a LIVE key (rzp_live_...) for production" }
Write-Host "1/5 Read server\.env.production (values hidden)"

# ---- Confirm -----------------------------------------------------------------------------------
Write-Host ""
Write-Host "This deploys the PRODUCTION site to project $Project (service $Service, $Region)." -ForegroundColor Yellow
Write-Host "Real customers and real money. Demo mode and test payments will be OFF." -ForegroundColor Yellow
if (-not ($rzpKeyId -and $rzpKeySecret)) { Write-Host "Razorpay live keys are not set: only Cash on Delivery will work." -ForegroundColor Yellow }
$answer = Read-Host "Type PRODUCTION to continue"
if ($answer -cne "PRODUCTION") { Write-Host "Stopped. Nothing was changed."; exit 1 }

# ---- 2. Turn on the Google Cloud services the site needs ---------------------------------------
Write-Host "2/5 Turning on Cloud Run, Cloud Build, Artifact Registry and Secret Manager"
Invoke-Gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com | Out-Null

# ---- 3. Secrets --------------------------------------------------------------------------------
Write-Host "3/5 Saving keys in Google Secret Manager"
Set-Secret "pp-database-url" $dbUrl
Set-Secret "pp-supabase-secret-key" $supabaseKey
if (-not (Test-Secret "pp-session-secret")) {
  # Random signing key for logins; created once so re-deploys don't sign everyone out.
  $bytes = New-Object byte[] 48
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  Set-Secret "pp-session-secret" ([Convert]::ToBase64String($bytes))
}

$number = (& gcloud projects describe $Project --account=$Account --format="value(projectNumber)").Trim()
$runAccount = "$number-compute@developer.gserviceaccount.com"
$secretNames = @("pp-database-url", "pp-supabase-secret-key", "pp-session-secret")

$fcmFile = $cfg["FCM_SERVICE_ACCOUNT_FILE"]
if ($fcmFile -and (Test-Path $fcmFile)) {
  Set-Secret "pp-fcm-service-account" ([IO.File]::ReadAllText($fcmFile))
  $secretNames += "pp-fcm-service-account"
} else {
  Write-Host "  Firebase key not found: phone notifications will be off" -ForegroundColor Yellow
}
if ($rzpKeyId -and $rzpKeySecret) {
  Set-Secret "pp-razorpay-key-secret" $rzpKeySecret
  $secretNames += "pp-razorpay-key-secret"
  if ($rzpWebhookSecret) {
    Set-Secret "pp-razorpay-webhook-secret" $rzpWebhookSecret
    $secretNames += "pp-razorpay-webhook-secret"
  } else {
    Write-Host "  RAZORPAY_WEBHOOK_SECRET is empty: payments work, but the webhook backup is off" -ForegroundColor Yellow
  }
}
$gmailUser = $cfg["GMAIL_USER"]
$gmailPass = $cfg["GMAIL_APP_PASSWORD"]
if ($gmailUser -and $gmailPass) {
  Set-Secret "pp-gmail-app-password" $gmailPass
  $secretNames += "pp-gmail-app-password"
} else {
  Write-Host "  Gmail not set: forgot-password emails will not be sent" -ForegroundColor Yellow
}
$srEmail = $cfg["SHIPROCKET_EMAIL"]
$srPass = $cfg["SHIPROCKET_PASSWORD"]
$srHook = $cfg["SHIPROCKET_WEBHOOK_TOKEN"]
if ($srEmail -and $srPass) {
  Set-Secret "pp-shiprocket-password" $srPass
  $secretNames += "pp-shiprocket-password"
  if ($srHook) {
    Set-Secret "pp-shiprocket-webhook-token" $srHook
    $secretNames += "pp-shiprocket-webhook-token"
  } else {
    Write-Host "  SHIPROCKET_WEBHOOK_TOKEN not set: courier updates come only from the 3-hourly check" -ForegroundColor Yellow
  }
} else {
  Write-Host "  Shiprocket not set: courier booking runs in practice mode (no real shipments)" -ForegroundColor Yellow
}
foreach ($s in $secretNames) {
  Invoke-Gcloud secrets add-iam-policy-binding $s "--member=serviceAccount:$runAccount" --role=roles/secretmanager.secretAccessor | Out-Null
}
Invoke-Gcloud projects add-iam-policy-binding $Project "--member=serviceAccount:$runAccount" --role=roles/run.builder --condition=None | Out-Null

# ---- 4. Build and deploy -----------------------------------------------------------------------
Write-Host "4/5 Building and deploying (takes 5-10 minutes the first time)"
$envVars = @(
  "PARTPILOT_DEMO_MODE=false",
  "PARTPILOT_PAYMENTS_TEST_MODE=false",
  "PARTPILOT_TRUST_PROXY=true",
  "PARTPILOT_DB_SSL=require",
  "PARTPILOT_DB_POOL_MAX=5",
  "SUPABASE_URL=$supabaseUrl",
  "PARTPILOT_MEDIA_BUCKET=$bucket"
)
if ($secretNames -contains "pp-razorpay-key-secret") { $envVars += "RAZORPAY_KEY_ID=$rzpKeyId" }
if ($secretNames -contains "pp-gmail-app-password") { $envVars += "GMAIL_USER=$gmailUser" }
if ($secretNames -contains "pp-shiprocket-password") { $envVars += "SHIPROCKET_EMAIL=$srEmail" }
$firebaseProject = $cfg["FIREBASE_PROJECT_ID"]
if ($firebaseProject) { $envVars += "FIREBASE_PROJECT_ID=$firebaseProject" }
else { Write-Host "  FIREBASE_PROJECT_ID not set: Google sign-in will be off" -ForegroundColor Yellow }
$envVars = $envVars -join ","
$secrets = "DATABASE_URL=pp-database-url:latest,SUPABASE_SECRET_KEY=pp-supabase-secret-key:latest,PARTPILOT_SECRET_KEY=pp-session-secret:latest"
if ($secretNames -contains "pp-fcm-service-account") { $secrets += ",FCM_SERVICE_ACCOUNT=pp-fcm-service-account:latest" }
if ($secretNames -contains "pp-razorpay-key-secret") { $secrets += ",RAZORPAY_KEY_SECRET=pp-razorpay-key-secret:latest" }
if ($secretNames -contains "pp-razorpay-webhook-secret") { $secrets += ",RAZORPAY_WEBHOOK_SECRET=pp-razorpay-webhook-secret:latest" }
if ($secretNames -contains "pp-gmail-app-password") { $secrets += ",GMAIL_APP_PASSWORD=pp-gmail-app-password:latest" }
if ($secretNames -contains "pp-shiprocket-password") { $secrets += ",SHIPROCKET_PASSWORD=pp-shiprocket-password:latest" }
if ($secretNames -contains "pp-shiprocket-webhook-token") { $secrets += ",SHIPROCKET_WEBHOOK_TOKEN=pp-shiprocket-webhook-token:latest" }
# One server always ready (no slow first visit), at most two (each keeps up to 5 database connections).
Invoke-Gcloud run deploy $Service --source . --region=$Region --port=8000 --allow-unauthenticated `
  --memory=512Mi --cpu=1 --min-instances=1 --max-instances=2 `
  "--set-env-vars=$envVars" "--set-secrets=$secrets"

# ---- 5. Tell the app its own address -----------------------------------------------------------
$url = (& gcloud run services describe $Service --region=$Region --project=$Project --account=$Account --format="value(status.url)").Trim()
Invoke-Gcloud run services update $Service --region=$Region "--update-env-vars=PARTPILOT_PUBLIC_URL=$url" | Out-Null
Write-Host "5/5 Done"
Write-Host ""
Write-Host "PRODUCTION site: $url" -ForegroundColor Green
Write-Host "Razorpay webhook:   $url/api/webhooks/razorpay"
Write-Host "Shiprocket webhook: $url/api/webhooks/courier-tracking"
