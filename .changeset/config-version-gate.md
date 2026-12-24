---
"@stackmade/gtm-as-code": patch
---

A config with a newer `version` than this release reads now fails on the version, with a message to upgrade `@stackmade/gtm-as-code`, before any of its keys is checked. It used to fail on the first key it did not know.
