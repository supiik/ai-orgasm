# Orgasm on Google Cloud (OpenTofu)

Modules from `platform-infra` (tagged in `modules/app/main.tf`), procedure `DEV-WI-INT-001`. `apply` for `test` is run manually locally (`DEV-ADR-INT-003` item 12); production only via pipeline. Values from `foundation/test` (output `products.orgasm`) are passed as variables, never committed to git:

```bash
cd infra/gcp/test
tofu init -upgrade -backend-config=bucket=<state_bucket> -backend-config=impersonate_service_account=<deployer>
TF_VAR_project_id=<project_id> TF_VAR_deployer=<deployer> TF_VAR_run_accounts='{"api":"<api run account>","admin":"<admin run account>"}' tofu plan
```

## Deploying Cloud Run API and Firebase Hosting
1. **Backend (Cloud Run):** after building the image in Artifact Registry, pass `TF_VAR_api_image=<image_uri>` (optionally `TF_VAR_portal_urls='["https://..."]'`).
2. **Frontend (Firebase Hosting):** `.firebaserc` is not stored in git; deploy explicitly with the target project:
   ```bash
   cd ui
   npm run build
   firebase deploy --only hosting --project "$PROJECT_ID"
   ```

## New project: one-time Identity Platform initialization
The deployer cannot enable Identity Platform on a new project (`initializeAuth` returns 403). Run once per project as project owner, then import into state:

```bash
curl -fsS -X POST "https://identitytoolkit.googleapis.com/v2/projects/<project_id>/identityPlatform:initializeAuth" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <project_id>" \
  -H "Content-Type: application/json" -d '{}'
tofu import module.app.module.identity.google_identity_platform_config.this projects/<project_id>/config
```
