#!/bin/sh
# Release build: dist/cardmarket-optimizer-<version>.xpi, the add-on without its development parts
# (dev.js and the permission for its local bridge).
set -e
cd "$(dirname "$0")"
rm -rf dist/addon && mkdir -p dist/addon
cp parse.js model.js optimizer.js pipeline.js background.js content.js report.html report.js dist/addon/
node -e '
const m = require("./manifest.json");
m.background.scripts = m.background.scripts.filter((f) => f !== "dev.js");
m.permissions = m.permissions.filter((p) => !p.startsWith("http://127.0.0.1"));
require("fs").writeFileSync("dist/addon/manifest.json", JSON.stringify(m, null, 2) + "\n");
'
version=$(node -p 'require("./manifest.json").version')
rm -f "dist/cardmarket-optimizer-$version.xpi"
(cd dist/addon && zip -qr "../cardmarket-optimizer-$version.xpi" .)
echo "dist/cardmarket-optimizer-$version.xpi"
