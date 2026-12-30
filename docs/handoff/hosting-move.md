# Handoff: Athena hosting move to the Imagine sandbox (2026-12-29)

Start here in a new session (Windows or Mac) before deploying or touching Azure.

## Where Athena runs now

Subscription `sub-ibmc-projImagine-sandbox` (`a0e87231-62ce-41da-aaad-0fea0e4af991`), tenant `740bc3aa-5daf-42f6-939a-b2d007a60d26`, resource group `rg-imagine-demo-sandbox` (UK South; web in West Europe).

| Purpose | Resource |
|---|---|
| Backend | `imagine-demo-sandbox-api` → `https://imagine-demo-sandbox-api.proudmeadow-76d6c402.uksouth.azurecontainerapps.io` (system identity `188815aa-a2a3-4331-ab82-94b8be1ad76e`) |
| Screenshot service | `imagine-demo-sandbox-shot` (internal ingress) |
| Environment, VNet, NAT, logs | `imagine-demo-sandbox-env`, `-vnet` (10.42.0.0/16: `snet-aca`, `snet-pe`), `-nat` (+ `-nat-pip`), `-logs` |
| PostgreSQL 16 | `imagine-demo-sandbox-pg` (D2ds_v5, db `knowledge_hub`, admin `khadmin`), private endpoint `imagine-demo-sandbox-pg-pe`; public access only for the three firewall-listed dev IPs |
| Athena files | `imaginedemosandboxst` (`kb-documents`, `kb-images`, `chat-screens`) |
| Search / Foundry IQ | `imagine-demo-sandbox-search` (index `kh-content-items`, knowledge source `kh-content-items-ks`, knowledge base `kh-knowledge-base`) |
| Registry | `imaginedemosandboxacr` (images `imagine-demo-sandbox-api`, `imagine-demo-sandbox-shot`) |
| Web (serves `athena.themicrosoftcloudblog.com` since 2026-12-30) | `imagine-demo-sandbox-web` → `https://victorious-bay-0b32aa303.6.azurestaticapps.net` |
| Web (former, rollback only) | `kh-prod-web-v2` in `rg-knowledge-hub-prod` (Alliance Tenant Reporting) |

AI models are unchanged: `fdy-imagine-demo` (sub-ibmc-projImagine-dev), secret `foundry-imagine-api-key`.

Deploy with the runbook in `.github/copilot-instructions.md` (already updated). Backend image tags continue from `v448`; check the current tag first. Deploy the frontend to `imagine-demo-sandbox-web` only. `knowledge-hub-web/.env.production` already points at the new backend.

## State at handoff

- Production backend: `imagine-demo-sandbox-api:v448` (built from `main` at `867f4a58`), `NODE_ENV=production`, `DATABASE_MIGRATION_MODE=verify`, revision `prod448v`, healthy. Migration 281 applied during the move.
- Data copied while both backends were stopped: all 187 tables matched, 26,772 search documents with vectors, 627 files SHA-256 checked, stored file URLs re-signed for the new account.
- The old backend `kh-prod-api-vnet` is **stopped**. The old database, storage and search are idle. They are kept only for rollback; do not deploy to them.
- The sign-in app registration (`aa306537-…`) has the new web hostname and backend callback added alongside the old ones.

## Open items

1. **Image generation:** grant **Cognitive Services OpenAI User** on `aif-foundryiq` (rg-foundryiq) to the new backend identity `188815aa-a2a3-4331-ab82-94b8be1ad76e`. Until then, header image generation fails.
2. **LinkedIn token:** the first production run logged that LinkedIn rejected the saved token. Renew it in Connections.
3. **Domain switch: done 2026-12-30.** The Cloudflare CNAME `athena` (DNS only) now points at `victorious-bay-0b32aa303.6.azurestaticapps.net`, and the custom domain is validated on `imagine-demo-sandbox-web` with an Azure-managed certificate. `_dnsauth.athena` holds TXT values for both web apps. To roll back, point the CNAME at `delightful-river-0077e0b03.3.azurestaticapps.net`.
4. **Old estate:** shut down 2026-12-30. `kh-prod-api-vnet`, `kh-prod-shot` and `kh-prod-pg-r6mgdn` are stopped; Azure restarts a stopped PostgreSQL server after 7 days, so stop it again or delete the estate. Final checks found no live dependency on `rg-knowledge-hub-prod`: the backend, screenshot service, search knowledge base and code reference only Imagine resources. Blog featured images use `mscloudblogs2026`, which is outside this estate. Delete `rg-knowledge-hub-prod`, including `kh-prod-web-v2`, once the owner is satisfied. After that, remove its `_dnsauth.athena` TXT value (`_0tfvv7…`), its redirect URIs from the sign-in app registration, and `delightful-river-…` from the backend's `CORS_ORIGIN`.

## Local development

There is no `.env` in git. To develop against production data, set `DATABASE_URL` to `postgresql://khadmin:<password>@imagine-demo-sandbox-pg.postgres.database.azure.com:5432/knowledge_hub?sslmode=require`. Read the password from the backend's `database-url` secret (it uses the private-link host; swap in the public host), and make sure your IP is on the server's firewall:

```
az containerapp secret show -n imagine-demo-sandbox-api -g rg-imagine-demo-sandbox --subscription sub-ibmc-projImagine-sandbox --secret-name database-url --query value -o tsv
az postgres flexible-server firewall-rule create -g rg-imagine-demo-sandbox -n imagine-demo-sandbox-pg -r <name> --start-ip-address <ip> --end-ip-address <ip> --subscription sub-ibmc-projImagine-sandbox
```

Update any `ATHENA_STORAGE_ACCOUNT_*` and `FOUNDRY_IQ_SEARCH_*` local values to the new storage and search resources in the same way.

## Rollback

Start `kh-prod-api-vnet` (ARM `.../containerApps/kh-prod-api-vnet/start`), rebuild the frontend with the old `VITE_API_URL` (`https://kh-prod-api-vnet.proudcoast-0a102078.uksouth.azurecontainerapps.io`) and deploy it to `kh-prod-web-v2`. Anything written since the move is lost.
