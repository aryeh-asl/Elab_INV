#!/bin/sh
# Regenerates src/fonts.js: a Hebrew+Latin subset of Liberation Sans (Regular, Bold) for the PDF exporter.
# Needs: pip install fonttools, and Liberation Sans installed (fonts-liberation).
set -e
cd "$(dirname "$0")/.."
U="U+0020-007E,U+00A0,U+00B0,U+00B1,U+00B5,U+00B7,U+00D7,U+05BE,U+05D0-05EA,U+05F3-05F4,U+2013-2014,U+2018-201D,U+2022,U+2026,U+20AA,U+2212,U+2264,U+2265"
T=$(mktemp -d)
for w in Regular Bold; do
  pyftsubset /usr/share/fonts/truetype/liberation/LiberationSans-$w.ttf --unicodes="$U" --no-hinting --desubroutinize \
    --output-file=$T/sub-$w.ttf --layout-features='' --drop-tables+=GPOS,GSUB,GDEF,kern,DSIG,FFTM --name-IDs=1,2,4,6
done
python3 - "$T" <<'PY'
import sys, json, base64
from fontTools.ttLib import TTFont
T = sys.argv[1]; out = {}
for w in ['Regular', 'Bold']:
    f = TTFont(f'{T}/sub-{w}.ttf'); cm = f.getBestCmap(); order = f.getGlyphOrder(); hm = f['hmtx']; upm = f['head'].unitsPerEm
    out[w] = {'b64': base64.b64encode(open(f'{T}/sub-{w}.ttf', 'rb').read()).decode(),
              'cmap': {u: order.index(g) for u, g in cm.items()}, 'w': [round(hm[g][0] * 1000 / upm) for g in order],
              'asc': f['hhea'].ascent * 1000 // upm, 'desc': f['hhea'].descent * 1000 // upm,
              'bbox': [f['head'].xMin * 1000 // upm, f['head'].yMin * 1000 // upm, f['head'].xMax * 1000 // upm, f['head'].yMax * 1000 // upm]}
open('src/fonts.js', 'w').write('const FONTS=' + json.dumps(out, separators=(',', ':')) + ';\n')
PY
echo "wrote src/fonts.js"
