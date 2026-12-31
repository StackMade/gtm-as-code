# @stackmade/gtm-as-code

## 0.13.1

### Patch Changes

- f3fc6c2: `plan`, `drift`, `apply` and `pull` send their Google reads together instead of one group after another. A `plan` that declares every GA4 setting now waits for 2 round trips, where it waited for 7. The requests are the same. Commands that never sign in, such as `validate`, `docs` and `generate`, no longer load the Google auth library, so they start faster.
- bc5f626: The npm package no longer contains source maps and `.d.ts` files. The maps pointed at sources that are not in the package, and there is no API to import.

## 0.13.0

### Minor Changes

- 1439c86: `plan --format json` lists what an update changes. Each update has a `fields` array with the name of every changed top-level field and its value before and after. `diff` and `drift` print it in their JSON too.

## 0.12.0

### Minor Changes

- 1bb32d5: An `access:` block manages who can use the config's GTM container and GA4 property. `access.gtm` sets a user's permission on this container only (`read`, `edit`, `approve` or `publish`), and `access.ga4` sets a user's predefined roles on this property only. `plan`, `drift` and `apply` show each user as a `gtm.userPermission` or `ga4.accessBinding` resource. Only users listed in the block, or granted by an earlier apply, are ever changed. Revoking access needs the new `apply --allow-revoke-access` flag on top of `--allow-destroy`. The identity gtm-code runs as can't be listed, GTM account administrators are refused, and a config with `access:` needs credentials that name a service account. Configs without `access:` request the same scopes as before. This has been tested against mocked clients only and has not been checked against the live Google APIs yet.
- 598dcad: `gtm.builtInVariables` accepts the scroll depth, element visibility and video built-in variables, under the names the GTM UI shows (`Scroll Depth Threshold`, `Percent Visible`, `Video Status` and so on). Each was checked against a real container. AMP variables stay unsupported, because a web container rejects them.
- a0a5334: GTM tags can have `type: conversionLinker`, GTM's Conversion Linker. `linkerDomains` turns on cross-domain linking for the listed domains, and `urlPassthrough: true` turns on URL passthrough. The payload was checked against a real container.
- 5aff0c7: Community-gallery templates can be managed from config. `gtm.templates.<key>` names a gallery repository and a commit sha listed in its `metadata.yaml`, and needs `acknowledgePermissions: true`, because importing a template grants it the permissions it declares. A tag with `type: template` and `template: <key>` passes GTM's own `parameter` list through. `apply` imports the template before the tags that use it and deletes it after them. Templates are tracked in `.analytics/state.json` by `templateId`, since GTM gives a template no field to stamp, and a template nobody recorded is never touched. A changed `version` fails `plan`: upgrade the template in the GTM UI, then set `version` to match. Templates from a `.tpl` file are not supported.
- dcb254f: Publish a JSON Schema for `analytics.yaml` at `schema/analytics-v1.schema.json`, so editors with the YAML language server can complete and validate the config. `gtm-code init` now writes the `# yaml-language-server: $schema=...` comment as the first line of the generated file.
- db460ae: A `moved:` block renames a resource in place. List `{ kind, from, to }` after changing a config key, and `plan` shows one update, marked as a rename, where it used to show a delete and a create. `plan --format json` adds `movedFrom` to such an update. Key events, calculated metrics and event create rules can't be renamed, because GA4 does not let their id change.

### Patch Changes

- 8103cba: `plan` stops when a GA4 user managed by `access:` has more than one access binding on the property. Before this, only the first binding was read, so a revoke could report success and leave the user with access.
- f7c37d8: `plan` reads GTM user permissions or GA4 access bindings only for a section of `access:` that lists users or that state still tracks, so a config managing only GTM users no longer needs the GA4 Administrator role. A denied user-management call now says it needs the Administrator role, including GTM's NOT_FOUND answer to a non-administrator, instead of asking for Edit access or suggesting a wrong id.
- ff2207e: A config with a newer `version` than this release reads now fails on the version, with a message to upgrade `@stackmade/gtm-as-code`, before any of its keys is checked. It used to fail on the first key it did not know.
- f4fdee2: Fix updates that `plan` reported on every run although nothing had changed: every GTM folder, every tag without `exceptTrigger`, every `googleTag` without `configParameters`, and every GA4 custom metric whose `measurementUnit` was left out or written in upper case. Creating a GA4 custom metric now sends its scope, which GA4 requires; before, the create failed with `INVALID_ARGUMENT`.
- 97395bc: A rename through `moved:` is now written in dependency order with the creates, so a tag created in the same `apply` can use a trigger or variable under its new name. A gallery template key can track one template instance per workspace: importing it in a second workspace of the same container no longer drops the first workspace's id from `.analytics/state.json`.
- dc4d531: Fixes found in review:

  - `plan` refuses an `access:` config whose `.analytics/state.json` records the identity gtm-code runs as, so a revoke can't remove its own access after a credential rotation.
  - An `apply` with no changes and no `access:` no longer takes the state lock or creates `.analytics/`.
  - `exceptTrigger: []`, an empty `configParameters` on a Google tag, `urlPassthrough: false` and empty `linkerDomains` read as absent instead of planning an update on every run. `urlPassthrough` must be a boolean, and `linkerDomains` may be a comma-separated string.
  - Folders compare only `protected`, so a `name` written by an older `pull` no longer plans an update on every run.
  - A full `pull` keeps the config's gallery templates and template tags instead of dropping them, which would have planned their deletion.
  - The JSON Schema requires `key` on top-level and `map` template parameters, and accepts a `${VAR}` reference as a template `version`.

## 0.11.5

### Patch Changes

- c49e024: The minimum version of `google-auth-library` is raised to 11.4.0, which brings `gaxios` 8.4,
  `gcp-metadata` 9.3 and `google-logging-utils` 2.4 with it. All of them still require Node 22 or
  later, the same as this package. No behaviour changes, and no known vulnerabilities are fixed by
  this.

## 0.11.4

### Patch Changes

- 27b2c93: The minimum versions of the runtime dependencies are raised to the current releases:
  `commander` 15.1.0, `google-auth-library` 11.3.4 and `yaml` 2.9.1. `google-auth-library` 11.3
  moves to `gaxios` 8. A fresh install already picked these up, but an older lockfile in your
  project could still pin the previous versions. Updating the package now pulls them in.
  No behaviour changes, and no known vulnerabilities are fixed by this.

## 0.11.3

### Patch Changes

- 6cca423: `adopt` now works for `eventCreateRule`, `eventEditRule` and `measurementProtocolSecret`. It looks
  them up on the stream `ga4.streamWebsiteUrl` resolves to, the same one `plan` reads. Before this,
  `adopt` failed for those three with "stream-scoped but no stream was resolved". If
  `ga4.streamWebsiteUrl` is unset, the error now says to set it.

## 0.11.2

### Patch Changes

- d69e08a: The env-file warning and the `extends:` and `__proto__` errors added in 0.11.1 now say why the CLI
  rejected the input and how to fix it. The `extends:` error also shows where a symlink resolves. A
  variable already set in the environment no longer triggers the env-file warning.

## 0.11.1

### Patch Changes

- 397f510: Closes three ways a pull request could attack a workflow that runs `gtm-code` on its config.

  An env file now only sets names the config may interpolate: `GTM_`, `GA4_`, `ANALYTICS_`, or names
  listed in `GTM_CODE_ALLOW_ENV`. Before this, a committed `.env.analytics` could set
  `GOOGLE_APPLICATION_CREDENTIALS` and `GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES` to run a command,
  or `HTTPS_PROXY` and `NODE_TLS_REJECT_UNAUTHORIZED` to intercept the Google access token.

  `extends:` can no longer leave the git checkout, directly or through a symlink, and a YAML parse
  error no longer quotes the source. Before this, `extends:` could point at a file outside the
  repository and print part of it in the job log.

  A config key named `__proto__` is now rejected. It used to hide its subtree from validation.

  **Breaking:** other variables in an env file, `GOOGLE_APPLICATION_CREDENTIALS` included, are ignored
  with a warning. Set them in the shell or the workflow's `env:` block. An `extends:` target outside
  the checkout now fails validation.

## 0.11.0

### Minor Changes

- c29b16f: `${VAR}` interpolation only resolves variables whose names start with `GTM_`, `GA4_` or
  `ANALYTICS_`. Before this, a pull request could put `${SOME_CI_SECRET}` into the config and read the
  value back from `validate` or `plan` output in the job log.

  To use any other name, list it in `GTM_CODE_ALLOW_ENV` (comma-separated) in the shell or in the
  workflow's `env:` block. An env file cannot set `GTM_CODE_ALLOW_ENV`, because an env file can be
  part of the same pull request.

  **Breaking:** a config that interpolates a variable outside those prefixes now fails validation
  with "Environment variable not allowed". Rename the variable, or add it to `GTM_CODE_ALLOW_ENV`.

## 0.10.0

### Minor Changes

- d54d7e9: Triggers take a `filter`: the conditions GTM's own trigger editor calls "Some Clicks", "Some Link
  Clicks", "Some Page Views" and so on.

  ```yaml
  triggers:
    profile_click:
      type: linkClick
      filter:
        - {
            variable: '{{Click Element}}',
            operator: matchesCssSelector,
            value: '.contact .links a',
          }
  ```

  Each condition maps to one entry of the trigger's GTM `filter` (`arg0` the variable, `arg1` the
  value, a boolean `negate` when `negate: true`, a boolean `ignore_case` when `ignoreCase: true` on
  `matchesRegex`), and `pull`/`drift` read it back, so a filtered trigger plans clean after `apply`.
  `value` may be an empty string. Operators are readable names for the API's condition types:
  `equals`, `contains`, `startsWith`, `endsWith`, `matchesRegex`, `matchesCssSelector`,
  `greaterThan`, `greaterOrEquals`, `lessThan`, `lessOrEquals`. `validate` rejects an unknown
  operator with the nearest name (including for the API's own spelling, `cssSelector` →
  `matchesCssSelector`) and a `variable` not written as `{{…}}`. The API's `urlMatches` type isn't
  supported yet; a live condition using it comes back under that name, and `validate` says so.

  Before this, a `filter` key on a trigger passed `validate` and was silently dropped, so the trigger
  fired on every event of its type.

## 0.9.2

### Patch Changes

- 767ea43: `google.gtm.accountId`, `google.gtm.containerId` and `google.ga4.propertyId` must now be numeric.
  They go straight into Google API URL paths, so a value such as `../user_permissions/5#` could send
  a request to a different endpoint than the command intended. Validation now rejects it with the
  file and line.

## 0.9.1

### Patch Changes

- dcb0b3a: Reject dependency cycles before API calls or apply writes. Correct plan/drift JSON and Markdown
  for settings-only and built-in-only changes, and include settings declarations in offline diff.
  Generate distinct TypeScript parameter interfaces when event names normalize to the same name
  or collide with EventParams. Drop repeated `gtm.builtInVariables` names, which were enabled twice
  in one request and reported as a phantom offline diff.

## 0.9.0

### Minor Changes

- 29215df: An `environments:` block and `--env <name>`, the first half of ROADMAP.md milestone 0.9.

  One config declares the tracking plan once and names the places it gets applied to. An environment
  may override `google.gtm.{accountId,containerId,workspace}`, `google.ga4.{propertyId,measurementId}`
  and `ga4.streamWebsiteUrl`; anything else in an environment body is a validation error naming the
  path. Selection is resolved after `extends:` and before validation, so every command downstream sees
  an ordinary config with one container and one property, and `.analytics/state.json` needs no format
  change (its keys are already scoped by property id).

  `--env` is required whenever the block is present, and refused when it is not. There is no default
  environment: a config that declares environments is one where "which container am I about to write
  to" has more than one answer, and a default there is how a staging apply reaches production. Running
  without the flag lists the declared names.

  **Breaking:** `--env <path>`, which loaded an env file, is now `--dotenv <path>`. Passing a path to
  `--env` fails with a message naming the new flag rather than reporting a missing environment. The
  default lookup is unchanged, so a run that relied on `.env.analytics` or `analytics/.env.analytics`
  being picked up automatically needs no change at all.

- 6a93e31: `gtm.environments`, the second half of ROADMAP.md milestone 0.9.

  GTM's own environment objects are now managed like any other resource, through `plan`/`apply`/
  `drift`/`pull`. An entry takes `url` and `enableDebug`; the config key is the environment's name in
  GTM. They are container-level rather than workspace-level, confirmed live along with the rest of the
  payload shape, so `apply` writes them directly instead of staging them into the workspace `publish`
  later publishes.

  Ownership is stamped into the object's `description`, because a GTM environment has no `notes`
  field. `GtmClient` now carries the ownership field and the URL scope per kind rather than assuming
  both. GTM's built-in `Live` and `Latest` environments carry no stamp, so they are never listed,
  updated or deleted, and GTM refuses to delete them anyway.

  `enableDebug` is always written as a boolean rather than left absent, because GTM omits a false
  boolean from its responses entirely (proto3 JSON). Without that, an environment that never declares
  the field would compare unequal to the live value forever, which is the phantom-diff bug 0.8.2 fixed
  for GA4 settings.

  Also fixes a way `apply` could report success without doing the work: a GTM resource kind absent
  from the dependency graph was dropped from the create phase without a word, because creates are
  driven by the graph's topological order. Environments are now nodes in it, and `apply` refuses to
  run and names the resources rather than printing `Apply complete` over work it never did.

### Patch Changes

- 08dda6b: Fixes the first `apply` in a fresh project failing with `ENOENT` on `.analytics/state.json.lock`.
  The lock is taken before anything writes the state file, and `writeState` was the only thing that
  created `.analytics/`, so the directory did not exist yet. `withStateLock` now creates it.

## 0.8.4

### Patch Changes

- 9b75e49: `gtm-code verify` and `gtm-code doctor`, implementing ROADMAP.md milestone 0.8.

  - `gtm-code verify [--days <n>]` queries the GA4 Data API for every declared event over the trailing
    N days (default 28) and reports which ones were never received — the check `plan`/`drift` can't
    give you, since config can match GTM/GA4 exactly while the site never actually fires an event. For
    a received event it also checks whether each `dimension: true` parameter was ever recorded with a
    value; parameters not registered as a custom dimension are reported as unverifiable rather than
    silently skipped, since the Data API has no way to query an arbitrary event parameter.
  - `gtm-code doctor` checks config validity, credentials, GTM/GA4 API reachability, and GA4 Data API
    quota headroom, explaining what's missing instead of `plan`/`apply` failing mid-run with a raw
    Google error.

  Both are live-verified against a real GA4 property. `doctor`'s quota check reads a real
  `tokensPerDay` figure on a standard non-360 property, and it tells "API not enabled" apart from
  "permission denied", which Google reports under the same `PERMISSION_DENIED` status. One caveat
  `verify` now states in its own output: the Data API's dimension schema is eventually consistent, so
  a parameter can be reported as not registered for a few minutes after `apply` created its custom
  dimension.

## 0.8.3

### Patch Changes

- 2c273f5: Closes the two ways a GA4 write could fail quietly.

  - `apply` reads the four settings objects (`dataRetention`, `googleSignals`, `attributionSettings`,
    `enhancedMeasurement`) back after PATCHing them and compares the fields it asked for. GA4 answers
    some of those writes with a `200` and leaves the property unchanged, and these settings have no
    create/delete lifecycle to fall back on, so the only previous symptom was the next `plan` showing
    the same update again. A mismatch is now named field by field and `apply` exits non-zero, which
    makes the "run `plan` twice around every `apply`" habit unnecessary.
  - `plan` refuses to plan the delete of a key event GA4 reports as `deletable: false`, usually one of
    the default key events a property arrives with. Dropping it from config used to produce a
    `- delete` that failed with `INVALID_ARGUMENT` part-way through every `apply`; it now fails
    offline of the write, naming the key event and both ways out (leave it declared, or unmark it in
    the GA4 UI).

- a2f9323: Removes four workarounds the tool used to push onto whoever ran it.

  - `validate` now rejects a `gtm.variables`/`gtm.triggers`/`gtm.tags` `type` that has no GTM payload
    mapping, with a "did you mean" suggestion, instead of accepting it offline and failing during
    `apply` after earlier resources in the same run were already written to the workspace. The
    supported types live in `SUPPORTED_GTM_TYPES`, next to the mapping that defines them, and a test
    asserts every listed name really maps.
  - A new global `--env <path>` flag, plus automatic pickup of `.env.analytics` or
    `analytics/.env.analytics` when one exists, so the file `init` scaffolds no longer has to be
    sourced into the shell before every local run. A variable already present in the environment is
    never overwritten, so a CI `env:` block still wins. The flag is `--env` and not `--env-file`
    because Node reserves the latter: it scans the whole command line for it and exits with its own
    error before this CLI runs.
  - `apply`/`rollback` decline immediately, naming `--auto-approve`, when there is no terminal to
    answer `Continue? [y/N]`. Previously the prompt waited on a stream that would never send a line,
    so a scripted run hung and Node reported "Detected unsettled top-level await" instead of the
    missing flag. `adopt` declines the same way, but says it only runs interactively, since it has no
    such flag to offer.
  - `apply` takes over a state lock left behind by a process that no longer exists, rather than
    requiring `.analytics/state.json.lock` to be deleted by hand after a run was killed. A lock whose
    pid is still running, or that holds no readable pid (a lock from another machine), is still
    refused.

## 0.8.2

### Patch Changes

- b1d04bf: Fixes four bugs found adopting `@stackmade/gtm-as-code` in a real project:

  - `apply` no longer wipes a hand-written GTM note on `update` — `GtmClient.update` previously
    always overwrote `notes` with just the ownership stamp because the mapping layer never carries a
    `notes` field forward; it now preserves the remote object's existing user-written text.
  - `publish`/`rollback` now request the `tagmanager.edit.containerversions` scope alongside
    `tagmanager.publish` — `workspaces:create_version` checks that scope specifically, and without it
    `publish` 403s even for a service account with full container-edit access.
  - `google.gtm.workspace` can now be set to either a workspace id or its display name (e.g.
    "Default Workspace", as docs and `init` suggest) — `resolveWorkspaceId` looks it up instead of
    assuming it's already an id, and gives a clear error naming the field when neither matches.
  - `plan`/`apply` no longer show a permanent phantom diff for a declared `enhancedMeasurement` field
    set to `false` — proto3 JSON omits `false` fields entirely, so the live value came back as
    `undefined` and compared unequal to `false` forever.

## 0.8.1

### Patch Changes

- 302c04d: Fixes `deepEqual` (used by `plan`/`drift`/`apply` to detect changes) reporting a permanent phantom
  `update` on any GTM resource whose config never sets an optional field: Zod materializes an
  optional key with value `undefined` on the desired side, the remote payload (from `fromGtmPayload`)
  never carries that key at all, and `deepEqual`'s key-count comparison treated the two as different
  objects forever — discovered adopting a real container where every `gtm.variables`/`gtm.triggers`
  entry without a `folder` showed `~ update` with no visible field diff (`printFieldDiff`'s
  `JSON.stringify`-based comparison already treated the two as equal, so the mismatch was silent).
  `deepEqual` now ignores keys whose value is `undefined` on either side before comparing key counts.

## 0.8.0

### Minor Changes

- 2d02443: Adds `ga4.measurementProtocolSecrets` as a stream-scoped create/update/delete resource (config key
  is the secret's `displayName`; `secretValue` is server-generated and never in config). Creating one
  requires the property's User Data Collection Acknowledgement to already be attested through the GA4
  UI. `apply` surfaces GA4's `FAILED_PRECONDITION` with a remediation hint naming that requirement.

  `google.ga4.measurementId` no longer has to be set by hand: `plan`/`apply`/`drift` now derive it from
  `ga4.streamWebsiteUrl`'s resolved web stream when config leaves it unset.

  iOS/Android GA4 data streams are confirmed **not implementable** through the Admin API (it refuses
  creation outright, directing callers to the Firebase API instead) and are documented as a hard
  blocker rather than left as an open roadmap item.

- 31be5a4: Adds `ga4.attributionSettings` (`reportingAttributionModel`,
  `acquisitionConversionEventLookbackWindow`, `otherConversionEventLookbackWindow`) as a
  property-level, settings-diffed field, following the same pattern as `dataRetention` and
  `googleSignals`: `plan`/`drift` compare it against the property's live state and `apply` PATCHes
  only the fields that changed.

  Internal and developer traffic filters are confirmed **not implementable** through the GA4 Admin
  API: no `dataFilters`-shaped collection exists under either `v1alpha` or `v1beta`. Documented as a
  hard blocker in README and ROADMAP, the same way iOS/Android data streams and Search Console links
  already are. This closes out 0.7's GA4 coverage milestone.

## 0.7.0

### Minor Changes

- 8a084f7: Adds GA4 property and stream settings as config: `ga4.dataRetention`, `ga4.googleSignals`, and
  `ga4.enhancedMeasurement.{scrollsEnabled, outboundClicksEnabled, siteSearchEnabled,
videoEngagementEnabled, fileDownloadsEnabled, formInteractionsEnabled}` (the last one scoped to the
  stream found via the new `ga4.streamWebsiteUrl`, which looks up an existing web data stream by URL
  without creating one). These settings have no create/delete lifecycle, so `plan`/`drift`/`apply`
  diff them directly against GA4's live property/stream state rather than treating them as resources.
- e3d02a2: A tag's `trigger`/`exceptTrigger` can now reference GTM's built-in triggers ("All Pages",
  "Initialization - All Pages") by name, resolved to their fixed numeric GTM ids rather than looked
  up in `gtm.triggers`, since GTM never returns these from `triggers.list`. This unblocks a
  `googleTag` tag firing on GTM's own initialization trigger, without pasting a numeric id into
  config.
- 02309d2: Adds `ga4.audiences`: GA4 audience definitions as create/update/archive resources, with a
  recursive `and`/`or`/`not`/`dimensionOrMetric`/`event` filter tree. `membershipDurationDays`,
  `exclusionDurationMode`, and `filterClauses` are immutable once created; `plan` fails with an
  error naming the field rather than attempting a PATCH GA4 would reject. Validation normalizes a
  clause's filter into the `and`-of-`or`s shape GA4 requires at the top level, so a single condition
  can be written as a bare leaf without knowing about that requirement.
- 42c5fcc: Adds `ga4.eventCreateRules`/`ga4.eventEditRules`: GA4 event create/edit rules as create/update/
  delete resources, nested under the web data stream resolved from `ga4.streamWebsiteUrl`. A create
  rule's config key is its `destinationEvent`; an edit rule's config key is its `displayName`. Both
  support a real delete, unlike `ga4.audiences`. An edit rule's `processingOrder` is read-only
  through the API and isn't part of config.

  Adds `ga4.calculatedMetrics`/`ga4.channelGroups`: GA4 calculated metrics and channel groups as
  property-scoped create/update/delete resources. A calculated metric's config key is its immutable
  `calculatedMetricId`; a channel group's config key is its `displayName`, like `ga4.audiences`. Both
  support a real delete.

### Patch Changes

- 93b2393: Fixes `ga4.streamWebsiteUrl` lookup to ignore a trailing slash, and makes its "stream not found"
  error list the web stream URLs that actually exist on the property. `plan`/`apply` also now print
  which GA4 settings changed, not just that some did.
- a9668e7: Adds a remediation hint for `FAILED_PRECONDITION` errors on `ga4.googleSignals`: Google Signals
  must be activated on the property through the GA4 UI once before its state can be changed via
  config. Documents the same requirement in the README.

## 0.6.0

### Minor Changes

- fff3ac5: Add `extends:` config composition: a config can pull in `events:`, `gtm.{variables,triggers,tags,folders}:`,
  and `ga4.{dimensions,metrics,keyEvents}:` entries from other YAML files, for shared conventions or
  reusable packs. Resolved in `loadConfig`, so every command supports it automatically. The root
  config always wins over an extends target, and a collision between two extends targets is a
  validation error. Validation errors on merged-in content point at the file and line they actually
  came from.
- f0af425: Add `gtm-code generate`, emitting typed event helpers from `events:`: an `EventName` union, one
  params interface per event, an `EventParams` map, and a `track<E extends EventName>(event, params)`
  function that pushes `{ event, ...params }` onto `window.dataLayer`. Prints to stdout by default;
  `--out <path>` writes it to a file.
- 8680ede: Add `gtm-code docs`, generating a Markdown data dictionary from `events:`: one section per event
  with its description, key-event/consent flags, and a parameter table (type, required, custom
  dimension). Prints to stdout by default; `--out <path>` writes it to a file.
- b9a7764: Add event packs: `packs/ecommerce.yaml` and `packs/recommended.yaml`, `extends:`-able GA4
  recommended events with their GA4-specified parameters. Added a `type: items` event parameter for
  GA4's ecommerce item array; `gtm-code generate` emits it as `Item[]` backed by a shared `Item`
  interface. Also narrowed the reserved-parameter-name lint so `currency` is only rejected when
  marked `dimension: true`, GA4 reserves it for custom dimension/metric creation, not for its own
  recommended events that require it as a standard parameter.
- 623e511: Add a GA4 limits and naming linter to `validate`. Catches reserved event names and prefixes,
  reserved parameter names and prefixes, invalid name characters, the 40-character name cap, the
  25-parameter-per-event cap, and the 50-event-scoped-custom-dimension-per-property cap, all offline
  before `apply` would otherwise hit them mid-run or have GA4 silently reject or scrub the data.

## 0.5.0

### Minor Changes

- 052149c: Extend protected resources to GA4. `protected: true` on a `ga4.dimensions`/`metrics`/`keyEvents`
  entry now needs `--allow-destroy-protected` before `apply` deletes it, tracked in
  `.analytics/state.json` since GA4 has no field of its own to stamp the flag into (GTM resources
  already worked this way).
- 694b6b8: Add consent settings, consent/PII validation, and protected resources.

  - `gtm.tags.*.consent` and `events.*.consent` map to GTM's per-tag `consentSettings`, and a bare
    `consentInit` trigger type is now supported for firing a default-consent tag before everything
    else.
  - Validation now fails when a `ga4Event`/`googleTag` tag, or an `events.*` entry (which compiles
    to one), has no `consent` block, and when an event parameter name suggests personal data
    (`email`, `phone`, `address`, and similar).
  - `protected: true` on a GTM resource requires `--allow-destroy-protected`, on top of
    `--allow-destroy`, before `apply` deletes it. GA4 resources aren't covered yet.

## 0.4.0

### Minor Changes

- 6b2b557: Add `exceptTrigger` on `gtm.tags` entries, mapping to GTM's blocking-trigger mechanism
  (`blockingTriggerId`). Works the same way `trigger` already does: validated against declared
  triggers, ordered in the dependency graph, applied and read back through `plan`/`apply`/`pull`.
- 0e8b4e5: Add `gtm.folders` as a new GTM resource kind, with an optional `folder` field on variables,
  triggers, and tags. Maps to GTM's `parentFolderId`. Ownership-tracked and dependency-ordered like
  any other kind, and supported end to end by `plan`/`apply`/`pull`/`--from-export`.
- b4ad582: Add most remaining GTM trigger, variable, and tag types (page view, click, timer, trigger groups,
  constant, custom JavaScript, lookup/regex tables, cookie, custom HTML, custom image, and more), tag
  firing behavior (`priority`, `firingOption`, `scheduleStart`/`scheduleEnd`, `setupTags`/
  `teardownTags`), and regex matching on custom-event triggers (`eventNameMatchType: 'regex'`).
  Conversion linker and community-gallery template tags, and custom templates, are still not covered.
- b8be458: Add `gtm.builtInVariables` config, so `plan`/`apply`/`drift` can enable GTM built-in variables
  (`Click Text`, `Page Path`, and the rest of the click/page/form/error/history/debug set). It only
  enables variables; one not listed in config is left alone.

### Patch Changes

- 9dd1994: Fix `gtm-code adopt`, which was implemented and tested but never registered in the CLI, so the
  command didn't actually run.

## 0.3.0

### Minor Changes

- 6500c54: Milestone 0.3: adopt an existing setup.

  - `gtm-code pull` reverse-generates YAML from a live GTM container/GA4 property, with
    `--resource <kind>:<id>` for a single resource and `--from-export <path>` to read a GTM UI
    container export instead of calling the API.
  - `gtm-code adopt <kind>:<id>` stamps ownership on a resource already pulled into the config, so
    `plan`/`apply` recognize it as managed.
  - `gtm-code diff <fileA> <fileB>` compares two config files offline, no network calls.
  - `gtm-code drift` checks whether live state has diverged from config, exit 1 if it has — meant
    for a scheduled CI job.
  - `googleTag` tags now map `configParameters` and `trigger` correctly, so GA4 configuration tags
    round-trip through `pull`/`apply` without dropping their config parameters or firing trigger.

## 0.2.0

### Minor Changes

- bf2d78a: Milestone 0.2: release and safety gates around apply.

  - `gtm-code publish` creates and publishes a GTM container version, and `gtm-code rollback`
    republishes the previous one.
  - `apply` refuses to run when the GTM workspace has an unresolved sync conflict, and now needs
    `--allow-destroy` on top of `--auto-approve` before it will delete anything.
  - GA4 state is tracked in git, guarded by a version check and an apply lock.
  - `plan` gained `--format json` and `--format markdown`, plus distinct exit codes for no changes,
    changes pending, and error. The output contract is documented in the README.
