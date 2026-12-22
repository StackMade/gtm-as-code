#!/usr/bin/env bash
# Applies analytics.yaml to the sandbox container and property, then checks that a second plan
# has nothing to do and drift finds nothing. Tears everything down again on the way out, pass or
# fail, so the next run starts from an empty sandbox.
#
# Needs GTM_ACCOUNT_ID, GTM_CONTAINER_ID, GA4_PROPERTY_ID and Google credentials with edit rights
# on both. Run it from a built checkout (npm run build).
set -euo pipefail
cd "$(dirname "$0")"

cli() { node ../../dist/cli/index.js "$@"; }
# GTM allows 30 queries per minute per user, and a plan alone reads every kind once.
pause() { sleep "${GTM_QUOTA_PAUSE:-45}"; }

teardown() {
  status=$?
  pause
  cli apply -c teardown.yaml --auto-approve --allow-destroy || status=1
  exit "$status"
}
# Teardown deletes every managed resource it finds, so it may only run on a sandbox that started with
# none: otherwise it would delete what someone else left there.
baseline=0
cli plan -c teardown.yaml > /dev/null || baseline=$?
if [ "$baseline" -ne 0 ]; then
  echo "::error::the sandbox already holds managed resources (plan of teardown.yaml exited $baseline); clean it up first" >&2
  exit 1
fi
pause

trap teardown EXIT

cli apply -c analytics.yaml --auto-approve
pause

plan_status=0
cli plan -c analytics.yaml || plan_status=$?
if [ "$plan_status" -ne 0 ]; then
  echo "::error::plan after apply exited $plan_status: applying the fixture twice is not a no-op" >&2
  exit 1
fi
pause

cli drift -c analytics.yaml
