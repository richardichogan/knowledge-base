# Infrastructure — Knowledge Hub on Azure

`main.bicep` describes a provisioning template, **not** the deployed estate or
the production release procedure. In particular its `${prefix}-api` and
`${prefix}-web` names and Free site tier do not describe `imagine-demo-sandbox-api`
and `kh-prod-web-v2` (Standard). Do not apply it for an application release.
Use the [manual runbook](../.github/copilot-instructions.md#azure-deployment-runbook)
and [operations guide](../docs/operations.md).

## Template resources (UK South by default unless noted)

| Resource | SKU | Purpose |
|----------|-----|---------|
| PostgreSQL Flexible Server | B1ms (Burstable) | Application database |
| Storage Account (Blob) | Standard LRS | CMS content + images |
| Container Apps environment and Container App | See `main.bicep` | Express backend |
| Log Analytics workspace | See `main.bicep` | Container logs |
| Static Web App (West Europe) | Free | React frontend SPA |

## Before provisioning

Infrastructure changes require separate approval. Confirm the target subscription
and group, compare template names, SKUs, identity, network, storage access and
secret references with the intended environment, and review the proposed changes
and recovery plan before applying anything. Supply secure parameters outside
source control. The backend runs migrations at startup; starting it is not a
read-only way to inspect a database.

## Outputs

After deployment, `az deployment group show` will return:
- `backendUrl` — HTTPS URL for the Express backend
- `frontendUrl` — HTTPS URL for the Static Web App
- `postgresHost` — FQDN for PostgreSQL connection string
- `storageAccountName` — Name of the blob storage account
- `blobEndpoint` — Blob endpoint URL
