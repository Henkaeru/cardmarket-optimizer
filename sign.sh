#!/bin/sh
# Signs the release build with Mozilla as an unlisted add-on (for your own use, not published), producing a
# .xpi in dist/signed/ that Firefox and LibreWolf install permanently.
# Needs your addons.mozilla.org API key: https://addons.mozilla.org/developers/addon/api/key/
#   WEB_EXT_API_KEY="user:..." WEB_EXT_API_SECRET="..." ./sign.sh
set -e
cd "$(dirname "$0")"
[ -n "$WEB_EXT_API_KEY" ] && [ -n "$WEB_EXT_API_SECRET" ] || { echo "Set WEB_EXT_API_KEY and WEB_EXT_API_SECRET (see the top of this file)."; exit 1; }
./build.sh
npx --yes web-ext@latest sign -s dist/addon --channel=unlisted --artifacts-dir dist/signed
ls dist/signed/*.xpi
