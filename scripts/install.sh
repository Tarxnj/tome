#!/bin/sh
set -eu

cancel_install() {
    trap '' INT TERM HUP
    kill -TERM "$child" 2>/dev/null || :
    wait "$child" 2>/dev/null || :
    exit 1
}

install_tome() {
    for tool in node npm git; do
        command -v "$tool" >/dev/null || { echo "Install $tool first." >&2; return 1; }
    done
    node -e '
        const version = process.versions.node;
        const [major, minor, patch] = version.split(".").map(Number);
        const supported = major > 22 || (major === 22 && minor >= 19);
        const patched = major !== 26 || minor > 15 || (minor === 15 && patch >= 1);
        if (!/^\d+\.\d+\.\d+$/.test(version) || !supported || !patched) process.exit(1);
    ' || { echo "Use Node.js 22.19 or later. Node 26 requires 26.15.1 or later." >&2; return 1; }
    case "$#:$*" in
        0:) if [ "$(uname -s)" = Linux ]; then
                command -v cargo >/dev/null && command -v rustc >/dev/null &&
                    pkg-config --exists gtk+-3.0 webkit2gtk-4.1 || {
                    echo 'Linux desktop builds need Rust, Cargo, pkg-config, GTK 3 and WebKitGTK 4.1 development files.' >&2
                    echo 'See https://github.com/Tarxnj/tome/blob/main/apps/workspace/docs/desktop-and-cli.md#prerequisites-linux or use sh -s -- --web for the browser workspace.' >&2
                    return 1
                }
            elif [ "$(uname -s)" = Darwin ]; then
                command -v cargo >/dev/null && command -v rustc >/dev/null && xcrun --find clang >/dev/null || {
                    echo 'macOS desktop builds need Rust, Cargo and Xcode Command Line Tools. Use --web for the browser workspace.' >&2
                    return 1
                }
            else
                echo 'Use the Windows installer in PowerShell or a Linux or macOS host.' >&2
                return 1
            fi ;;
        1:--web) ;;
        *) echo 'Usage: install.sh [--web]' >&2; return 1 ;;
    esac
    umask 077
    scratch=$(mktemp -d "${TMPDIR:-/tmp}/tome-install.XXXXXXXX")
    trap 'rm -rf -- "$scratch"' EXIT
    printf '  ◒  tome   ·   Getting source\n' >&2
    git clone --quiet --depth=1 --branch main https://github.com/Tarxnj/tome.git "$scratch/repo" &
    child=$!
    trap cancel_install INT TERM HUP
    wait "$child" || {
        printf '\nCould not download tome. Check your connection to GitHub and try again.\n' >&2
        return 1
    }
    (cd "$scratch/repo" && exec node apps/workspace/plugins/installation/server/install.ts "$@") &
    child=$!
    wait "$child"
}
install_tome "$@"
