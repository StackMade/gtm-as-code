---
"@stackmade/gtm-as-code": patch
---

Fixes found in review:

- `plan` refuses an `access:` config whose `.analytics/state.json` records the identity gtm-code runs as, so a revoke can't remove its own access after a credential rotation.
- An `apply` with no changes and no `access:` no longer takes the state lock or creates `.analytics/`.
- `exceptTrigger: []`, an empty `configParameters` on a Google tag, `urlPassthrough: false` and empty `linkerDomains` read as absent instead of planning an update on every run. `urlPassthrough` must be a boolean, and `linkerDomains` may be a comma-separated string.
- Folders compare only `protected`, so a `name` written by an older `pull` no longer plans an update on every run.
- A full `pull` keeps the config's gallery templates and template tags instead of dropping them, which would have planned their deletion.
- The JSON Schema requires `key` on top-level and `map` template parameters, and accepts a `${VAR}` reference as a template `version`.
