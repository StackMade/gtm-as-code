# Roadmap

Where the project is, and what's planned next. Status reflects the actual CLI, not intent.

Milestones are ordered by dependency, not by appeal. Correctness gates come before breadth: a tool
that can express every GTM trigger type but can't safely re-run in CI is worse than one that covers
three trigger types and never destroys anything it shouldn't.

Milestone numbers are planning labels and don't track npm versions, which come from Changesets. See
[CHANGELOG.md](./CHANGELOG.md) for what each release contains.

## Done (0.1)

The core loop: declare config, preview, apply.

- `gtm-code init`, to scaffold a project
- `gtm-code validate`, an offline schema check
- `gtm-code plan`, diffing against live GTM and GA4 state
- `gtm-code apply`, which applies the diff and leaves unmanaged resources alone
- GTM: data layer variables, custom event triggers, GA4 event tags, Google tags
- GA4: custom dimensions, custom metrics, key events
- Google auth via ADC, service account, or Workload Identity Federation

Published to npm as `@stackmade/gtm-as-code`, with a companion GitHub Action at
[StackMade/gtm-as-code-action](https://github.com/StackMade/gtm-as-code-action).

## Cross-cutting constraints

Three facts shape everything below, and they are worth stating once instead of repeating in every
milestone.

Ownership is not one mechanism. GTM ownership is stamped into each object's `notes` field, or its
`description` for a GTM environment, which has no `notes`. GA4 has no equivalent metadata field, so
it falls back to `.analytics/state.json`. Every new entity type needs an ownership answer before it
can be managed, and they fall into three categories:

| Category | Mechanism | Examples |
|---|---|---|
| Stamped on the object | `notes` or `description` field | tags, triggers, variables, folders, GTM environments |
| State-tracked | `.analytics/state.json` | all GA4 resources |
| Toggle-only | no ownership needed, the resource is a setting rather than a thing we create | GTM built-in variables, GA4 property settings, enhanced measurement settings |

The notes mechanism has a known limitation: `notes` is editable in the GTM UI, so a human can break
ownership by clearing it. There is no API-level alternative. The mitigation is drift detection
(0.3), not a different mechanism.

API quota is a real ceiling. The GTM API allows 30 queries per minute per user, and every entity
type adds `apply` round trips. `apply` has no batching, backoff or retry: it fails fast on
`RESOURCE_EXHAUSTED`, and the fix is to wait out the minute.

The config is a tracking plan, not just an API wrapper. The `events:` block compiles down to GTM and
GA4 resources today. Everything in 0.6 exists because that block is also the only machine-readable
description of what the product measures, and that has uses beyond `apply`.

## Done (0.2): safe to run unattended

The gate for using this in CI at all. Nothing here was a new feature; all of it closed a way the
tool could be wrong.

- GA4 ownership tracked by committing `.analytics/state.json` instead of gitignoring it, so a CI
  runner starts with a known set of managed resources instead of an empty one
- State format versioning (`readState` rejects a version it doesn't understand) and a lock on
  `apply`'s write phase, so two concurrent `apply` runs can't interleave writes
- `gtm-code publish`, to create a GTM container version from the workspace `apply` wrote to and
  publish it, named after the current git commit
- Workspace conflict detection: `apply` refuses to proceed if the GTM workspace has changes it
  can't safely merge, most likely a human editing it in the UI
- `gtm-code rollback`, to republish the container version that was live before the current one
- `--allow-destroy`, required on top of `--auto-approve` for any `apply` that includes a delete
- `plan --format json` and `plan --format markdown`, and a three-way exit code (`0` no changes,
  `2` changes pending, `1` error) so CI can branch without parsing output

See README's [Output contract](./README.md#output-contract) for the stable JSON shape and exit
codes this milestone adds.

### The GitHub Action

The action is released and lives in its own repository,
[StackMade/gtm-as-code-action](https://github.com/StackMade/gtm-as-code-action), consumed as
`uses: StackMade/gtm-as-code-action@v0`. What follows is why it is shaped that way, and what this
repository still owes it.

It is a composite action, because that is the primitive: a reusable `workflow_call` workflow can
call an action, not the reverse, and a composite action drops into a job the caller already has
instead of dictating `runs-on`, `permissions` and job structure. If the job-level form is wanted
later, a `workflow_call` workflow wrapping the action is a thin addition.

It sits in a separate repository for one mechanical reason: git tags. This repository publishes an
npm package, and `npm version` writes tags into the same namespace an action tag would use. A repo
cannot cleanly carry both a `v0` that means "action major 0" and a `v0.2.0` that means "CLI
release". The split also gives the action its own README, which is what a Marketplace listing
renders, instead of the npm-oriented one. It costs a recurring chore, described under release
coordination below, and that chore is the design working rather than failing.

Version pinning is the decision that makes the action's tag mean anything. A consumer's `uses: ...@v0`
checks the action repository out at that tag with no build step and no `node_modules`, so the action
installs the CLI from the npm registry rather than running checked-out source. That creates two
version lines, and only one arrangement is honest: `action.yml` carries a `version` input whose
default is a hard-pinned version string, bumped when the action tag is cut. Running `@latest` from
inside the action would mean the major tag pins nothing, and a single breaking npm release would
break every pinned consumer.

Authentication is the caller's job. Callers run `google-github-actions/auth` or equivalent before
this step, and the action reads credentials from the environment. It must never accept a
service-account key as an action input, because that writes a credential into workflow inputs and,
from there, into logs and forks.

Its inputs are `command` (`validate`, `plan`, or `apply`), `version`, `config`, `environment`
(passed as `--env`, and mandatory from 0.9.0 whenever the config declares an `environments:` block),
`working-directory` (configs live under `analytics/`, and monorepos need it), `node-version`
(default 22), `auto-approve`, and `allow-destroy`. The last two default to false: an apply action
that auto-approves by default is a footgun in precisely the environment it runs in.

Outputs let a caller branch, gate an environment, or post the plan as a PR comment: `has-changes`
plus create, update and delete counts, and the rendered plan. This repository's half of that work is
done: `plan --format json` and `plan --format markdown` (see README's [Output
contract](./README.md#output-contract)) and `plan`'s three-way exit code are documented and treated
as stable, because the action in its own repository parses them. Wiring the action's own
`has-changes`/count/`plan` outputs to that contract is that repository's remaining work, not this
one's.

Releases are cut by tagging `vX.Y.Z` in the action repository and force-moving the `vX` tag onto it,
which is the convention consumers already expect from every other action.

Release coordination was called out here as the chore most likely to silently rot, and it did. It is
automated: publishing to npm fires a `repository_dispatch` at the action repository, which rewrites
the pinned default, commits, tags `vX.Y.Z`, and moves `vX`. What rotted was subtler than a forgotten
bump. The bump workflow pushed its tag with the default `GITHUB_TOKEN`, and GitHub does not run
workflows for events created with that token, so the tag push never triggered the workflow that
moved the major tag. `v0` sat on `v0.1.1` through eight releases while every `@v0` consumer silently
ran a CLI from the first week of the project. Fixed 2026-09-07 by moving the major tag inside the
bump workflow itself, where no second trigger is needed. The lesson worth keeping: an automated
release chore can rot more quietly than a manual one, because nobody is expecting to do anything.

## Done (0.3): adopt an existing setup

Until this shipped the tool only served greenfield containers, which is almost none of them.

- `gtm-code pull`. Reverse-generate YAML from a live container and property, in two modes: `pull`
  with no flags imports everything to bootstrap a config, `--resource <kind>:<id>` imports one
  named resource into an existing config. Deliberately read-only, so it can't write the ownership
  metadata `plan`/`apply` need on its own — `gtm-code adopt <kind>:<id>` is the separate write step
  that closes that gap.
- GTM container export ingest, as `pull --from-export <path>`. Reads a GTM UI container export
  (Admin -> Export Container) instead of calling the API — faster, permission-free, GTM only (no
  GA4 equivalent exists).
- Drift detection, as `gtm-code drift`. A read-only check with a non-zero exit when live state has
  diverged from config — the scheduled-CI counterpart to `plan`, and the mitigation (not a fix) for
  ownership notes being editable by hand.
- `gtm-code diff <fileA> <fileB>`. Config-to-config comparison, for reviewing a change without
  network access.

Also shipped alongside 0.3, requested by the first real adopter (PoliczProsto.pl) and blocking its
migration: `googleTag` configuration parameters and firing triggers. Built-in trigger names followed
in 0.4.

## Done (0.4): GTM coverage

Before this milestone the tool covered one variable type, one trigger type and two tag types, so
most real containers could not be expressed at all. Items were ordered by how many containers each
unlocks. One stays open and is marked below: custom templates from a `.tpl` file.

- Built-in variables — **done**. The click/page/form/error/history/debug set, and since 2026-12-22
  scroll depth, element visibility and video (`gtm.builtInVariables` in config), enable-only through
  `plan`/`apply`/`drift`, no ownership tracking — see the Configuration reference in README. AMP
  variables are left out: a web container rejects them.
- Trigger types — **done**. Page view, DOM ready, window loaded, click (all elements and links),
  form submission, scroll depth, element visibility, timer, history change, JavaScript error, custom
  event with regex matching, trigger groups. Bare types (`pageview`, `domReady`, `windowLoaded`,
  `click`, `linkClick`, `formSubmission`, `scrollDepth`, `historyChange`, `jsError`) need only their
  GTM `type` string; `elementVisibility`, `timer`, and `triggerGroup` carry fields of their own.
- Trigger exceptions — **done**. `exceptTrigger` on a tag maps to GTM's `blockingTriggerId`,
  alongside the existing `trigger`/`firingTriggerId`. Works for every tag type this tool supports,
  since both fields resolve through the same generic trigger-id helper.
- Variable types — **done**. Constant, custom JavaScript, lookup table, regex table, URL, cookie,
  DOM element, JavaScript variable, auto-event variables, Google tag settings.
- Tag types — **partly done**. Custom HTML, custom image and conversion linker are covered.
  Conversion linker (`gclidw`) was checked against the sandbox on 2026-12-22: its payload has
  `enableCrossDomain`, `linkerDomains` and `enableUrlPassthrough`, no Floodlight ids, contrary to
  what this item said before. Community-gallery templates followed: `gtm.templates` imports one
  by commit sha, tracks it in `.analytics/state.json`, and a `type: template` tag passes GTM's own
  parameter list through. The import call and the tag's `cvt_<galleryTemplateId>` type were probed
  against the sandbox on 2026-12-22.
- Tag firing behavior — **done**. Priority, once-per-event/page/unlimited, scheduling
  (`scheduleStart`/`scheduleEnd`), and tag sequencing (`setupTags`/`teardownTags`, cross-referenced
  and dependency-ordered like `trigger`/`exceptTrigger`). "Once per ever" isn't a GTM firing option —
  the API only has unlimited/once-per-event/once-per-page (GTM's own "once per page" wording is
  `ONCE_PER_LOAD`).
- Folders — **done**. `gtm.folders` (variables/triggers/tags gain an optional `folder` field
  referencing a name declared there), maps to GTM's `parentFolderId`. Ownership-tracked (`notes`)
  and topologically ordered before the resources that reference it, same as any other kind.
  Covered end to end: schema validation, dependency graph, apply, pull, and export-ingest.
- Built-in trigger references. **Done.** A tag's `trigger`/`exceptTrigger` can reference GTM's
  built-in triggers ("All Pages", "Initialization - All Pages") by name, resolved to their fixed
  numeric ids (`src/providers/google/gtm/builtin-triggers.ts`) rather than looked up in
  `gtm.triggers`, since GTM never returns these from `triggers.list`. Live-verified
  2026-08-29 (`triggers.get` 404s for both known ids regardless, but a tag created with
  `firingTriggerId` set to either succeeds and reads back correctly). "Consent Initialization - All
  Pages" is a known third built-in trigger whose numeric id couldn't be confirmed through the API
  this way and isn't guessed at.
- Custom templates from a `.tpl` file. Managing template code as files in the repo, which is where sandboxed JavaScript
  belongs anyway. **Blocked, not a skipped-on-purpose gap like conversion linker.** The `templates`
  collection itself works fine (live-verified: `POST .../templates` with a `templateData` string in
  GTM's own `.tpl` export format returns a `templateId`), but attaching a tag to a template failed
  every combination tried: `type` set to the template's declared `___INFO___.id`, to
  `cvt_<accountId>_<containerId>_<templateId>`, and a `vendorTemplate.key.publicId` field, all
  rejected with `vendorTemplate.key: Unknown entity type`. The real linkage GTM's UI produces isn't
  reproducible from a `.tpl` file's declared fields alone; needs either a real UI-exported example
  tag payload to compare against, or GTM support docs this session didn't have access to.

## Done (0.5): Consent Mode v2 and governance

The highest-value config-shaped feature that isn't coverage. Consent settings are legally required
in the EEA, tedious and error-prone to set per tag in the UI, and reviewed by people who would
rather read a diff than click through 40 tags.

- A `consent:` block. **Done, via existing primitives, not new syntax.** A bare `consentInit`
  trigger (live-verified: `{name, type: 'consentInit'}`, no configurable fields) fires before
  everything else, and a per-tag/per-event `consent: {status, types}` field maps to GTM's
  `consentSettings` (live-verified shape: `{consentStatus: 'needed', consentType: {type: 'list',
  list: [{type: 'template', value: '<type>'}]}}` when `needed`, `{consentStatus: 'notNeeded'}`
  otherwise; `types` isn't accepted when `notNeeded`). A config author writes an ordinary
  `consentInit` trigger plus a `customHtml` tag that calls `gtag('consent', 'default', ...)`; no
  dedicated "consent initialization tag" object exists in the GTM API to compile to.
- Consent lint. **Done.** `gtm.tags` entries of type `ga4Event`/`googleTag`, and every `events.*`
  entry (which compiles to a `ga4Event` tag), fail validation without a `consent` block. Other tag
  types aren't checked: there's no reliable way to tell from `type` alone whether a `customHtml` or
  `customImage` tag loads something that needs consent.
- PII lint. **Done.** Event parameter names are checked against a list of substrings that suggest
  personal data (`email`, `phone`, `address`, `ssn`, `password`, and more; see `PII_NAME_PATTERNS`
  in `src/config/schema.ts`). A substring list is a heuristic, not a guarantee: it won't catch every
  PII-shaped name, and it can flag a legitimate name that happens to contain one of the patterns.
- Protected resources. **Done.** `protected: true` on a `gtm.variables`/`triggers`/`tags` entry is
  stamped into GTM's `notes` field alongside ownership metadata, so it survives even after the
  resource is removed from config. `ga4.dimensions`/`metrics`/`keyEvents` have no equivalent field,
  so their flag lives in `.analytics/state.json`'s `protectedResources` list instead. Either way,
  deleting a protected resource needs `--allow-destroy-protected` in addition to `--allow-destroy`.

## Done (0.6): the tracking plan as a product

Everything here reads the config and produces something other than an API call. Cheap to build
relative to its value, because the data is already there.

- GA4 limits and naming linter, inside `validate`. Done. Reserved event names and prefixes,
  reserved parameter names and prefixes (`ga_*`, `firebase_*`, `google_*`, `gtag.*`), the
  letters/digits/underscore-starting-with-a-letter name pattern, the 40-character name cap, the
  per-event 25-parameter cap, and (checked in `compile.ts` once `events.*` has expanded, since
  hand-written and event-derived dimensions share one budget) the 50-event-scoped-custom-dimension
  cap per property. All limits verified against Google's current published docs, not recalled from
  training data. `snake_case` naming was deliberately left unenforced: it's a convention, not an
  API-enforced limit, and a hard-fail linter would break real configs and CI on a minor version
  bump. All offline, zero API cost, and it catches at review time what would otherwise fail
  mid-`apply` or get silently rejected/scrubbed by GA4.
- `gtm-code docs`. Done. Generates a Markdown data dictionary from `events:`: one section per event
  with description, key-event/consent flags, and a parameter table. Stdout by default, `--out` to
  write a file. HTML output dropped from the original scope: Markdown renders fine on GitHub/GitLab
  and in most wikis, and a second output format is easy to add later if someone needs it. Every
  analytics team maintains this by hand in a spreadsheet that is wrong within a month.
- `gtm-code generate`. Done. Emits an `EventName` union, one params interface per event, an
  `EventParams` map, and a `track<E extends EventName>(event, params)` function that pushes
  `{ event, ...params }` onto `window.dataLayer`. Stdout by default, `--out` to write a file. So a
  typo in an event name, or a missing required parameter, is a compile error rather than missing
  data in GA4.
- Config composition. Done. `extends: <path|array>` at the config root, resolved in `loadConfig`
  before validation runs, so every command gets it without per-command changes. Merges
  `events:`/`gtm.{variables,triggers,tags,folders}:`/`ga4.{dimensions,metrics,keyEvents}:` from the
  target files; root wins over an extends target, and two extends targets colliding on the same
  entry is a validation error rather than silent last-wins. An extends target can't set identity or
  credential fields (`version`, `project`, `google.*`, `gtm.builtInVariables`), so a shared pack
  never carries another repo's account IDs. `ParsedConfig` gained an `origins` map from entry to the
  file it was actually defined in, so a validation error on merged-in content still points at the
  right file and line instead of the root config's.
- Event packs. Done. `packs/ecommerce.yaml` and `packs/recommended.yaml`, `extends:`-able GA4
  recommended events with their GA4-specified parameters. Added `type: items` to `EventParameterDef`
  for GA4's ecommerce item array (`generate` emits a shared `Item` interface), and narrowed the
  reserved-parameter-name check so `currency` is only blocked when marked `dimension: true`, since
  it's reserved for custom dimension/metric creation, not for GA4's own recommended events that
  require it as a standard parameter.

## Done (0.7): GA4 coverage

The Admin API surface well beyond custom dimensions. Each item is state-tracked ownership, so 0.2's
GA4 hardening is a hard prerequisite for all of it.

- Data streams and enhanced measurement. **Partially done.** `ga4.streamWebsiteUrl` looks up an
  existing web stream by URL (this tool never creates or deletes streams), and
  `ga4.enhancedMeasurement.{scrollsEnabled, outboundClicksEnabled, siteSearchEnabled,
  videoEngagementEnabled, fileDownloadsEnabled, formInteractionsEnabled}` diffs against the stream's
  live `enhancedMeasurementSettings` and applies via `plan`/`apply`, following the settings-diff
  model below rather than the create/update/delete `Resource` model, since a stream's enhanced
  measurement flags have no lifecycle of their own. `ga4.measurementProtocolSecrets` models secrets
  as stream-scoped create/update/delete `Resource`s (confirmed live 2026-08-30: `v1beta`, unlike
  event create/edit rules). Creating one has a real GA4 precondition this tool can't satisfy through
  the API (the property's User Data Collection Acknowledgement must be attested through the UI
  first), surfaced as a remediation hint on `FAILED_PRECONDITION` rather than a bare status code.
  `google.ga4.measurementId` is now derived from `streamWebsiteUrl`'s resolved web stream when not
  set explicitly, closing the gap that needed pasting it into config by hand. iOS/Android streams
  are **blocked**, not open: the GA4 Admin API refuses to create `ANDROID_APP_DATA_STREAM`/
  `IOS_APP_DATA_STREAM` outright (confirmed live 2026-08-30, "To create app streams, use the
  Firebase API"), so `ga4.dataStreams` as a managed resource isn't implementable through this API.
- Property settings. **Done.** `ga4.dataRetention`, `ga4.googleSignals` and `ga4.attributionSettings`
  diff against the property's live `dataRetentionSettings`/`googleSignalsSettings`/
  `attributionSettings` and apply via `plan`/`apply`. All three are property-level settings with no
  create/delete lifecycle, so they're diffed directly against GA4's live state
  (`src/providers/google/ga4/settings.ts`) rather than modeled as `Resource`s; `googleSignalsSettings`,
  `attributionSettings` and a stream's `enhancedMeasurementSettings` live under the GA4 Admin API's
  `v1alpha`, not `v1beta` like everything else this tool touches (confirmed live 2026-08-29 for the
  first two, 2026-08-31 for `attributionSettings`: all 404 on `v1beta`), so `Ga4Client` routes each
  request to the version it actually lives under. `attributionSettings` accepts
  `reportingAttributionModel`, `acquisitionConversionEventLookbackWindow` and
  `otherConversionEventLookbackWindow`; `adsWebConversionDataExportScope` is excluded, confirmed live
  to reject being PATCHed back to its own current value. Internal and developer traffic filters are
  **blocked, not this tool's gap**: confirmed live 2026-08-31 that no `dataFilters`/
  `internalTrafficRules`/`internalTrafficFilters` (or similar) collection exists under either
  `v1alpha` or `v1beta`, so, like Search Console links below, there's no API for this tool to call;
  internal/developer traffic stays GA4-UI-only.
- Audiences. **Done.** `ga4.audiences` models audiences as create/update/archive `Resource`s (GA4's
  API has no `delete`, only `archive`). `membershipDurationDays`, `exclusionDurationMode`, and
  `filterClauses` are immutable once created; `plan` fails loudly, naming the field, rather than
  silently no-op-ing or letting GA4's own error surface unexplained. The filter expression tree
  (`and`/`or`/`not`/`dimensionOrMetric`/`event`, recursive; `sequenceFilter` not implemented) is
  normalized at validation time into the shape GA4 actually requires: confirmed live 2026-08-29 that
  the top-level expression must be an `andGroup` whose direct children are each an `orGroup`, so a
  config author can write a single bare condition and never see that requirement. Also confirmed
  live: `sessionCount`/`eventCount` aren't valid audience filter fields even though they're valid
  GA4 dimensions/metrics elsewhere, and an archived audience drops out of `list()` entirely, so no
  extra archived-filtering logic was needed beyond the existing `archivable` handling.
- Event create and modify rules. **Done.** `ga4.eventCreateRules`/`ga4.eventEditRules` model server-
  side event rewriting as create/update/delete `Resource`s, nested under a data stream rather than
  the property (confirmed live 2026-08-29: both 404 on `v1beta`), so both require
  `ga4.streamWebsiteUrl`, following the precedent `enhancedMeasurement` set for stream-scoped config.
  Unlike audiences, GA4 supports a real `DELETE`, no archive step. A create rule's config key is its
  `destinationEvent` (it has no separate label field); an edit rule's config key is its
  `displayName`. Also confirmed live: optional fields left unset (`sourceCopyParameters`, `negated`)
  are omitted on the wire rather than sent as `false`, so the reverse mapper omits them too, and an
  edit rule's `processingOrder` is read-only, GA4 rejects it in any `updateMask`, so it's never part
  of config and reordering rules isn't supported. `pull` only fetches these two kinds when the
  property has exactly one web data stream to resolve to.
- Calculated metrics and channel groups. **Done.** `ga4.calculatedMetrics`/`ga4.channelGroups`
  model both as property-scoped create/update/delete `Resource`s (v1alpha, confirmed live
  2026-08-29: both 404 on `v1beta`), unaffected by `streamWebsiteUrl`. A calculated metric's
  config key is its `calculatedMetricId`, GA4's immutable identifier; unlike every other kind, GA4
  requires it as a create-time query parameter, not a body field, since the body field itself is
  output-only. This needed a new mechanism in `Ga4Client.create` (`createIdParam` on a `KINDS`
  entry, plus an explicit id argument the caller supplies since it can't be read back out of an
  output-only body field). Also confirmed live: `metricUnit` is mutable after creation, despite
  nothing in GA4's docs saying so either way. A channel group's config key is its `displayName`,
  like `ga4.audiences`; its `groupingRule[].expression` follows the same `and`-of-`or`s top-level
  nesting GA4 requires of an audience filter, normalized the same way so a bare single condition is
  enough. Its leaf `filter` has no `dimensionOrMetric`/`event` wrapper, just `fieldName` plus a
  `string` or `inList` match, and neither supports `caseSensitive` (confirmed live GA4 rejects it
  outright, unlike an audience's dimensionOrMetric filter). Valid `fieldName` values turned out to
  use an undocumented `eachScope`-prefixed convention (`eachScopeSource`, `eachScopeMedium`,
  `eachScopeCampaignId`, and similar), discovered only by reading GA4's own pre-existing "Default
  channel group" and confirming variants by trial; this tool doesn't validate `fieldName` against
  that set, a wrong value surfaces as GA4's own error on apply. Both kinds support a real `DELETE`,
  no archive step.
- Search Console link. **Blocked, not this tool's gap.** The GA4 Admin API's discovery document
  (both `v1alpha` and `v1beta`, confirmed live 2026-08-29) has no `searchConsoleLinks` resource at
  all, unlike `bigQueryLinks`/`firebaseLinks`/`googleAdsLinks`/`adSenseLinks`/`searchAds360Links`/
  `displayVideo360*`, which do exist. Search Console linking is GA4-UI-only; there is nothing for
  this tool to call. Revisit if Google ever adds the endpoint. Google Ads and BigQuery links are deliberately excluded, and not planned for
  any later milestone either.

## Done (0.8): verify against reality

Everything before this verifies that the configuration is what was declared. This verifies that the
data is. Moved ahead of environments/scale: it is a correctness gate, the same category as 0.2/0.3,
not breadth, and this roadmap orders correctness gates before breadth on principle. Nothing in it
depends on multi-environment or multi-container support existing first.

Shipped 2026-09-02 and live-verified 2026-09-07 against the sandbox property, the bar every other
milestone here was held to. The `runReport` shapes are confirmed against real responses:
`eventName`/`eventCount` for event counts, a `customEvent:{parameter}` dimension filtered by
`eventName` for parameter checks, and `returnPropertyQuota`, which does return `tokensPerDay` on a
standard non-360 property (200,000 tokens/day). An unregistered `customEvent:` dimension answers
`INVALID_ARGUMENT`, which is the signal `verify` classifies as "not registered".

One caveat came out of that pass and is not a bug in this tool: the Data API's dimension schema is
eventually consistent. A custom dimension created through the Admin API answered `INVALID_ARGUMENT`,
then `200`, then `INVALID_ARGUMENT` again for the same query within a few minutes. So a `verify` run
immediately after `apply` can report a parameter as not registered when it is; the message says so.

- `gtm-code verify`. Query the GA4 Data API for the declared events over the last N days and report
  which ones have never been received, or are missing declared parameters. It needs a different API
  and scope than the Admin API work above, hence its own milestone. This is the check the GTM UI
  cannot give you: config can be perfect while the site never fires the event. Parameter checking is
  limited to `dimension: true` parameters — the Data API has no way to query an event parameter that
  isn't registered as a GA4 custom dimension; unregistered parameters are reported as unverifiable
  rather than silently skipped.
- `gtm-code doctor`. Check credentials, API enablement, granted scopes, and quota headroom, and
  explain what's missing instead of failing mid-run.

## Done (0.9): environments and scale

Moved after verification on purpose: multi-environment, multi-container, and access-as-code were
speculative scope while no adopter had asked for a second container or property.

- An `environments:` block and `--env`. **Done.** A named set of overrides on top of the root config,
  resolved after `extends:` and before validation, so every command downstream sees an ordinary
  config with one container and one property. Only `google.gtm.{accountId,containerId,workspace}`,
  `google.ga4.{propertyId,measurementId}` and `ga4.streamWebsiteUrl` may differ per environment;
  anything else in an environment body is a validation error naming the path. `--env` is required
  whenever the block is present and refused when it is not, with no default: a config that declares
  environments is one where "which container am I about to write to" has more than one answer.
  `--env <path>`, which loaded an env file, became `--dotenv <path>` to free the name.
- GTM environments. **Done.** `gtm.environments` manages GTM's own environment objects, the ones
  that give a staging site its `gtm_auth`/`gtm_preview` snippet. They are container-level rather
  than workspace-level (confirmed live 2026-09-07 along with the rest of the payload), so `apply`
  writes them directly instead of staging them into the workspace `publish` later publishes.
  Ownership is stamped into `description`, since a GTM environment has no `notes` field; GTM's
  built-in `Live` and `Latest` carry no stamp and are never listed, updated, deleted or pulled.
  `enableDebug` is always written as a boolean, because GTM omits a false boolean from responses
  entirely and an absent field would otherwise diff against a declared `false` forever.
- Multiple containers and properties per config. **Covered by environments, not built separately.**
  One run targets one container and one property; several environments mean several runs. That is
  what `.analytics/state.json` already supported without a format change, since its keys are scoped
  by property id. A single run writing to several containers at once was deliberately not built: it
  would touch the diff, the dependency graph, the state lock, the plan output and every provider
  client, and no adopter has asked for it.

Also worth knowing before a large container: the GTM API allows **30 queries per minute per user**
(observed live as `RESOURCE_EXHAUSTED` / `rateLimitExceeded`, `defaultPerMinutePerUser`). A `plan`
plus `apply` cycle over a container with many resources can reach it; the fix is to wait out the
minute, not to retry immediately.

## Done since 0.9: correctness and security

These shipped as npm releases 0.9.1 to 0.11.2, outside any numbered milestone. The security items
share one threat model: a pull request changes files that a workflow then feeds to `gtm-code`.

- Preflight and output fixes (0.9.1). Dependency cycles fail `validate` and `plan` before any API
  call, and `apply` before any write. `plan` and `drift` count settings-only and built-in-variable
  changes, and offline `diff` reports setting declarations.
- Numeric ids (0.9.2). `google.gtm.accountId`, `google.gtm.containerId` and `google.ga4.propertyId`
  must be digits, because they go straight into API URL paths.
- Trigger filter conditions (0.10.0). `filter` on a trigger maps to the conditions GTM's editor
  calls "Some Clicks" or "Some Page Views", and `pull` and `drift` read it back. The mapping was
  checked against the Tag Manager API discovery document but has not been run against a live
  container yet. The `urlMatches` operator isn't supported.
- Interpolation allowlist (0.11.0). `${VAR}` resolves only `GTM_`, `GA4_` and `ANALYTICS_` names,
  plus names listed in `GTM_CODE_ALLOW_ENV`.
- Config boundaries (0.11.1, with clearer errors in 0.11.2). An env file can only set names the
  config may interpolate, `extends:` stays inside the git checkout, YAML parse errors no longer
  quote the source, and a `__proto__` key is rejected.

## Next: access as code

GTM user permissions and GA4 access bindings, moved out of 0.9. A mistake here becomes a security
incident rather than a wrong tag, so this gets its own milestone and its own guards.

Built, awaiting a live check. The `access:` block plans and applies a permission on this config's
container and a role binding on this config's property, per user, with mocked-client tests only.
Guards: revoking needs `--allow-revoke-access`, the running identity can't be listed, GTM account
administrators are refused, and dropping the block while state still tracks users fails `plan`.
Before release it needs one run against the sandbox container and property: grant, change, and
revoke a test user in each.

## 1.0

Stability, not features.

- Config schema versioning and `gtm-code migrate` between versions. The policy is set: `version`
  goes up only on a breaking format change, and an older CLI now asks for an upgrade when it meets
  a newer file. `migrate` is written together with version 2, since until then there is nothing to
  migrate.
- Rename support: done. A `moved:` entry says "this id used to be called that", so a rename is an
  update rather than a destroy-and-create.
- In the companion `gtm-as-code-action` repository, a GitHub Marketplace listing and a
  `workflow_call` reusable workflow wrapping the action for callers who want the job-level form.
- Documented API stability guarantees: done, see README's Stability section. There is no
  programmatic entry point, so the guarantees cover the config, `plan`'s JSON and exit codes,
  commands and flags, and the ownership stamps.

## After 1.0

- A runtime validation package. A small browser package that validates `dataLayer` pushes against
  the tracking plan during development, so a malformed event fails locally rather than silently
  producing bad data for a quarter. Separate npm package, separate release cycle: this is a second
  product surface, not a CLI flag.
- Providers beyond Google. The `src/providers/` layout anticipates it. Nothing is planned.
