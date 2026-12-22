---
"@stackmade/gtm-as-code": minor
---

An `access:` block manages who can use the config's GTM container and GA4 property. `access.gtm` sets a user's permission on this container only (`read`, `edit`, `approve` or `publish`), and `access.ga4` sets a user's predefined roles on this property only. `plan`, `drift` and `apply` show each user as a `gtm.userPermission` or `ga4.accessBinding` resource. Only users listed in the block, or granted by an earlier apply, are ever changed. Revoking access needs the new `apply --allow-revoke-access` flag on top of `--allow-destroy`. The identity gtm-code runs as can't be listed, GTM account administrators are refused, and a config with `access:` needs credentials that name a service account. Configs without `access:` request the same scopes as before. This has been tested against mocked clients only and has not been checked against the live Google APIs yet.
