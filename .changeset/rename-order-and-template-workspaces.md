---
"@stackmade/gtm-as-code": patch
---

A rename through `moved:` is now written in dependency order with the creates, so a tag created in the same `apply` can use a trigger or variable under its new name. A gallery template key can track one template instance per workspace: importing it in a second workspace of the same container no longer drops the first workspace's id from `.analytics/state.json`.
