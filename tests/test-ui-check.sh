#!/usr/bin/env bash
# Checks skills/browser-verify/ui-check.mjs helpers and measure.js's scale, alignment,
# and interaction classification. Browser checks need google-chrome
# and are skipped without it.
#
# Run it:  bash tests/test-ui-check.sh
set -u
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ui-check-harness.mjs"
