# Deploys the PartPilot TEST site to Google Cloud Run (Mumbai).
#
# Run from the project folder:   .\deploy-test.ps1
#
# - Reads the database and Supabase keys from server\.env and stores them in Google Secret Manager.
#   The keys are never printed and never uploaded with the code.
# - Builds the app on Google Cloud Build and runs it on Cloud Run.
# - Demo login buttons are OFF (the site looks like the live one); test payments stay ON.

param(
  [string]$Project = "partpilot-test-5170",
  [string]$Account = "harsivautotechpvt@gmail.com",
  [string]$Region = "asia-south1",
  [string]$Service = "partpilot"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Invoke-Gcloud {
  # Runs gcloud for the PartPilot project and account; stops the script if it fails.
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

# ---- 1. Read server\.env -------------------------------------------------------------------
$envFile = Join-Path $root "server\.env"
if (-not (Test-Path $envFile)) { throw "server\.env not found" }
$cfg = @{}
foreach ($line in Get-Content $envFile) {
  $t = $line.Trim()
  if ($t -eq "" -or $t.StartsWith("#") -or -not $t.Contains("=")) { continue }
  $i = $t.IndexOf("=")
  $k = $t.Substring(0, $i).Trim()
  $v = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
  $cfg[$k] = $v
}
$dbUrl = $cfg["DATABASE_URL"]
$supabaseUrl = ($cfg["SUPABASE_URL"] -replace "/+$", "")
$supabaseKey = $cfg["SUPABASE_SECRET_KEY"]
if (-not $supabaseKey) { $supabaseKey = $cfg["SUPABASE_SERVICE_ROLE_KEY"] }
$bucket = $cfg["PARTPILOT_MEDIA_BUCKET"]; if (-not $bucket) { $bucket = "media" }
if (-not $dbUrl -or $dbUrl -match "localhost|127\.0\.0\.1") { throw "DATABASE_URL in server\.env must be the Supabase address" }
if (-not $supabaseUrl -or -not $supabaseKey) { throw "SUPABASE_URL and SUPABASE_SECRET_KEY must be set in server\.env" }
Write-Host "1/4 Read server\.env (values hidden)"

# ---- 2. Secrets ------------------------------------------------------------------------------
Write-Host "2/4 Saving keys in Google Secret Manager"
Set-Secret "pp-database-url" $dbUrl
Set-Secret "pp-supabase-secret-key" $supabaseKey
if (-not (Test-Secret "pp-session-secret")) {
  # Random 64-character signing key for logins; created once so re-deploys don't sign everyone out.
  $bytes = New-Object byte[] 48
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  Set-Secret "pp-session-secret" ([Convert]::ToBase64String($bytes))
}

# The Cloud Run app runs as the project's default compute account: let it read the secrets and build.
$number = (& gcloud projects describe $Project --account=$Account --format="value(projectNumber)").Trim()
$runAccount = "$number-compute@developer.gserviceaccount.com"
$secretNames = @("pp-database-url", "pp-supabase-secret-key", "pp-session-secret")
# Firebase server key for push notifications (file kept outside the project, path in server\.env).
$fcmFile = $cfg["FCM_SERVICE_ACCOUNT_FILE"]
if ($fcmFile -and (Test-Path $fcmFile)) {
  Set-Secret "pp-fcm-service-account" ([IO.File]::ReadAllText($fcmFile))
  $secretNames += "pp-fcm-service-account"
} else {
  Write-Host "  Firebase key not found: push notifications will be off on the test site" -ForegroundColor Yellow
}
# Razorpay online payments: the key id is public (plain setting); the key secret and webhook secret
# go to Secret Manager. All empty = online payment uses the built-in test gateway.
$rzpKeyId = $cfg["RAZORPAY_KEY_ID"]
$rzpKeySecret = $cfg["RAZORPAY_KEY_SECRET"]
$rzpWebhookSecret = $cfg["RAZORPAY_WEBHOOK_SECRET"]
if ($rzpKeyId -and $rzpKeySecret) {
  Set-Secret "pp-razorpay-key-secret" $rzpKeySecret
  $secretNames += "pp-razorpay-key-secret"
  if ($rzpWebhookSecret) {
    Set-Secret "pp-razorpay-webhook-secret" $rzpWebhookSecret
    $secretNames += "pp-razorpay-webhook-secret"
  } else {
    Write-Host "  RAZORPAY_WEBHOOK_SECRET is empty: payments work, but the webhook backup is off" -ForegroundColor Yellow
  }
} else {
  Write-Host "  Razorpay keys not set: online payment uses the test gateway" -ForegroundColor Yellow
}
# Gmail for outgoing email (forgot password). The address is a plain setting; the App Password is a
# secret. Both empty = password reset emails are not sent on the test site.
$gmailUser = $cfg["GMAIL_USER"]
$gmailPass = $cfg["GMAIL_APP_PASSWORD"]
if ($gmailUser -and $gmailPass) {
  Set-Secret "pp-gmail-app-password" $gmailPass
  $secretNames += "pp-gmail-app-password"
} else {
  Write-Host "  GMAIL_USER / GMAIL_APP_PASSWORD not set: forgot-password emails will not be sent" -ForegroundColor Yellow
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
  Write-Host "  SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD not set: Shiprocket runs in practice mode (no real shipments)" -ForegroundColor Yellow
}
foreach ($s in $secretNames) {
  Invoke-Gcloud secrets add-iam-policy-binding $s "--member=serviceAccount:$runAccount" --role=roles/secretmanager.secretAccessor | Out-Null
}
Invoke-Gcloud projects add-iam-policy-binding $Project "--member=serviceAccount:$runAccount" --role=roles/run.builder --condition=None | Out-Null

# ---- 3. Build and deploy ---------------------------------------------------------------------
Write-Host "3/4 Building and deploying (takes 5-10 minutes the first time)"
$envVars = @(
  "PARTPILOT_DEMO_MODE=false",
  "PARTPILOT_PAYMENTS_TEST_MODE=true",
  "PARTPILOT_TRUST_PROXY=true",
  "PARTPILOT_DB_SSL=require",
  "PARTPILOT_DB_POOL_MAX=5",
  "SUPABASE_URL=$supabaseUrl",
  "PARTPILOT_MEDIA_BUCKET=$bucket"
)
if ($secretNames -contains "pp-razorpay-key-secret") { $envVars += "RAZORPAY_KEY_ID=$rzpKeyId" }
if ($secretNames -contains "pp-gmail-app-password") { $envVars += "GMAIL_USER=$gmailUser" }
if ($secretNames -contains "pp-shiprocket-password") { $envVars += "SHIPROCKET_EMAIL=$srEmail" }
# "Continue with Google": the Firebase project id is public (plain setting). Unset = button hidden.
$firebaseProject = $cfg["FIREBASE_PROJECT_ID"]
if ($firebaseProject) {
  $envVars += "FIREBASE_PROJECT_ID=$firebaseProject"
} else {
  Write-Host "  FIREBASE_PROJECT_ID not set: Google sign-in will be off on the test site" -ForegroundColor Yellow
}
$envVars = $envVars -join ","
$secrets = "DATABASE_URL=pp-database-url:latest,SUPABASE_SECRET_KEY=pp-supabase-secret-key:latest,PARTPILOT_SECRET_KEY=pp-session-secret:latest"
if ($secretNames -contains "pp-fcm-service-account") { $secrets += ",FCM_SERVICE_ACCOUNT=pp-fcm-service-account:latest" }
if ($secretNames -contains "pp-razorpay-key-secret") { $secrets += ",RAZORPAY_KEY_SECRET=pp-razorpay-key-secret:latest" }
if ($secretNames -contains "pp-razorpay-webhook-secret") { $secrets += ",RAZORPAY_WEBHOOK_SECRET=pp-razorpay-webhook-secret:latest" }
if ($secretNames -contains "pp-gmail-app-password") { $secrets += ",GMAIL_APP_PASSWORD=pp-gmail-app-password:latest" }
if ($secretNames -contains "pp-shiprocket-password") { $secrets += ",SHIPROCKET_PASSWORD=pp-shiprocket-password:latest" }
if ($secretNames -contains "pp-shiprocket-webhook-token") { $secrets += ",SHIPROCKET_WEBHOOK_TOKEN=pp-shiprocket-webhook-token:latest" }
Invoke-Gcloud run deploy $Service --source . --region=$Region --port=8000 --allow-unauthenticated `
  --memory=512Mi --cpu=1 --min-instances=0 --max-instances=1 `
  "--set-env-vars=$envVars" "--set-secrets=$secrets"

# ---- 4. Tell the app its own address ---------------------------------------------------------
$url = (& gcloud run services describe $Service --region=$Region --project=$Project --account=$Account --format="value(status.url)").Trim()
Invoke-Gcloud run services update $Service --region=$Region "--update-env-vars=PARTPILOT_PUBLIC_URL=$url" | Out-Null
Write-Host "4/4 Done"
Write-Host ""
Write-Host "Test site: $url" -ForegroundColor Green
