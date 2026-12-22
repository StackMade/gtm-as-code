---
"@stackmade/gtm-as-code": minor
---

A `moved:` block renames a resource in place. List `{ kind, from, to }` after changing a config key, and `plan` shows one update, marked as a rename, where it used to show a delete and a create. `plan --format json` adds `movedFrom` to such an update. Key events, calculated metrics and event create rules can't be renamed, because GA4 does not let their id change.
