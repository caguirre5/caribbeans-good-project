const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');

test('shared map layer uses the standard HTTPS endpoint and retains required attribution', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/MapBaseLayer.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports,
    require: id => id === 'react-leaflet' ? { TileLayer: 'tile-layer' } : require(id),
  });
  const layer = module.exports.default();
  assert.equal(layer.type, 'tile-layer');
  assert.equal(layer.props.url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.match(layer.props.attribution, /https:\/\/www.openstreetmap.org\/copyright/);
  assert.match(layer.props.attribution, /OpenStreetMap<\/a> contributors/);
  assert.equal(layer.props.referrerPolicy, 'strict-origin-when-cross-origin');
  assert.equal(layer.props.maxZoom, 19);
  assert.equal(layer.props.updateWhenIdle, true);
  assert.equal(layer.props.keepBuffer, 1);
  assert.equal(layer.props.detectRetina, undefined);
});

test('all former CARTO maps use the shared layer without changing their markers', () => {
  for (const file of ['src/components/LeafletMapComponent.tsx', 'src/components/LeafletMapWithMarker.tsx',
    'src/components/FarmInfo.tsx', 'src/pages/CMS/Components/FarmForm.tsx']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /<MapBaseLayer\s*\/>/);
    assert.match(source, /<Marker\s/);
    assert.doesNotMatch(source, /basemaps\.cartocdn\.com/);
  }
});

test('satellite maps keep their independent NASA source', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/SatellitalMaps.tsx'), 'utf8');
  assert.match(source, /gibs\.earthdata\.nasa\.gov/);
  assert.doesNotMatch(source, /MapBaseLayer/);
});
