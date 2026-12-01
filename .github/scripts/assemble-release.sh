#!/usr/bin/env bash
# Copies the files a release ships into $1; fails if any is missing.
set -euo pipefail

out=${1:?usage: assemble-release.sh <output-dir>}
rm -rf "$out"
mkdir -p "$out/dist"
cp action.yml README.md LICENSE "$out/"
cp dist/index.js dist/licenses.txt dist/package.json dist/supported-locales.json "$out/dist/"
