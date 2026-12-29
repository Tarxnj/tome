#!/usr/bin/env bash
set -eu

# Use the runner's sandbox-enabled Chrome for both the host and the browser checks.
chrome=$(command -v google-chrome)
printf 'TOME_BROWSER_PATH=%s\nCHROMIUM_BIN=%s\n' "$chrome" "$chrome" >> "$GITHUB_ENV"
