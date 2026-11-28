#!/bin/sh
# Builds dist/lab-manager.html (the single file published as the Claude artifact) from src/.
set -e
cd "$(dirname "$0")"
mkdir -p dist
{ cat src/head.html; echo '<div id="app"></div>'; echo '<script>'; cat src/fonts.js src/export.js src/app.js; echo '</script>'; } > dist/lab-manager.html
node -e "const s=require('fs').readFileSync('dist/lab-manager.html','utf8');new Function(s.match(/<script>([\s\S]*)<\/script>/)[1]);console.log('syntax ok',s.length,'bytes')"
