const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');

function load(file, overrides = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: module.exports, module,
    require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id),
    ...globals,
  });
  return module.exports;
}

test('responsive images reserve space, defer by default and prioritize the hero', () => {
  const { publicImageProps } = load('src/media/publicImage.ts');
  const image = { src: 'large.webp', srcSet: 'small.webp 480w, large.webp 960w', width: 960, height: 640 };
  const regular = publicImageProps(image, '50vw');
  assert.equal(regular.loading, 'lazy');
  assert.equal(regular.decoding, 'async');
  assert.equal(regular.sizes, '50vw');
  assert.equal(regular.width / regular.height, 1.5);
  const hero = publicImageProps(image, '100vw', true);
  assert.equal(hero.loading, 'eager');
  assert.equal(hero.fetchpriority, 'high');
  assert.equal(image.loading, undefined);
});

test('public children render during Firebase initialization', () => {
  const { AuthProvider } = load('src/contexts/AuthContext.tsx', {
    'firebase/auth': {}, 'firebase/firestore': {}, '../firebase/firebase': {}, '../utils/portalRoles': {},
  });
  const html = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement('main', null, 'Public site')));
  assert.equal(html, '<main>Public site</main>');
});

test('portal children do not mount until authentication is ready', () => {
  let loading = true;
  let mounts = 0;
  const { default: AuthReady } = load('src/components/AuthReady.tsx', { '../contexts/AuthContext': { useAuth: () => ({ loading }) } });
  function Portal() { mounts++; return React.createElement('main', null, 'Portal'); }
  const render = () => renderToStaticMarkup(React.createElement(AuthReady, { fallback: React.createElement('span', null, 'Loading') }, React.createElement(Portal)));
  assert.equal(render(), '<span>Loading</span>');
  assert.equal(mounts, 0);
  loading = false;
  assert.equal(render(), '<main>Portal</main>');
  assert.equal(mounts, 1);
});

function hookHarness(globals) {
  const slots = [];
  const effects = [];
  const cleanups = [];
  let cursor = 0;
  const react = {
    useRef(initial) { const i = cursor++; slots[i] ??= { current: initial }; return slots[i]; },
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value; }]; },
    useEffect(callback) { effects.push(callback); },
  };
  const hooks = load('src/hooks/useMediaVisibility.ts', { react }, globals);
  return {
    render(name, ...args) { cursor = 0; return hooks[name](...args); },
    flush() { for (const effect of effects.splice(0)) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
    cleanup() { for (const cleanup of cleanups) cleanup(); },
  };
}

test('intersection observer defers media, disconnects once visible and cleans up', () => {
  let callback;
  let disconnects = 0;
  let observed;
  let margin;
  const harness = hookHarness({ IntersectionObserver: class {
    constructor(cb, options) { callback = cb; margin = options.rootMargin; }
    observe(element) { observed = element; }
    disconnect() { disconnects++; }
  } });
  const first = harness.render('useInViewport', '300px', true);
  assert.equal(first.visible, false);
  const element = {};
  first.ref.current = element;
  harness.flush();
  assert.equal(observed, element);
  assert.equal(margin, '300px');
  callback([{ isIntersecting: true }]);
  assert.equal(harness.render('useInViewport', '300px', true).visible, true);
  assert.equal(disconnects, 1);
  harness.cleanup();
  assert.equal(disconnects, 2);
});

test('without IntersectionObserver media still becomes available', () => {
  const harness = hookHarness({});
  harness.render('useInViewport');
  harness.flush();
  assert.equal(harness.render('useInViewport').visible, true);
});

test('page visibility and reduced motion stop automatic media playback', () => {
  const events = {};
  const query = { matches: false, addEventListener: (name, cb) => { events[name] = cb; }, removeEventListener: name => { delete events[name]; } };
  const document = { hidden: false, addEventListener: (name, cb) => { events[name] = cb; }, removeEventListener: name => { delete events[name]; } };
  const harness = hookHarness({ document, window: { matchMedia: () => query } });
  harness.render('useMediaPlaybackAllowed');
  harness.flush();
  assert.equal(harness.render('useMediaPlaybackAllowed'), true);
  document.hidden = true; events.visibilitychange();
  assert.equal(harness.render('useMediaPlaybackAllowed'), false);
  document.hidden = false; query.matches = true; events.change();
  assert.equal(harness.render('useMediaPlaybackAllowed'), false);
  query.matches = false; events.change();
  assert.equal(harness.render('useMediaPlaybackAllowed'), true);
  harness.cleanup();
  assert.equal(Object.keys(events).length, 0);
});

test('all optimized image variants exist and retain usable dimensions', () => {
  const source = fs.readFileSync(path.join(root, 'src/media/publicImages.ts'), 'utf8');
  const ast = ts.createSourceFile('publicImages.ts', source, ts.ScriptTarget.Latest, true);
  const imports = {};
  for (const node of ast.statements.filter(ts.isImportDeclaration)) {
    const id = node.moduleSpecifier.text;
    if (!id.endsWith('.webp')) continue;
    const file = path.resolve(root, 'src/media', id);
    assert.ok(fs.statSync(file).size > 0);
    imports[id] = { default: id, __esModule: true };
  }
  imports['./publicImage'] = {};
  const images = load('src/media/publicImages.ts', imports);
  assert.equal(Object.keys(images).length, 34);
  for (const image of Object.values(images)) {
    assert.ok(image.width > 0 && image.height > 0);
    assert.ok(image.width <= 1920);
    assert.ok(image.srcSet.includes('w'));
  }
});

test('route URLs are preserved and portal/PDF pages are not eager imports', () => {
  const source = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = ast.statements.filter(ts.isImportDeclaration).map(node => node.moduleSpecifier.text);
  assert.ok(!imports.includes('./ProtectedRoutes'));
  assert.ok(!imports.includes('./pages/Legal/PdfViewer'));
  assert.match(source, /lazy\(\(\) => import\('\.\/ProtectedRoutes'\)\)/);
  const routes = [];
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.text === 'path') routes.push(node.initializer.text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.deepEqual(routes, ['/', '/Contact', '/About', '/Ethos', '/Roasters', '/Subscribe', '/ICEHome', '/ICE', '/CoffeeProcess', '/FAQs', '/VRExperience', '/Join', '/Legal/PrivacyPolicy', '/Legal/IPTerms', '/Legal/SalesTerms', '/*', '/login', '/signup', '/pdf-viewer', '/testing-route']);
});

test('carousel schedules rotation only while visible, active and with multiple images', () => {
  for (const [visible, allowed, length, expected] of [[false, true, 2, 0], [true, false, 2, 0], [true, true, 0, 0], [true, true, 1, 0], [true, true, 2, 1]]) {
    const effects = [];
    let intervals = 0;
    let clears = 0;
    let tick;
    let next;
    const { default: Carousel } = load('src/components/Carrousel.tsx', {
      react: { useState: () => [0, fn => { next = fn(0); }], useEffect: effect => effects.push(effect) },
      '../media/publicImage': { publicImageProps: () => ({}) },
      '../hooks/useMediaVisibility': { useInViewport: () => ({ ref: {}, visible }), useMediaPlaybackAllowed: () => allowed },
    }, { setInterval: (callback, ms) => { intervals++; tick = callback; assert.equal(ms, 3000); return 1; }, clearInterval: () => { clears++; } });
    Carousel({ images: Array.from({ length }, () => ({ url: {} })) });
    const cleanup = effects[0]();
    assert.equal(intervals, expected);
    if (expected) { tick(); assert.equal(next, 1); cleanup(); assert.equal(clears, 1); }
  }
});

test('deferred video has no source before reaching the loading margin', () => {
  for (const [near, allowed] of [[false, true], [true, true], [true, false]]) {
    let calls = 0;
    const { default: DeferredVideo } = load('src/components/DeferredVideo.tsx', {
      '../hooks/useMediaVisibility': { useInViewport: () => ({ ref: { current: null }, visible: calls++ === 0 ? true : near }), useMediaPlaybackAllowed: () => allowed },
    });
    const html = renderToStaticMarkup(React.createElement(DeferredVideo, { src: '/video.mp4', poster: '/poster.jpg' }));
    assert.equal(html.includes('src="/video.mp4"'), near);
    assert.ok(html.includes('poster="/poster.jpg"'));
    assert.ok(html.includes('preload="none"'));
    assert.ok(!html.includes('autoplay'));
    assert.equal(html.includes('controls=""'), !allowed);
  }
});

test('video plays only in view and pauses on cleanup or when playback is disallowed', async () => {
  for (const [visible, allowed, near] of [[true, true, true], [false, true, true], [true, false, true], [true, true, false]]) {
    let calls = 0;
    let plays = 0;
    let pauses = 0;
    const effects = [];
    const element = { play: () => { plays++; return Promise.resolve(); }, pause: () => { pauses++; } };
    const { default: DeferredVideo } = load('src/components/DeferredVideo.tsx', {
      react: { useRef: () => ({ current: element }), useEffect: effect => effects.push(effect) },
      '../hooks/useMediaVisibility': { useInViewport: () => ({ ref: {}, visible: calls++ === 0 ? visible : near }), useMediaPlaybackAllowed: () => allowed },
    });
    DeferredVideo({ src: '/video.mp4', poster: '/poster.jpg' });
    const cleanup = effects[0]();
    assert.equal(plays, visible && allowed && near ? 1 : 0);
    cleanup();
    assert.ok(pauses >= 1);
  }
});
