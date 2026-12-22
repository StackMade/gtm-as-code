---
"@stackmade/gtm-as-code": minor
---

Publish a JSON Schema for `analytics.yaml` at `schema/analytics-v1.schema.json`, so editors with the YAML language server can complete and validate the config. `gtm-code init` now writes the `# yaml-language-server: $schema=...` comment as the first line of the generated file.
