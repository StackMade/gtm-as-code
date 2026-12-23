---
"@stackmade/gtm-as-code": patch
---

`plan` stops when a GA4 user managed by `access:` has more than one access binding on the property. Before this, only the first binding was read, so a revoke could report success and leave the user with access.
