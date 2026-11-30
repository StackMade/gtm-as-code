---
'@stackmade/gtm-as-code': patch
---

The minimum versions of the runtime dependencies are raised to the current releases:
`commander` 15.1.0, `google-auth-library` 11.3.4 and `yaml` 2.9.1. `google-auth-library` 11.3
moves to `gaxios` 8. A fresh install already picked these up, but an older lockfile in your
project could still pin the previous versions. Updating the package now pulls them in.
No behaviour changes, and no known vulnerabilities are fixed by this.
