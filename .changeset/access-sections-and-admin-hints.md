---
"@stackmade/gtm-as-code": patch
---

`plan` reads GTM user permissions or GA4 access bindings only for a section of `access:` that lists users or that state still tracks, so a config managing only GTM users no longer needs the GA4 Administrator role. A denied user-management call now says it needs the Administrator role, including GTM's NOT_FOUND answer to a non-administrator, instead of asking for Edit access or suggesting a wrong id.
