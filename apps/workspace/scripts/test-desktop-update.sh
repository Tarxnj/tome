#!/usr/bin/env bash
# Exercise the Linux updater without using a release identity or installing a desktop app.
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(uname -s) == Linux ]] || { echo 'Use a Linux host.' >&2; exit 1; }
[[ -s apps/workspace/web/dist/index.html ]] || { echo 'Run npm run build first.' >&2; exit 1; }
command -v tauri >/dev/null && command -v cargo >/dev/null || { echo 'Install the Tauri 2 CLI and Rust.' >&2; exit 1; }
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tome-update.XXXXXXXX")
trap 'rm -r -- "$scratch"' EXIT
export TMPDIR="$scratch"
export CARGO_TARGET_DIR="$scratch/target" APPIMAGE_EXTRACT_AND_RUN=1
export CARGO_PROFILE_RELEASE_OPT_LEVEL=0 CARGO_PROFILE_RELEASE_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
export TOME_UPDATE_FEED=https://test.invalid/tome/latest.json
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
tauri signer generate --ci -p '' -w "$scratch/key" >/dev/null
export TOME_UPDATE_PUBKEY
TOME_UPDATE_PUBKEY=$(cat "$scratch/key.pub")
for version in 0.0.1 0.0.2; do
  TAURI_SIGNING_PRIVATE_KEY="$scratch/key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='' \
    node apps/workspace/scripts/desktop-release.mjs "$version"
  folder="$CARGO_TARGET_DIR/release/bundle/appimage"
  mkdir "$scratch/$version"
  cp "$folder/latest.json" "$folder/tome_${version}_"*.AppImage "$scratch/$version/"
done
unlink "$scratch/key"
rm -r -- "$CARGO_TARGET_DIR/release"
export TOME_TEST_PREVIOUS="$scratch/0.0.1" TOME_TEST_NEXT="$scratch/0.0.2" TOME_TEST_PUBLIC_KEY="$TOME_UPDATE_PUBKEY"
cargo test --locked --manifest-path apps/workspace/desktop/src-tauri/Cargo.toml -- --include-ignored
