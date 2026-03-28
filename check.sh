#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "[1/4] basic files"
test -f package.json
test -f worker.js
test -f public/index.html
test -f schema.sql
test -f wrangler.toml

echo "[2/4] parse package.json"
node -e "const p=require('./package.json'); if(!p.scripts?.['cf:deploy']) process.exit(1); console.log('ok package')"

echo "[3/4] syntax check"
node --check worker.js
node --check server.js

echo "[4/4] placeholder check"
if grep -q 'REPLACE_WITH_D1_DATABASE_ID' wrangler.toml; then
  echo 'wrangler.toml still has placeholder database_id'
  exit 2
fi

echo 'check ok'
