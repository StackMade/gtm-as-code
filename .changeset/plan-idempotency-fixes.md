---
"@stackmade/gtm-as-code": patch
---

Fix updates that `plan` reported on every run although nothing had changed: every GTM folder, every tag without `exceptTrigger`, every `googleTag` without `configParameters`, and every GA4 custom metric whose `measurementUnit` was left out or written in upper case. Creating a GA4 custom metric now sends its scope, which GA4 requires; before, the create failed with `INVALID_ARGUMENT`.
