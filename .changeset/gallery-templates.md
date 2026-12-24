---
"@stackmade/gtm-as-code": minor
---

Community-gallery templates can be managed from config. `gtm.templates.<key>` names a gallery repository and a commit sha listed in its `metadata.yaml`, and needs `acknowledgePermissions: true`, because importing a template grants it the permissions it declares. A tag with `type: template` and `template: <key>` passes GTM's own `parameter` list through. `apply` imports the template before the tags that use it and deletes it after them. Templates are tracked in `.analytics/state.json` by `templateId`, since GTM gives a template no field to stamp, and a template nobody recorded is never touched. A changed `version` fails `plan`: upgrade the template in the GTM UI, then set `version` to match. Templates from a `.tpl` file are not supported.
