---
"@stackmade/gtm-as-code": patch
---

`plan`, `drift`, `apply` and `pull` send their Google reads together instead of one group after another. A `plan` that declares every GA4 setting now waits for 2 round trips, where it waited for 7. The requests are the same. Commands that never sign in, such as `validate`, `docs` and `generate`, no longer load the Google auth library, so they start faster.
