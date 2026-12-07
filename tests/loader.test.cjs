const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');

function load(file, overrides, globals = {}) {
  overrides = { '../contexts/LoadingScreenContext': { LoadingScreenContext: React.createContext(null) }, ...overrides };
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, module,
    require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id), ...globals });
  return module.exports;
}

const inertVisibility = {
  useInViewport: () => ({ ref: { current: null }, visible: false }),
  useMediaPlaybackAllowed: () => false,
};

test('all three loader sizes share the same accessible status and static fallback', () => {
  const { default: Loader } = load('src/components/Loader.tsx', { './Loader.css': {}, '../hooks/useMediaVisibility': inertVisibility });
  for (const variant of ['screen', 'section', 'inline']) {
    const html = renderToStaticMarkup(React.createElement(Loader, { variant, label: 'Loading orders...' }));
    assert.ok(html.includes(`coffee-loader--${variant}`));
    assert.ok(html.includes('role="status"'));
    assert.ok(html.includes('aria-live="polite"'));
    assert.ok(html.includes('Loading orders...'));
    assert.equal((html.match(/<i><\/i>/g) || []).length, 4);
  }
});

test('icon-only loader does not add nested status announcements to labeled controls', () => {
  const { default: Loader } = load('src/components/Loader.tsx', { './Loader.css': {}, '../hooks/useMediaVisibility': inertVisibility });
  const html = renderToStaticMarkup(React.createElement(Loader, { variant: 'inline', showLabel: false }));
  assert.ok(html.includes('coffee-loader--icon'));
  assert.ok(html.includes('aria-hidden="true"'));
  assert.ok(!html.includes('role="status"'));
  assert.ok(!html.includes('coffee-loader__label'));
});

test('renderer themes fills without changing the supplied animation or its motion', () => {
  const original = JSON.parse(fs.readFileSync(path.join(root, 'src/assets/animations/coffee-beans.json'), 'utf8'));
  const originalSnapshot = structuredClone(original);
  const configs = [];
  const { createCoffeeAnimation } = load('src/media/coffeeAnimation.ts', {
    'lottie-web/build/player/lottie_light': { loadAnimation: config => { configs.push(config); return {}; } },
    '../assets/animations/coffee-beans.json': original,
  }, { structuredClone });
  createCoffeeAnimation({}); createCoffeeAnimation({});
  assert.equal(configs[0].renderer, 'svg');
  assert.equal(configs[0].loop, true);
  assert.equal(configs[0].autoplay, false);
  assert.notEqual(configs[0].animationData, configs[1].animationData);
  assert.notDeepEqual(configs[0].animationData, original);
  assert.deepEqual(original, originalSnapshot);
  assert.deepEqual(configs[0].animationData.layers[0].ks, original.layers[0].ks);
  assert.deepEqual(configs[0].animationData.layers[0].shapes.map(bean => bean.it.filter(shape => shape.ty === 'tr')),
    original.layers[0].shapes.map(bean => bean.it.filter(shape => shape.ty === 'tr')));
  const fills = [];
  function collect(value) {
    if (!value || typeof value !== 'object') return;
    if (value.ty === 'fl') fills.push(value.c.k);
    value.it?.forEach(collect);
  }
  configs[0].animationData.layers[0].shapes.forEach(collect);
  assert.ok(fills.length > 0);
  assert.ok(fills.every(color => color[0] > 0.5 && color[1] > 0.7 && color[2] > 0.4 && color[3] === 1));
  assert.deepEqual(original.assets, []);
  assert.equal(original.fr, 30);
  assert.equal(original.op, 39);
  assert.ok(original.layers.every(layer => layer.ty === 4));
});

test('screen loader has branded typography while compact loaders retain their action labels', () => {
  const { default: Loader } = load('src/components/Loader.tsx', { './Loader.css': {}, '../hooks/useMediaVisibility': inertVisibility });
  const screen = renderToStaticMarkup(React.createElement(Loader, { variant: 'screen' }));
  assert.ok(screen.includes('Caribbean'));
  assert.ok(screen.includes('Goods'));
  assert.ok(screen.includes('Just a moment...'));
  const inline = renderToStaticMarkup(React.createElement(Loader, { variant: 'inline', label: 'Saving...' }));
  assert.ok(!inline.includes('coffee-loader__signature'));
  assert.ok(inline.includes('Saving...'));
});

function setup({ near = true, visible = true, allowed = true, reject = false } = {}) {
  const refs = [];
  const effects = [];
  let cursor = 0;
  let ready = false;
  let viewCalls = 0;
  const calls = { create: 0, play: 0, pause: 0, destroy: 0 };
  const player = { play: () => { calls.play++; }, pause: () => { calls.pause++; }, destroy: () => { calls.destroy++; }, addEventListener: (_, cb) => { player.loaded = cb; } };
  const { default: Loader } = load('src/components/Loader.tsx', {
    './Loader.css': {},
    react: { useContext: () => null, useRef: initial => { const i = cursor++; refs[i] ??= { current: initial }; return refs[i]; },
      useState: () => [ready, value => { ready = value; }], useEffect: effect => effects.push(effect) },
    '../hooks/useMediaVisibility': { useInViewport: () => ({ ref: {}, visible: viewCalls++ % 2 === 0 ? near : visible }), useMediaPlaybackAllowed: () => allowed },
    '../media/coffeeAnimation': { createCoffeeAnimation: () => { if (reject) throw new Error('Offline'); calls.create++; return player; } },
  });
  function render() { cursor = 0; viewCalls = 0; effects.length = 0; Loader({}); }
  render(); refs[0].current = {};
  return { calls, player, effects, render, setAllowed: value => { allowed = value; }, setVisible: value => { visible = value; }, isReady: () => ready };
}
const settle = () => new Promise(setImmediate);

test('animation loads only near the viewport and is destroyed on unmount', async () => {
  const deferred = setup({ near: false });
  deferred.effects[0](); await settle();
  assert.equal(deferred.calls.create, 0);
  const active = setup();
  const cleanup = active.effects[0](); await settle();
  assert.equal(active.calls.create, 1);
  active.player.loaded(); active.render(); active.effects[1]();
  assert.equal(active.calls.play, 1);
  cleanup(); assert.equal(active.calls.destroy, 1);
});

test('reduced motion and offscreen state pause animation without blocking the status', async () => {
  const item = setup();
  const cleanup = item.effects[0](); await settle(); item.player.loaded();
  item.setAllowed(false); item.render(); item.effects[1]();
  assert.equal(item.calls.play, 0); assert.equal(item.calls.pause, 1);
  item.setAllowed(true); item.setVisible(false); item.render(); item.effects[1]();
  assert.equal(item.calls.pause, 2);
  item.setVisible(true); item.render(); item.effects[1]();
  assert.equal(item.calls.play, 1); cleanup();
});

test('unmount during import never creates an orphaned animation', async () => {
  const item = setup();
  const cleanup = item.effects[0](); cleanup(); await settle();
  assert.equal(item.calls.create, 0);
});

test('renderer failure retains the visible fallback instead of failing the page', async () => {
  const item = setup({ reject: true });
  const cleanup = item.effects[0](); await settle();
  assert.equal(item.isReady(), false); cleanup();
});

test('animation component has no local exit timer, eager player import or legacy spinners', () => {
  const file = fs.readFileSync(path.join(root, 'src/components/Loader.tsx'), 'utf8');
  assert.doesNotMatch(file, /setTimeout|setInterval|onExitComplete/);
  assert.match(file, /import\('\.\.\/media\/coffeeAnimation'\)/);
  const imports = ts.createSourceFile('Loader.tsx', file, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    .statements.filter(ts.isImportDeclaration);
  assert.ok(imports.filter(node => node.moduleSpecifier.text.includes('lottie')).every(node => node.importClause.isTypeOnly));
  function check(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) check(target);
      else if (entry.name.endsWith('.tsx')) assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /faSpinner|animate-spin/, target);
    }
  }
  check(path.join(root, 'src'));
});
