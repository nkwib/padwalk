#!/bin/sh
# Collects the files a hosted copy of the dashboard needs into dist/site:
# the web folder without its tests.
set -eu
cd "$(dirname "$0")/.."
rm -rf dist/site
mkdir -p dist/site
cp -R web/. dist/site/
rm -f dist/site/*.test.js
echo "dist/site: $(find dist/site -type f | wc -l | tr -d ' ') files, $(du -sh dist/site | cut -f1)"
