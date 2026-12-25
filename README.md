# gtm-as-code

[![CI](https://github.com/StackMade/gtm-as-code/actions/workflows/ci.yml/badge.svg)](https://github.com/StackMade/gtm-as-code/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@stackmade/gtm-as-code)](https://www.npmjs.com/package/@stackmade/gtm-as-code)
[![Node version](https://img.shields.io/node/v/@stackmade/gtm-as-code)](./package.json)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

Google Tag Manager and GA4 configuration, managed as code. Declare your events, GTM resources, and
GA4 resources in a YAML file, review the diff with `plan`, and apply it, Terraform-style.

- Version-control your analytics setup and review changes in pull requests.
- Preview what would change before it happens.
- Deploy through CI/CD instead of clicking through the GTM UI.

## Status

Pre-1.0 and published on npm. Every command in the [CLI reference](#cli-reference) works, and the
GTM and GA4 payloads were verified against a real container and property, trigger `filter`
conditions included. Breaking changes can land in any 0.x release, so read [CHANGELOG.md](./CHANGELOG.md)
before upgrading. See [ROADMAP.md](./ROADMAP.md) and the
[Roadmap section below](#roadmap--not-yet-implemented) for what isn't built yet. Check there before
assuming a feature exists.

## Install

```bash
npm install -D @stackmade/gtm-as-code
```

Requires Node.js >= 22.

## Quickstart

Scaffold a config in the current project:

```bash
npx gtm-code init
```

You'll be prompted for your GTM account ID, GTM container ID, and GA4 property ID. All three are
numeric. The container ID is the number in the GTM URL, not the public `GTM-XXXXXXX` id. This
creates:

```
analytics/analytics.yaml
analytics/README.md
analytics/.env.analytics.example
```

`analytics/analytics.yaml` starts out empty, ready for you to fill in:

```yaml
# yaml-language-server: $schema=https://cdn.jsdelivr.net/npm/@stackmade/gtm-as-code@0/schema/analytics-v1.schema.json
version: 1

project:
  name: change-me

google:
  gtm:
    accountId: "${GTM_ACCOUNT_ID}"
    containerId: "${GTM_CONTAINER_ID}"

  ga4:
    propertyId: "${GA4_PROPERTY_ID}"

events: {}

gtm:
  variables: {}
  triggers: {}
  tags: {}

ga4:
  dimensions: {}
  metrics: {}
  keyEvents: {}
```

`analytics/.env.analytics.example` holds the IDs you gave `init`. Copy it to
`analytics/.env.analytics` (gitignored, see [State](#state)) with your real values, or set the same
variables in your CI environment. Every command picks that file up on its own: `.env.analytics`
first, then `analytics/.env.analytics`, both relative to the working directory, and `--dotenv <path>`
points at a different one. A variable already set in the environment always wins over the file, so a
CI `env:` block is never overridden by a stray checkout. The file can only set names the config may
interpolate (`GTM_`, `GA4_`, `ANALYTICS_`, or listed in `GTM_CODE_ALLOW_ENV`). The CLI ignores
other names with a warning, so `GOOGLE_APPLICATION_CREDENTIALS` has to come from the shell or the workflow.

Check the config offline, no Google credentials required:

```bash
gtm-code validate
```

```
✓ analytics/analytics.yaml parsed
✓ 0 events
✓ 0 custom dimensions
✓ 0 key events
✓ configuration valid
```

Once you're authenticated (see [Prerequisites](#prerequisites)), preview what would change in your
live GTM container and GA4 property:

```bash
gtm-code plan
```

```
GTM as Code

Google Tag Manager

+ create variable   form
~ update trigger    generate_lead
    triggerCondition: {...} → {...}
- delete tag         GA4 - old_tag

Google Analytics 4

+ dimension          form

Plan:
  2 to create
  1 to update
  1 to delete
```

And apply it:

```bash
gtm-code apply
```

`apply` runs the same diff as `plan`, prints a `⚠ DELETE` warning for every resource it's about to
remove, then asks for confirmation before doing anything. Pass `--auto-approve` to skip the prompt
in CI.

## Prerequisites

You need Node.js 22 or newer, and an existing GTM container and GA4 property. This tool manages
resources inside them; it does not create the container or the property itself.

Google credentials are resolved through the standard Application Default Credentials chain. Locally
that means `gcloud auth application-default login`. In CI, either point
`GOOGLE_APPLICATION_CREDENTIALS` at a service-account key file or configure Workload Identity
Federation.

You don't need to pick scopes yourself. `plan` requests read-only scopes (`tagmanager.readonly`,
`analytics.readonly`), `apply` requests edit scopes (`tagmanager.edit.containers`,
`analytics.edit`), and `publish` and `rollback` request `tagmanager.publish` and
`tagmanager.edit.containerversions`. A config with an [`access:`](#access-access) block adds the
user-management scopes; one without it requests exactly the scopes listed here.

## Configuration reference

The config file is looked up as `analytics.yaml` or `analytics/analytics.yaml` in the current
directory, or you can point at a specific file with `-c, --config <path>`.

### Editor support

The package ships a JSON Schema for the config file. With the
[YAML extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) for VS Code,
or any editor that uses `yaml-language-server`, put this comment on the first line of
`analytics.yaml` to get completion, hover docs and inline errors:

```yaml
# yaml-language-server: $schema=https://cdn.jsdelivr.net/npm/@stackmade/gtm-as-code@0/schema/analytics-v1.schema.json
```

`gtm-code init` writes this line for you. The `v1` in the file name is the config's `version`, and
`@0` follows the latest 0.x release of the package. The schema checks the file as written: keys,
types, enum values and required fields. It does not resolve `extends:`, `--env` or `${VAR}`
references, and it does not check names that point at other entries (triggers, tags, folders) or
the GA4 naming lints. `gtm-code validate` remains the full check.

### Environment variable interpolation

Any string value can reference an environment variable:

```yaml
accountId: "${GTM_ACCOUNT_ID}"
propertyId: "${GA4_PROPERTY_ID:-123456789}"   # with a default
```

Only names starting with `GTM_`, `GA4_` or `ANALYTICS_` resolve. Any other name fails validation
unless it is listed in `GTM_CODE_ALLOW_ENV` (comma-separated), for example
`GTM_CODE_ALLOW_ENV=CONTAINER_ID,SITE_URL`. Set that variable in the shell or in the workflow's
`env:` block. An env file cannot set it. The limit exists because `validate` and `plan` print config
values, so a pull request that could interpolate any variable could print a CI secret into the job
log.
The prefixes are the whole check, so don't give a real secret a `GTM_`, `GA4_` or `ANALYTICS_`
name (a Measurement Protocol secret as `GA4_API_SECRET`, say). The config could interpolate it.

A reference with no default that resolves to an unset variable fails validation. Keep real
account, container, and property IDs, and any secrets, out of the YAML. Put them in environment
variables instead, as `init`'s scaffold does.

### Renaming a resource (`moved:`)

The config key is a resource's identity, so changing it plans a delete of the old object and a
create of a new one. For a GA4 custom dimension that means the old one is archived and the new one
starts with no data. To rename instead, change the key and add a `moved:` entry:

```yaml
moved:
  - { kind: gtm.tag, from: "GA4 - lead", to: generate_lead }
  - { kind: ga4.dimension, from: plan, to: plan_type }
```

`plan` then shows one update, marked `(renamed from ...)`, and `apply` renames the object in place.
`kind` is the resource type that `plan --format json` prints. Once applied, the entry does nothing
and you can delete it.

`ga4.keyEvent`, `ga4.calculatedMetric` and `ga4.eventCreateRule` can't be renamed: GA4 does not let
you change the field their id comes from, or `apply` does not update it. Events can't be moved as a
whole either; move the trigger and tag an event compiles to one by one. `validate` rejects an entry
that repeats a `from` or a `to`, renames something to itself, or chains two renames; `plan` rejects
one whose `to` is not declared, whose `from` still is, or whose old and new names both exist live.

### Config composition (`extends:`)

A config can pull in `events:`/`gtm.{variables,triggers,tags,folders}:`/`ga4.{dimensions,metrics,keyEvents}:`
entries from other YAML files, for shared conventions or reusable packs:

```yaml
extends: ./packs/ecommerce.yaml
# or: extends: [./packs/ecommerce.yaml, ./packs/consent.yaml]
```

Paths resolve relative to the file that contains the `extends:` key, and an extends target can
itself extend further files. A target has to sit inside the git checkout that holds the config
(outside a checkout, inside the working directory), and validation rejects a symlink pointing out of it. The root config always wins: an entry it defines directly can't be
overridden by an extends target, and two extends targets can't define the same entry either, both
fail validation rather than picking one silently. An extends target may only contain the sections
listed above, nothing that identifies or authenticates a specific GTM/GA4 property (`version`,
`project`, `google.*`, `gtm.builtInVariables`), so a shared pack never carries another repo's
account IDs by accident. Validation errors on an entry pulled in this way point at the file and
line it actually came from, not the root config.

#### Event packs

`packs/ecommerce.yaml` and `packs/recommended.yaml`, shipped in this repo, are `extends:` targets
for GA4's recommended events. `packs/ecommerce.yaml` covers `view_item`, `add_to_cart`,
`begin_checkout`, `purchase`, and the rest of the ecommerce set, each with its GA4-specified
parameters, including the `items` array. `packs/recommended.yaml` covers `login`, `sign_up`,
`search`, and `share`. Both default consent to `{ status: needed, types: [analytics_storage] }`;
override an event in your own config to change that, root always wins.

```yaml
extends: ./node_modules/@stackmade/gtm-as-code/packs/ecommerce.yaml
```

### GTM environments

GTM's own environment objects, the ones that give a staging site its `gtm_auth`/`gtm_preview`
snippet. They are container-level rather than workspace-level, so `apply` writes them live instead
of staging them into the workspace `publish` later publishes:

```yaml
gtm:
  environments:
    staging:
      url: "https://staging.example.com"
      enableDebug: true
    qa:
      url: "https://qa.example.com"
```

The config key is the environment's name in GTM. Ownership is stamped into the object's
`description`, because a GTM environment has no `notes` field; that also means `description` is not
configurable, the same way `notes` is not for a tag. GTM's own built-in `Live` and `Latest`
environments carry no stamp, so this tool never lists, updates or deletes them.

This is separate from the config-level `environments:` block below, which is about which container
a run targets. The two are unrelated and can be used together or apart.

### Gallery templates

A tag type that GTM doesn't ship comes from a template in the
[Community Template Gallery](https://tagmanager.google.com/gallery/). Declare the template under
`gtm.templates`, then use it from a tag with `type: template`:

```yaml
gtm:
  templates:
    consent-mode:
      gallery: { owner: gtm-templates-simo-ahava, repository: consent-mode, version: 2363063bd8cac24c856273b3e2b4714b0b2587a5 }
      acknowledgePermissions: true
  triggers:
    consent init:
      type: consentInit
  tags:
    consent default:
      type: template
      template: consent-mode
      parameter:                       # GTM's own parameter list, passed through as written
        - { type: template, key: command, value: default }
      trigger: [consent init]
```

`gallery` names the GitHub repository the template lives in. `version` is a full 40-character
commit sha, and it has to be one of the versions listed in the repository's `metadata.yaml`. The
gallery doesn't import any other commit, and GTM answers an unlisted sha with "Not found or
permission denied".

`acknowledgePermissions: true` is required. Importing a template grants it the permissions it
declares, such as injecting scripts or reading cookies, so check them in the
gallery before adding the line. A reviewer then sees that grant in the pull request.

A template tag's `parameter` is the template's own field list in GTM's format: `type`, `key`, and
`value`, `list` or `map`. Each template defines its own fields, so `validate` checks only that shape,
not the field names. The quickest way to get them right is to set up the tag once in the GTM UI and
copy the `parameter` list from the API or a container export. When comparing with GTM, the order of
keyed entries doesn't matter; the entries of a `list` keep their order. `plan` shows the tag as `template: consent-mode`; `apply` imports the template first and then
writes the tag with the type GTM assigned it on import (`cvt_` and the template's gallery id).

How templates are tracked:

- A template has no `notes` field to carry an ownership stamp, so `apply` records each one it imports
  in `.analytics/state.json`, by GTM's `templateId`. Only templates recorded there are ever matched or
  deleted. A template added in the GTM UI is left alone, and so is a tag built from it.
- Each workspace imports its own instance of a template, so with two workspaces in one container
  (for example one per environment) a key records several ids, separated by spaces. Deleting the
  template in one workspace removes only that workspace's id.
- If the recorded template no longer exists in the container, `plan` shows it as a create.
- Removing a template from config deletes it, after the tags that used it are deleted or changed.
- Each gallery repository can be declared under one key only.
- A different `version` fails `plan`. Importing again would add a second copy of the template, not
  upgrade the first, so `gtm-code` doesn't do it. Upgrade the template in the GTM UI, then set
  `version` to the sha it now reports. The same goes for a changed `owner` or `repository`, which
  is a different template: give it a new key.
- Renaming a template's key with `moved:` (`kind: gtm.template`) only relabels the state entry.
  Nothing in GTM changes.

Templates written from a `.tpl` file on disk aren't supported, and neither is a template created
in the GTM UI. `pull` can't read templates or the tags built from them back from GTM, so a full
`pull` copies the existing `gtm.templates` block and every `type: template` tag into the config it
writes, as they were. `adopt` skips them.

### Environments

One tracking plan, several places to apply it. An `environments:` block declares named sets of
overrides on top of the root config, and `--env <name>` picks one:

```yaml
google:
  gtm:
    accountId: "${GTM_ACCOUNT_ID}"
    containerId: "${GTM_CONTAINER_ID}"      # the default, if no environment overrides it
  ga4:
    propertyId: "${GA4_PROPERTY_ID}"

environments:
  staging:
    google:
      gtm:
        containerId: "${GTM_CONTAINER_ID_STAGING}"
      ga4:
        propertyId: "${GA4_PROPERTY_ID_STAGING}"
    ga4:
      streamWebsiteUrl: "https://staging.example.com"
  production:
    google:
      gtm:
        containerId: "${GTM_CONTAINER_ID_PROD}"
      ga4:
        propertyId: "${GA4_PROPERTY_ID_PROD}"
    ga4:
      streamWebsiteUrl: "https://example.com"
```

```bash
npx gtm-code plan --env staging
npx gtm-code apply --env production --auto-approve
```

Only these paths may differ per environment, because everything else is the tracking plan itself and
sharing it is the point of the block:

| Path | |
|---|---|
| `google.gtm.accountId` | |
| `google.gtm.containerId` | |
| `google.gtm.workspace` | |
| `google.ga4.propertyId` | |
| `google.ga4.measurementId` | |
| `ga4.streamWebsiteUrl` | the site each environment actually runs on |

Anything else in an environment body is a validation error naming the path, rather than a silent
no-op.

`--env` is never optional once the block exists, and never guessed. A config that declares
environments is a config where "which container am I about to write to" has more than one answer,
and a default there is how a staging apply reaches production. Running without it fails and lists
the declared names.

One run covers one environment. To apply to several, run the command once per environment; the
resolution happens before validation, so every command downstream sees an ordinary config with one
container and one property, `state.json` included.

### Access (`access:`)

> Only partly checked against a live container. Listing GTM user permissions and the plan built
> from it were run against a sandbox container. Every write, and everything on the GA4 side, is
> built from Google's API reference and tested against mocked clients only. Try it on a sandbox
> container and property before pointing it at production.

`access:` declares who may use this config's GTM container and GA4 property:

```yaml
access:
  gtm:
    analyst@example.com: read            # read | edit | approve | publish, on this container only
  ga4:
    analyst@example.com: [analyst]       # one role or a list, on this property only
    lead@example.com: editor             # viewer | analyst | editor | admin | no-cost-data | no-revenue-data
```

Changes take effect when `apply` writes them. GTM user permissions are not part of the workspace, so
`publish` doesn't gate them and `rollback` doesn't undo them.

Emails are lower-cased. GA4 roles are Google's predefined roles: `analyst` means
`predefinedRoles/analyst`. `plan` shows each user as a `gtm.userPermission` or `ga4.accessBinding`
resource, with the email as its id, in all three output formats and in `drift`.

What it changes, and what it leaves alone:

- It changes only the users it manages. A user is managed when `access:` lists them, or when an earlier `apply`
  granted them access from this config and recorded them in `.analytics/state.json`. Everyone else
  with access is never listed, changed or revoked. Listing a user who already has access plans an
  update, or nothing if it already matches, and `apply` records them from then on.
  A recorded user who is no longer listed and has no access left, for example because someone
  revoked it in the Google UI, is dropped from the state file on the next `apply`.
- In GTM it changes only this container. `apply` reads the user's account record just before writing,
  replaces the entry for this config's container, and sends every other container entry and the
  account-level access back unchanged. A user new to the account is added with account access
  `user`. Revoking removes this container's entry. It never deletes the user from the account,
  because that would remove them from every container.
- In GA4 it changes only this property. `apply` creates, updates or deletes the user's property-level
  access binding. Account-level bindings are never read or written. Group bindings are ignored.

Guards:

- Revoking access, which is what removing a user from `access:` does, needs
  `--allow-revoke-access` on top of `--allow-destroy`.
- The identity `gtm-code` runs as can't appear in `access:`. It needs GTM account Administrator and
  GA4 Administrator rights to manage users, and a config change must not be able to lower them.
  `plan` reads that identity from the credential: `client_email` of a service-account key, the
  target of impersonated credentials, or the service account in
  `service_account_impersonation_url` for Workload Identity Federation. User credentials from
  `gcloud auth application-default login`, and Workload Identity Federation without
  impersonation, name no email. With those, a config that declares `access:` fails `plan`,
  because the check can't run. Impersonate a service account instead.
- A GTM account administrator can't be managed here, listed or not. `plan` fails naming the email,
  because a container permission doesn't limit an administrator.
- A managed GA4 user with more than one access binding on the property fails `plan`. Changing or
  revoking one binding would leave the other in place, so remove the extra one in GA4 first.
- Removing the whole `access:` block while `.analytics/state.json` still records users fails
  `plan`. Without the block nothing reads or revokes their access. Declare `access: {}` to plan the
  revokes.
- `access:` is root-only. An `extends:` target can't set it, and an `environments:` entry can't
  override it. With environments, the block applies to whichever container and property `--env`
  selects.

Scopes: with `access:` declared, `plan` and `drift` add `tagmanager.manage.users` and
`analytics.manage.users.readonly`, and `apply` adds `tagmanager.manage.users` and
`analytics.manage.users`. GTM has no read-only scope for user permissions, so `plan` holds a write
scope for them. It still makes no writes. `plan` lists GTM user permissions once per run, for the
whole account.

`plan` reads a section only when it lists users or `.analytics/state.json` still records users for
it. A config that manages only GTM users never lists GA4 access bindings, so it doesn't need the
GA4 Administrator role, and the other way round.

Listing GTM user permissions works with the account's User role. Granting, changing and revoking
need the Administrator role, and GTM answers a non-administrator with NOT_FOUND ("Not found or
permission denied") rather than PERMISSION_DENIED. Listing GA4 access bindings needs the GA4
Administrator role.

`pull` and `adopt` don't handle access. `pull` keeps an existing `access:` block as written and
does not generate one.

### Schema

```yaml
version: 1                     # the config format; only 1 exists. A newer one fails with a
                               # message to upgrade gtm-code

project:
  name: string

google:
  gtm:
    accountId: string          # digits only
    containerId: string        # digits only, not the public GTM-XXXXXXX id
    workspace: string          # optional, workspace id or display name (e.g. "Default Workspace")

  ga4:
    propertyId: string         # digits only
    measurementId: string      # optional, derived from ga4.streamWebsiteUrl's web stream if unset

environments:                  # optional, see Environments above; needs --env <name> once present
  <environment_name>:
    google:                    # only google.gtm.{accountId,containerId,workspace},
      gtm: {}                  # google.ga4.{propertyId,measurementId} and ga4.streamWebsiteUrl
      ga4: {}                  # may differ per environment
    ga4: {}

moved:                         # optional, see Renaming a resource above
  - { kind: string, from: string, to: string }

access:                        # optional, root config only, see Access above
  gtm:
    <email>: read | edit | approve | publish
  ga4:
    <email>: <role> | [<role>, ...]  # viewer | analyst | editor | admin | no-cost-data | no-revenue-data

events:
  <event_name>:
    description: string        # optional
    keyEvent: boolean          # optional
    parameters:
      <param_name>:
        type: string | number | boolean | items   # items is GA4's ecommerce item array
        dimension: boolean     # optional, also registers this parameter as a GA4 dimension
                                # (not allowed on a type: items parameter, GA4 dimensions are scalar)
        optional: boolean      # optional
    consent:                   # required: every event compiles to a ga4Event tag, which needs one
      status: needed | notNeeded
      types: [string, ...]     # required when status is needed, e.g. [analytics_storage]

gtm:
  builtInVariables: [string, ...]  # optional, GTM display names e.g. "Click Text", "Page Path"
  environments:
    <name>: { url: string, enableDebug: boolean, protected: boolean }
  templates:                   # community-gallery templates, see Gallery templates above
    <key>:
      gallery: { owner: string, repository: string, version: string }  # version: a 40-character sha
      acknowledgePermissions: true                                    # required
  folders:
    <name>: {}
  variables:
    <name>: { type: string, folder: string, protected: boolean, ... }
  triggers:
    <name>: { type: string, folder: string, protected: boolean,
               filter: [{ variable: string, operator: string, value: string, negate: boolean,
                          ignoreCase: boolean }, ...], ... }
      # a bare "consentInit" trigger (no extra fields) fires before every other trigger
      # filter (optional, on any trigger type) maps to GTM's filter: conditions that must all hold
      #   for the trigger to fire, e.g. a linkClick on { variable: "{{Click Element}}",
      #   operator: matchesCssSelector, value: ".nav a" }. variable is a {{…}} reference; operator
      #   is equals | contains | startsWith | endsWith | matchesRegex | matchesCssSelector |
      #   greaterThan | greaterOrEquals | lessThan | lessOrEquals; negate (optional) inverts it,
      #   so contains + negate: true is GTM's "does not contain"; ignoreCase (optional, matchesRegex
      #   only) is GTM's "matches RegEx (ignore case)"; value may be "" to match an empty variable
  tags:
    <name>: { type: string, trigger: [string, ...], exceptTrigger: [string, ...],
               setupTags: [string, ...], teardownTags: [string, ...], folder: string,
               protected: boolean, consent: { status: needed | notNeeded, types: [string, ...] }, ... }
      # trigger and exceptTrigger (optional, blocking triggers) reference trigger names above, or
      #   a reserved built-in trigger name ("All Pages", "Initialization - All Pages")
      # setupTags/teardownTags (optional) reference other tag names, mapping to GTM's
      #   setupTag/teardownTag tag sequencing
      # folder (optional, on variables/triggers/tags too) references a name under gtm.folders
      # protected (optional, on any gtm.* resource but a template) requires --allow-destroy-protected, on top of
      #   --allow-destroy, before apply may delete it
      # consent (required on ga4Event/googleTag tags) maps to GTM's consentSettings; types is only
      #   allowed when status is needed
      # type: conversionLinker takes linkerDomains: [string, ...] (turns on cross-domain linking)
      #   and urlPassthrough: boolean, both optional
      # type: template takes template: <key under gtm.templates> and parameter: [{ type, key,
      #   value | list | map }, ...], both required and allowed on no other type

ga4:
  dimensions:
    <name>: { scope: event | user, parameter: string, protected: boolean }
  metrics:
    <name>: { scope: event | user, parameter: string, measurementUnit: string, protected: boolean }
      # measurementUnit optional
  keyEvents:
    <name>: { protected: boolean }
      # a key event the API reports as not deletable fails plan, rather than being planned
      # as a delete that the API then rejects
  streamWebsiteUrl: string
    # the web data stream these stream-scoped settings apply to, looked up by URL, never created
  dataRetention: TWO_MONTHS | FOURTEEN_MONTHS | TWENTY_SIX_MONTHS | THIRTY_EIGHT_MONTHS | FIFTY_MONTHS
    # manages event data retention only, userDataRetention is untouched
    # THIRTY_EIGHT_MONTHS and FIFTY_MONTHS are only valid on GA4 360 properties
  googleSignals: GOOGLE_SIGNALS_ENABLED | GOOGLE_SIGNALS_DISABLED
    # Google Signals must already be activated on the property through the GA4 UI once;
    # this tool can only change its state after that, not activate it
  attributionSettings:
    reportingAttributionModel: string  # e.g. PAID_AND_ORGANIC_CHANNELS_DATA_DRIVEN
    acquisitionConversionEventLookbackWindow: string  # e.g. ACQUISITION_CONVERSION_EVENT_LOOKBACK_WINDOW_30_DAYS
    otherConversionEventLookbackWindow: string  # e.g. OTHER_CONVERSION_EVENT_LOOKBACK_WINDOW_90_DAYS
    # all three optional; only the fields present in config are diffed and updated
  enhancedMeasurement:
    scrollsEnabled: boolean
    outboundClicksEnabled: boolean
    siteSearchEnabled: boolean
    videoEngagementEnabled: boolean
    fileDownloadsEnabled: boolean
    formInteractionsEnabled: boolean
    # requires streamWebsiteUrl to be set
  audiences:
    <name>:
      description: string
      membershipDurationDays: number
      exclusionDurationMode: EXCLUDE_TEMPORARILY | EXCLUDE_PERMANENTLY  # optional
      eventTrigger: { eventName: string, logCondition: AUDIENCE_JOINED | AUDIENCE_MEMBERSHIP_RENEWED }  # optional
      protected: boolean  # optional
      filterClauses:
        - clauseType: INCLUDE | EXCLUDE
          scope: AUDIENCE_FILTER_SCOPE_WITHIN_SAME_SESSION | AUDIENCE_FILTER_SCOPE_WITHIN_SAME_EVENT
            | AUDIENCE_FILTER_SCOPE_ACROSS_ALL_SESSIONS
          filter:
            # exactly one of the following, and/or/not may nest recursively:
            and: [<filter>, ...]
            or: [<filter>, ...]
            not: <filter>
            dimensionOrMetric: { fieldName: string, atAnyPointInTime: boolean,
              string: { matchType: string, value: string, caseSensitive: boolean } |
              inList: { values: [string], caseSensitive: boolean } |
              numeric: { operation: EQUAL | LESS_THAN | GREATER_THAN, value: number } |
              between: { from: number, to: number } }
            event: { eventName: string, eventParameterFilterExpression: <filter> }  # eventParameterFilterExpression optional
  eventCreateRules:
    <name>:  # <name> is the rule's destinationEvent
      eventConditions:
        - { field: string, comparisonType: string, value: string, negated: boolean }  # 1-10, negated optional
      sourceCopyParameters: boolean  # optional
      parameterMutations:  # optional, up to 20
        - { parameter: string, parameterValue: string }
    # requires streamWebsiteUrl to be set
  eventEditRules:
    <name>:  # <name> is the rule's displayName
      eventConditions:
        - { field: string, comparisonType: string, value: string, negated: boolean }  # 1-10, negated optional
      parameterMutations:  # required, 1-20
        - { parameter: string, parameterValue: string }
    # requires streamWebsiteUrl to be set
  calculatedMetrics:
    <name>:  # <name> is the metric's calculatedMetricId (immutable once created)
      displayName: string
      metricUnit: STANDARD | CURRENCY | FEET | MILES | METERS | KILOMETERS | MILLISECONDS | SECONDS | MINUTES | HOURS
      formula: string  # e.g. "(eventCount / 2.0)"
      description: string  # optional
  channelGroups:
    <name>:  # <name> is the group's displayName
      description: string  # optional
      primary: boolean  # optional, only one channel group can be primary
      groupingRule:  # 1-50
        - displayName: string
          expression:
            # exactly one of the following, and/or/not may nest recursively:
            and: [<filter>, ...]
            or: [<filter>, ...]
            not: <filter>
            filter: { fieldName: string, string: { matchType: string, value: string } |
              inList: { values: [string] } }
  measurementProtocolSecrets:
    <name>: {}  # <name> is the secret's displayName; secretValue is server-generated, never in config
    # requires streamWebsiteUrl to be set; requires the property's User Data Collection
    # Acknowledgement to already be attested through the GA4 UI (Admin -> Data Settings -> Data
    # Collection). This tool can only create the secret after that, not attest it.
```

On `gtm.variables`, `gtm.triggers` and `gtm.tags` entries, `validate` checks `type` against the
types this tool can actually build a GTM payload for, and suggests the nearest name when it doesn't
recognize one, so an unsupported or misspelled type fails offline rather than part-way through an
`apply`. For tags it also checks `trigger`/`exceptTrigger`/`setupTags`/`teardownTags`, and for
triggers each `filter` condition's keys, its `{{…}}` variable and its operator.
Per-resource-type property shapes aren't validated yet: a `dataLayerVariable` missing its `variableName` still gets as
far as the API.

`gtm.builtInVariables` is enable-only: `plan`/`drift` report a name listed but not yet enabled
remotely, `apply` enables it. Names not in the config are left alone — enabling one by hand in the
GTM UI is never reported as drift, and `apply` never disables one. A name listed twice counts once.
The names are the ones the GTM UI shows, from the page, click, form, error, history, debug, scroll
depth, element visibility and video groups (see `src/providers/google/gtm/builtin-variables.ts`
for the exact list). Element visibility uses its UI names: `Percent Visible`, `On-Screen
Duration`, `First Time Visible`, `Last Time Visible`. AMP variables are not supported, because a
web container rejects them.

A tag's `trigger`/`exceptTrigger` can reference GTM's built-in triggers by name (`"All Pages"`,
`"Initialization - All Pages"`) without declaring them under `gtm.triggers`. These trigger objects
always exist in every container but are never returned by GTM's own `triggers.list`/`triggers.get`,
so a lookup against `gtm.triggers` can't resolve them, this tool maps the reserved name straight to
GTM's fixed numeric trigger id instead (see `src/providers/google/gtm/builtin-triggers.ts`). Only the
two names above are supported; `"Consent Initialization - All Pages"` is a known GTM UI trigger whose
numeric id couldn't be confirmed through the API and isn't guessed at.

`ga4.dataRetention`, `ga4.googleSignals`, `ga4.attributionSettings` and `ga4.enhancedMeasurement`
have no create/delete lifecycle, unlike dimensions/metrics/keyEvents. `plan`/`drift` compare the
declared value against GA4's live property/stream state and report a difference as an update;
`apply` PATCHes it, then reads the object back and compares the fields it just wrote. GA4 answers
some of these writes with a `200` that changes nothing on the property, so a mismatch is reported by
name and `apply` exits non-zero: everything else in the run applied, but a value GA4 refuses to set
would otherwise show up as the same pending update in every later `plan`. Drop such a field from
config, or set it through the GA4 UI where it belongs. A setting left out of config is never
touched, so enabling one by hand in the GA4 UI is never reported as drift. `dataRetention`,
`googleSignals` and `attributionSettings` are property-level and apply regardless of
`streamWebsiteUrl`; `enhancedMeasurement` is scoped to the
stream `streamWebsiteUrl` resolves to, so it requires that field. `googleSignals`,
`attributionSettings` and `enhancedMeasurement` live under the GA4 Admin API's `v1alpha`, not
`v1beta` like everything else this tool touches, since GA4 hasn't promoted them to `v1beta` yet;
this tool routes each request to the right version internally. `attributionSettings` accepts only
`reportingAttributionModel`, `acquisitionConversionEventLookbackWindow` and
`otherConversionEventLookbackWindow`; `adsWebConversionDataExportScope` is left out since it's an
Ads-linking concept GA4's own Attribution settings UI doesn't expose there either, and it rejected
being set back to its own current value when tried live.

Internal traffic and developer traffic filters have no public GA4 Admin API resource at all
(confirmed live: every plausible collection name under both `v1beta` and `v1alpha` 404s), so they
stay GA4-UI-only, alongside iOS/Android data streams.

`ga4.audiences` are create/update/archive `Resource`s like dimensions and key events, not
settings-diffed like the property/stream fields above, since GA4's Admin API has no audience `delete`,
only `archive`, and an archived audience drops out of `list()`. `membershipDurationDays`,
`exclusionDurationMode`, and `filterClauses` cannot be changed on an existing audience through the
API; `plan` fails with an error naming the field rather than attempting a PATCH GA4 would reject.
Only `description` (mapped from the config key's `<name>`, i.e. `displayName`) can be updated in
place. A `filter`'s `and`/`or`/`not`/`dimensionOrMetric`/`event` nesting is validated to have
exactly one of those keys set at each level; GA4 also requires every clause's top-level filter to
be an `and` of `or`s, which validation adds automatically, so a single bare condition
(`filter: { event: { eventName: ... } } }`) is enough and never needs writing out by hand.
`sequenceFilter` isn't implemented.

`ga4.eventCreateRules` and `ga4.eventEditRules` are also create/update/delete `Resource`s, but
nested under a data stream rather than the property (confirmed live 2026-08-29: both 404 on
`v1beta`), so both require `streamWebsiteUrl`. Unlike audiences, GA4 supports a real `DELETE` for
both, no archive step. A create rule's config key is its `destinationEvent` (it has no separate
label field, the same non-uniqueness caveat `ga4.keyEvents`' `eventName` already carries); an edit
rule's config key is its `displayName`. `comparisonType` accepts GA4's standard set
(`EQUALS`/`CONTAINS`/`STARTS_WITH`/`ENDS_WITH`/`GREATER_THAN`/`LESS_THAN`, their
`_CASE_INSENSITIVE`/`_OR_EQUAL` variants, and `REGULAR_EXPRESSION*`, web-stream only, not enforced
here). Edit rules also carry a GA4-assigned `processingOrder` (their evaluation order relative to
other edit rules on the same stream) that's read-only through this API (confirmed live that GA4
rejects it in any `updateMask`), so it's never part of config and never round-tripped back from a
`pull`; reordering rules isn't supported. `pull` only fetches these two kinds when the property has
exactly one web data stream to resolve to; with more than one, it skips them and prints why.

`ga4.calculatedMetrics` and `ga4.channelGroups` are property-scoped create/update/delete
`Resource`s (v1alpha, confirmed live 2026-08-29: both 404 on `v1beta`), unaffected by
`streamWebsiteUrl`. A calculated metric's config key is its `calculatedMetricId`, GA4's immutable
identifier (externally referenced as `calcMetric:{id}`); unlike every other kind's identity field,
GA4 requires it as a create-time query parameter rather than a body field, since the body field
itself is output-only. `metricUnit` is mutable after creation (confirmed live, despite there being
no field-level note in GA4's own docs saying so); `formula`, `description`, and `displayName`
(a separate, mutable label, distinct from the config key) are too. A channel group's config key is
its `displayName`, like `ga4.audiences`. `groupingRule[].expression` follows the same
`and`-of-`or`s top-level nesting GA4 requires of an audience filter, so a single bare `filter`
condition is enough and gets normalized automatically. Its leaf `filter` has no `dimensionOrMetric`/
`event` wrapper, just `fieldName` plus a `string` or `inList` match, and neither supports
`caseSensitive` (confirmed live GA4 rejects the field outright, unlike an audience's dimensionOrMetric
filter). Valid `fieldName` values use an undocumented `eachScope`-prefixed convention (e.g.
`eachScopeSource`, `eachScopeMedium`, `eachScopeCampaignId`) discovered by reading GA4's own
pre-existing "Default channel group"; this tool doesn't validate `fieldName` against that set; a
wrong value surfaces as GA4's own error on apply. Both kinds support a real `DELETE`, no archive
step; deleting the property's system-defined "Default channel group" isn't possible through the API
regardless.

`google.ga4.measurementId` no longer has to be set by hand. When it's absent, `plan`/`apply`/`drift`
derive it from `ga4.streamWebsiteUrl`'s resolved web stream (its `webStreamData.measurementId`), the
same lookup `enhancedMeasurement`/event create-edit rules already do. An explicit
`google.ga4.measurementId` still wins if both are present. `gtm-code diff` and other offline commands
(`validate`, `docs`, `generate`) never derive it, since they have no network access, so a `ga4Event`/
`googleTag` tag compiled there has no `measurementId` unless one is set explicitly in config.

`ga4.measurementProtocolSecrets` are stream-scoped create/update/delete `Resource`s (`v1beta`,
confirmed live 2026-08-30, unlike event create/edit rules which are `v1alpha`), so require
`streamWebsiteUrl` like they do. A secret's config key is its `displayName`; `secretValue` is
server-generated and output-only, so it's never read from or written to config, and this tool never
logs it. Creating one has a real precondition this tool can't satisfy through the API: the property's
User Data Collection Acknowledgement must first be attested through the GA4 UI (Admin -> Data
Settings -> Data Collection), confirmed live. `apply` surfaces GA4's `FAILED_PRECONDITION` with that
remediation hint rather than a bare status code.

GA4's Admin API refuses to create `ANDROID_APP_DATA_STREAM`/`IOS_APP_DATA_STREAM` data streams
outright (confirmed live 2026-08-30: `INVALID_ARGUMENT`, "To create app streams, use the Firebase
API"). This is a hard API boundary, not a gap in this tool, so `ga4.dataStreams` as a managed
resource isn't implemented. Existing app streams (created through Firebase) aren't read by `pull`
either; only web streams are touched, via `streamWebsiteUrl`.

Validation also catches:
- unknown top-level or nested keys (with a "did you mean" suggestion),
- a config key named `__proto__`,
- an account, container or property id that isn't all digits, since these go straight into Google
  API URL paths,
- a dependency cycle between variables, triggers and tags,
- the same resource id defined twice across `gtm.*` and `ga4.*`,
- a tag's `trigger` or `exceptTrigger` referencing a trigger name that doesn't exist,
- a tag's `setupTags` or `teardownTags` referencing a tag name that doesn't exist, or itself,
- a `folder` referencing a name not defined under `gtm.folders`,
- a `ga4Event` or `googleTag` tag (hand-authored, or compiled from `events.*`) with no `consent`
  block, since it would otherwise load a Google measurement script with no consent check,
- an event parameter whose name suggests personal data (`email`, `phone`, `address`, and similar).
  GA4 responds to PII in event parameters by deleting the data, not just rejecting the request.
- GA4 naming and limit violations: an event or parameter name that doesn't start with a letter or
  contains characters other than letters/digits/underscores, a name over 40 characters, a reserved
  event name (`page_view`, `click`, `first_visit`, and the rest of GA4's automatically-collected
  set), a reserved parameter name or prefix (`user_id`, `ga_*`, `firebase_*`, `google_*`, `gtag.*`),
  an event with more than 25 parameters, or (checked after `events.*` compiles, since hand-written
  and event-derived dimensions share one cap) more than 50 event-scoped custom dimensions.
  `currency` is only reserved when marked `dimension: true`, GA4's own recommended ecommerce events
  send it as a plain parameter.

## CLI reference

Global flags, available on every command:

| Flag | Description |
|---|---|
| `-c, --config <path>` | Path to the config file (default: auto-discovered) |
| `--dotenv <path>` | Load environment variables from this file (default: `.env.analytics` or `analytics/.env.analytics`, if present). Values already in the environment are not overwritten. Named `--dotenv`, not `--env-file`, because Node claims that one: it scans the whole command line for `--env-file` and exits before this CLI starts if the path is missing. This flag was called `--env` up to 0.8.4 |
| `-e, --env <name>` | Which entry of the config's [`environments:`](#environments) block to apply against. Required whenever that block is present, and rejected when it is not |
| `-v, --verbose` | Verbose output |
| `-q, --quiet` | Suppress non-error output |
| `-f, --format <type>` | `text`, `json`, or `markdown`. `plan`/`diff`/`drift`/`verify`/`doctor` support all three; other commands ignore it and print `text` |

### `gtm-code init`

Interactively scaffolds `analytics/analytics.yaml`, `analytics/README.md`, and
`analytics/.env.analytics.example`. If `analytics/analytics.yaml` already exists, asks before
overwriting. The generated config starts with a `# yaml-language-server` comment that points editors at the
JSON Schema (see [Editor support](#editor-support)).

### `gtm-code validate`

Parses and schema-checks the config offline, including whether every `gtm.*` `type` is one this tool
can build. It also rejects dependency cycles between variables, triggers and tags, including a
variable that references itself (`{{a}}` inside `a`). No Google API calls, no credentials needed.

### `gtm-code plan [--format text|json|markdown]`

Authorizes with read-only scopes, diffs your config against the live GTM container and GA4
property, and prints the result. Never creates, updates, or deletes anything.

See [Output contract](#output-contract) below for `--format json`, `--format markdown`, and exit
codes.

### `gtm-code diff <fileA> <fileB> [--format text|json|markdown]`

Compares two config files against each other (`fileA` as the baseline, `fileB` as desired), the
same way `plan` compares a config against live state. No network calls, no credentials needed. Exit
code `2` if the two files differ, `1` on a load/validation error, `0` if they resolve to the same
resources and setting declarations.

Settings (`ga4.dataRetention`, `googleSignals`, `attributionSettings`, `enhancedMeasurement`,
`streamWebsiteUrl`) and `gtm.builtInVariables` are reported separately from resource operations.
JSON includes an optional `configChanges` array with `path`, `before`, and `after`; an absent side
means the declaration was added or removed. These changes set `hasChanges: true` and exit code `2`,
while `counts` still counts resource operations only. Removing a setting declaration does not
reset it in Google, and removing a built-in variable declaration does not disable it.

### `gtm-code drift [--format json|markdown]`

The read-only, CI-friendly sibling of `plan`. Authorizes with the same read-only scopes, compares
live state against config, and reports whether they've diverged, without printing the full plan
detail `plan` does. Exit code `1` if drift is found (or on error), `0` if clean.

### `gtm-code apply [--auto-approve] [--allow-destroy] [--allow-destroy-protected] [--allow-revoke-access]`

Runs the same diff as `plan`, then executes it. Dependency cycles are rejected by `validate` and
`plan` before any API calls, and by `apply` before any writes. Deletes go first (environments, tags,
triggers, variables, then folders, the reverse of creation order), then creates in dependency order so a
tag can reference a trigger created in the same run, then updates. Prompts `Continue? [y/N]` unless `--auto-approve`
is passed. With no terminal attached there is nothing to answer that prompt, so `apply` declines and
says which flag it wanted rather than waiting: a scripted run passes `--auto-approve`, plus
`--allow-destroy` if the plan deletes anything.

`apply` only writes to the GTM workspace. Nothing reaches the live container until you run
`gtm-code publish`. The exception is [`access:`](#access-access): GTM user permissions are not
part of the workspace, so a grant or revoke takes effect as soon as `apply` writes it, and
`publish` and `rollback` don't cover it. Before writing anything, `apply` also checks whether the workspace has changes
it can't safely merge, most likely from someone editing the same workspace in the GTM UI, and
refuses to proceed if it finds any rather than overwriting them.

If the plan includes any deletes, `apply` refuses to run unless `--allow-destroy` is also passed,
even with `--auto-approve`. The two flags are independent on purpose: `--auto-approve` is the flag
your routine CI apply already uses, and a destructive change deserves its own opt-in rather than
riding along with it. This applies to GA4 deletes too, even though a GA4 custom dimension or metric
is archived rather than hard-deleted (key events are hard-deleted); `plan` prints all three as
`- delete`, so `apply` treats them the same way for this gate.

One GA4 delete never gets that far: a key event the Admin API reports as `deletable: false`.
Removing that one from config fails `plan` with a message naming it, instead of failing part-way
through `apply` on every run. Either leave the entry declared, which costs nothing when the event
never fires, or unmark it as a key event in the GA4 UI first, so the config change has nothing left
to delete. Default key events are the usual reason the API refuses a delete, but `plan` goes by the
flag, not by where the event came from.

A resource marked `protected: true` in config needs `--allow-destroy-protected` on top of
`--allow-destroy` before `apply` deletes it, even if `--allow-destroy` alone would otherwise cover
the rest of the plan. GTM resources carry the flag in their own `notes` field, alongside the
existing ownership metadata; GA4 has no such field, so its flag lives in `.analytics/state.json`
instead (see [State](#state)).

Revoking a user's access, a delete of a `gtm.userPermission` or `ga4.accessBinding`, needs
`--allow-revoke-access` on top of `--allow-destroy`. Access changes are written after everything
else in the run. See [Access](#access-access).

### `gtm-code publish`

Creates a GTM container version from the current workspace and publishes it. The version name and
notes are taken from the current commit (short SHA and subject line) when run inside a git
checkout, so the GTM version history stays readable against your commit history. Requires the
`tagmanager.publish` and `tagmanager.edit.containerversions` scopes (the latter is what
`workspaces:create_version` actually checks — `tagmanager.publish` alone 403s on it).

### `gtm-code rollback [--auto-approve]`

Republishes the container version that was live immediately before the current one. Prints both
versions and prompts `Continue? [y/N]` unless `--auto-approve` is passed. Does nothing to the
workspace or to `.analytics/state.json`; it only changes which already-existing version is live, so
it's close to free to run once `publish` has created a version history to roll back through.
Requires the same scopes as `publish`.

### `gtm-code pull [--resource <kindAndId>] [--out <path>] [--from-export <path>]`

Reverse-generates YAML from a live GTM container and GA4 property. It's the starting point for
putting an existing setup under this tool's management. Three modes, mutually exclusive: no flags pulls
everything into the resolved config; `--resource tag:generate_lead_tag` pulls one resource into the
existing config; `--from-export path.json` ingests a GTM UI container export (Admin > Export
Container) instead of calling the API, so it needs no GTM permissions at all. `--out` overrides
where the config is written (default: the resolved config path). Logical ids are derived by
slugifying each object's GTM name, with `_2`/`_3` suffixes on collisions. Asks before overwriting an
existing output file, except when pulling a single `--resource`, which merges in place. Requires the
same read-only scopes as `plan`, unless you're using `--from-export`.

### `gtm-code docs [--out <path>]`

Generates a data dictionary (Markdown) from `events:`: one section per event with its description,
key-event and consent flags, and a parameter table (type, required, custom dimension). Prints to
stdout by default; `--out` writes it to a file instead. Runs the same validate/compile pipeline as
`validate`, so a config that fails to validate fails `docs` too.

### `gtm-code generate [--out <path>]`

Generates typed event helpers from `events:`: a TypeScript `EventName` union, one params interface
per event, an `EventParams` map, and a `track<E extends EventName>(event: E, params: EventParams[E])`
function that pushes `{ event, ...params }` onto `window.dataLayer`. A typo in an event name or a
missing required parameter is a compile error in the consuming app rather than missing data in GA4.
When event names normalize to the same interface name, the generated interfaces get distinct
numeric suffixes. The shared `EventParams` name is also reserved; event keys in `track()` stay exact.
A `type: items` parameter emits as `Item[]`, backed by a shared `Item` interface (GA4's ecommerce
item fields) that's only emitted when at least one event uses it. Prints to stdout by default;
`--out` writes it to a file. Runs the same validate/compile pipeline as `validate`.

### `gtm-code adopt <kindAndId>`

Stamps ownership on a resource `pull` already brought into the config, so `plan`/`apply` start
treating it as managed. It's the one write in an otherwise read-only pull/adopt flow. Takes the same
`<kind>:<id>` argument as `pull --resource` (e.g. `tag:generate_lead_tag`). For GTM kinds
(`folder`/`variable`/`trigger`/`tag`/`environment`) it re-submits the matching live object with an
ownership marker in its `notes` field (`description` for an environment), with no functional change
to the object itself. For GA4 kinds it records the resource as managed in `.analytics/state.json`
instead, with no live write. The stream-scoped GA4 kinds (`eventCreateRule`, `eventEditRule`,
`measurementProtocolSecret`) need `ga4.streamWebsiteUrl` in the config, because `adopt` looks them
up on the same stream `plan` reads. Prompts `Continue? [y/N]` before writing either way, and there is no
flag to skip that: with no terminal attached, `adopt` says so and stops.

### `gtm-code verify [--days <n>] [--format json|markdown]`

The check `plan`/`drift` can't give you: config can match GTM/GA4 exactly while the site never
actually fires an event. Queries the GA4 **Data** API (not the Admin API the rest of this tool
uses) for every event `events:` declares, over the trailing `--days` (default 28), and reports
which ones were never received. For a received event's `dimension: true` parameters it also checks
whether GA4 ever recorded a non-empty value; parameters not registered as a custom dimension can't
be checked this way (the Data API has no way to query an arbitrary event parameter) and are
reported separately rather than silently skipped. Read-only; requires `analytics.readonly`. Exit
code `1` if any declared event was never received or a checked parameter never had a value, `0`
otherwise.

### `gtm-code doctor [--format json|markdown]`

Checks credentials, then whether the GTM and GA4 Admin/Data APIs are reachable with the current
config and grants, and GA4 Data API quota headroom, explaining what's missing instead of `plan`/
`apply` failing mid-run with a raw Google error. Each check after config/credentials runs
independently — one failing check doesn't stop the rest. Exit code `1` if any check fails.

## State

`.analytics/state.json` is created and updated automatically by `apply` and `adopt`; `plan` only
reads it. It tracks which
GA4 resources this tool owns, plus which of them are `protected: true` (its `protectedResources`
field). GTM ownership, and its own `protected` flag, are tracked differently, via a `notes` field
this tool writes onto each GTM object it manages. Resources not tracked as managed are never
touched or deleted.

It also records the gallery templates `apply` imported, by `templateId`, because a GTM template has
no `notes` field to stamp. A template it doesn't record is never deleted.

It also records the users an `access:` block has granted access to, per container and property, so
that removing one from the block plans a revoke. Users it doesn't record are never revoked.

`apply` holds an exclusive lock (`.analytics/state.json.lock`) for the duration of the run. Two
concurrent `apply`s against the same state file can't interleave writes: the second one fails fast
with a clear error instead of corrupting the file. A run killed outright leaves its lock behind;
the next `apply` checks the pid recorded in it and takes the lock over when that process is gone. A
pid only means something on the machine that wrote it, so a lock left by another host is reported
instead of assumed stale, and deleting it by hand is then the right move. The state file also
carries a `version` field. A version this
CLI doesn't understand fails `plan`/`apply` loudly instead of silently treating the state as empty.

Don't hand-edit `.analytics/state.json`. **Commit it.** It holds no secrets, only resource ids, and
it's the only record of which GA4 resources this tool owns. A CI runner that checks out the repo
needs this file to know what already exists, or every run tries to re-create every GA4 resource.
Keep your real `analytics/.env.analytics` file gitignored instead, and commit only
`.env.analytics.example`.

## Output contract

`gtm-code plan` is the command scripts and the companion GitHub Action are meant to parse. Its
`--format json` and exit codes are treated as stable; a breaking change to either is a major-version
change for this package.

`--format json` prints:

```json
{
  "hasChanges": true,
  "counts": { "create": 1, "update": 0, "delete": 0 },
  "changes": [{ "operation": "create", "type": "gtm.trigger", "id": "generate_lead" }]
}
```

`hasChanges` also includes pending GA4 settings and built-in variable changes, reported in
`ga4Settings` and `builtInVariablesToEnable`. `counts` counts resource operations only.

`operation` is `"create"`, `"update"`, or `"delete"`. `type` is the provider-prefixed resource kind
(`gtm.folder`, `gtm.environment`, `gtm.variable`, `gtm.trigger`, `gtm.tag`, `ga4.dimension`,
`ga4.metric`, `ga4.keyEvent`, `ga4.audience`, `ga4.eventCreateRule`, `ga4.eventEditRule`,
`ga4.calculatedMetric`, `ga4.channelGroup`, `ga4.measurementProtocolSecret`). `id` is the logical id
from your config, the same one that appears as a YAML key under `events:`, `gtm:`, or `ga4:`. An
update that renames a resource through `moved:` also carries `movedFrom`, the old id.

An update that changes a resource's settings carries `fields`, one entry per changed top-level field:

```json
{
  "operation": "update",
  "type": "gtm.tag",
  "id": "newsletter_pixel",
  "fields": [{ "field": "html", "before": "<script>a()</script>", "after": "<script>b()</script>" }]
}
```

`before` or `after` is missing when the field has no value on that side. The values come from your
config and the live container, so check what they hold before you post them somewhere public.

`--format markdown` prints a one-line counts summary and a table with the same three columns,
formatted so a caller can post it as a PR comment as-is:

```markdown
**GTM as Code plan**

1 to create, 0 to update, 0 to delete

| Action | Kind | Id |
| --- | --- | --- |
| + create | trigger | `generate_lead` |
```

Exit codes: `0` when the plan has no changes, `2` when it does, `1` on error, the same three-way
convention as `terraform plan -detailed-exitcode`. `apply` and `rollback` use the plain `0`/`1`
convention instead: once they've run, there's no "pending" state left to signal.

## Stability

What you can build on, and what may change. The package is still `0.x`. Until 1.0, a breaking
change to anything listed as stable is released as a minor version with the break named in its
changelog entry. From 1.0 it needs a major version.

Stable:

- The config format, as `version: 1` and the published JSON Schema define it. New optional keys
  can be added. A change that makes a working config fail or mean something else bumps `version`
  (see [Schema](#schema)) instead of changing version 1.
- `plan --format json`, and the exit codes of `plan` ([Output contract](#output-contract)),
  `drift` and `verify` ([CLI reference](#cli-reference)). JSON fields can be added, never removed
  or renamed.
- Command names and flags. A flag can be added. One is removed only after a release that warns
  about it.
- The ownership stamps: the `managed-by: stackmade/gtm-as-code` and `resource-id:` lines in a GTM
  object's `notes` (`description` for a GTM environment), and `.analytics/state.json` at state
  version 1. Changing either would make this tool lose track of objects it created, so neither
  changes without a migration that rewrites the old form.

Not stable:

- The text output of every command, and the wording of `--format markdown`. Read them, don't parse
  them.
- Anything under `dist/`. The package exposes the `gtm-code` binary only. It has no programmatic
  entry point, and importing its modules is unsupported.
- Error messages.

## CI/CD

The quickest way is the companion action:

```yaml
- uses: StackMade/gtm-as-code-action@v0
  with:
    command: plan
```

See [gtm-as-code-action](https://github.com/StackMade/gtm-as-code-action) for its inputs. It
installs this CLI from npm at a pinned version, so its own tag tells you which CLI you get. A config
that declares [environments](#environments) needs the action's `environment` input, since `--env` is
mandatory once that block exists.

To call the CLI directly instead:

```yaml
name: gtm-as-code

on:
  pull_request:
  push:
    branches: [main]

jobs:
  plan:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npm ci
      - run: npx gtm-code validate
      - run: npx gtm-code plan
        env:
          GOOGLE_APPLICATION_CREDENTIALS: ${{ secrets.GOOGLE_APPLICATION_CREDENTIALS_PATH }}
          GTM_ACCOUNT_ID: ${{ secrets.GTM_ACCOUNT_ID }}
          GTM_CONTAINER_ID: ${{ secrets.GTM_CONTAINER_ID }}
          GA4_PROPERTY_ID: ${{ secrets.GA4_PROPERTY_ID }}

  apply:
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: npm ci
      - run: npx gtm-code apply --auto-approve
        env:
          GOOGLE_APPLICATION_CREDENTIALS: ${{ secrets.GOOGLE_APPLICATION_CREDENTIALS_PATH }}
          GTM_ACCOUNT_ID: ${{ secrets.GTM_ACCOUNT_ID }}
          GTM_CONTAINER_ID: ${{ secrets.GTM_CONTAINER_ID }}
          GA4_PROPERTY_ID: ${{ secrets.GA4_PROPERTY_ID }}
```

Use a real credential-loading action, or Workload Identity Federation, to populate
`GOOGLE_APPLICATION_CREDENTIALS`, and adapt this to whatever your organization already uses.
`apply` only writes to the GTM workspace; add a `run: npx gtm-code publish` step after it if you
want every push to `main` to also go live.

GA4 ownership tracking works in CI as long as `.analytics/state.json` is committed (see
[State](#state) above), so a fresh checkout already knows which GA4 resources this tool manages.

## Roadmap / not yet implemented

Not available yet. These are known gaps, so please don't file a bug for them:

- `gtm-code migrate`
- AMP built-in variables (a web container rejects them)
- The `urlMatches` trigger filter operator
- Custom templates from a `.tpl` file. Community-gallery templates are supported, see
  [Gallery templates](#gallery-templates)
- A single run writing to more than one container or property at once. Several environments mean
  several runs, one per `--env`; see [Environments](#environments)
- Access as code (`access:`) is built but has not been checked against a live container or property

There is deliberately no `action.yml` in this repository. The GitHub Action ships from
[StackMade/gtm-as-code-action](https://github.com/StackMade/gtm-as-code-action) so that its version
tags don't share a namespace with this package's npm releases.

See [ROADMAP.md](./ROADMAP.md) for what's planned and in what order.

## Releasing

Versions come from [Changesets](https://github.com/changesets/changesets), not from editing
`package.json` by hand. If a pull request changes something a user of the package would notice,
run `npx changeset`, pick the bump level, write a line of summary, and commit the generated file
in `.changeset/` alongside the code. Docs, CI and internal refactors don't need one.

Merging to `main` opens a pull request titled "Release" that carries the version bump and the
`CHANGELOG.md` entries. Merging that pull request publishes to npm with provenance, pushes the
`v*` tag and creates the GitHub release.

## About

<a href="https://stackmade.pl">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/stackmade-logo-on-dark.svg">
    <img src="./assets/stackmade-logo-on-light.svg" alt="StackMade" height="32">
  </picture>
</a>

Built by [StackMade](https://stackmade.pl) - a family of small, focused tools shipped as
code-first products.

Maintained by [Krzysztof Słomka](https://slomka.pro), software architect specializing in fintech,
distributed systems and event-driven architectures.

## License

MIT, see [LICENSE](./LICENSE).
