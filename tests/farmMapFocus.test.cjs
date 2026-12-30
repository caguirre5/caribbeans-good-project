const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, overrides = {}, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports,
    require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id), ...globals });
  return module.exports;
}

function setup(coordinates, { reduced = false, observing = true } = {}) {
  const timers = [];
  const calls = [];
  const events = new Map();
  const mapEvents = new Map();
  const documentEvents = new Map();
  const finished = { current: false };
  const document = { hidden: false, addEventListener: (name, fn) => documentEvents.set(name, fn),
    removeEventListener: name => documentEvents.delete(name) };
  const container = { addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) };
  let effect;
  let intersection;
  let disconnected = false;
  let ready;
  let paneExists = true;
  const map = {
    getContainer: () => container,
    getPane: () => paneExists ? container : undefined,
    whenReady: fn => { ready = fn; },
    on: (name, fn) => mapEvents.set(name, fn),
    off: name => mapEvents.delete(name),
    invalidateSize: options => calls.push(['resize', options]),
    flyTo: (...args) => calls.push(['fly', ...args]),
    flyToBounds: (...args) => calls.push(['bounds', ...args]),
    fitBounds: (...args) => calls.push(['fit', ...args]),
    stop: () => {
      if (!paneExists) throw new TypeError("Cannot read properties of undefined (reading '_leaflet_pos')");
      calls.push(['stop']);
    },
  };
  const globals = { document, window: {
    setTimeout: (fn, delay) => { const timer = { fn, delay, cancelled: false }; timers.push(timer); return timers.length; },
    clearTimeout: id => { timers[id - 1].cancelled = true; },
    matchMedia: () => ({ matches: reduced }),
  } };
  if (observing) globals.IntersectionObserver = class {
    constructor(fn) { intersection = fn; }
    observe(element) { assert.equal(element, container); }
    disconnect() { disconnected = true; }
  };
  const { default: Focus } = load('src/components/FarmMapFocus.tsx', {
    react: { useRef: () => finished, useEffect: fn => { effect = fn; } },
    'react-leaflet': { useMap: () => map },
    leaflet: { latLngBounds: points => points },
  }, globals);
  Focus({ coordinates });
  let cleanup = effect();
  return { calls, timers, events, mapEvents, documentEvents, document,
    removeMap: (emitUnload = true) => { if (emitUnload) mapEvents.get('unload')?.(); paneExists = false; },
    ready: () => ready?.(), visible: value => intersection?.([{ isIntersecting: value }]),
    tick: () => { for (const timer of [...timers]) if (!timer.cancelled && !timer.fired) { timer.fired = true; timer.fn(); } },
    cleanup: () => cleanup?.(), disconnected: () => disconnected,
    replayEffect: () => { cleanup?.(); cleanup = effect(); },
  };
}

test('coordinate validation rejects missing, malformed and out-of-range points', () => {
  const { getValidFarmCoordinates } = load('src/utils/farmMap.ts');
  assert.equal(getValidFarmCoordinates(undefined).length, 0);
  const points = [[15, -90], null, [NaN, 0], [91, 0], [0, 181], ['15', -90], [15], [15, -90, 5]];
  const valid = getValidFarmCoordinates(points);
  assert.equal(valid.length, 1);
  assert.equal(valid[0], points[0]);
});

test('country view waits for readiness, visibility and a short pause before a single-point flight', () => {
  const item = setup([[15, -90]]);
  item.ready();
  assert.equal(item.timers.length, 0);
  item.visible(true);
  assert.equal(item.timers.at(-1).delay, 500);
  assert.equal(item.calls.length, 0);
  item.tick();
  const flight = item.calls.find(call => call[0] === 'fly');
  assert.equal(flight[1][0], 15);
  assert.equal(flight[2], 12);
  assert.equal(flight[3].duration, 1.8);
  item.visible(false); item.visible(true); item.tick();
  assert.equal(item.calls.filter(call => call[0] === 'fly').length, 1);
});

test('multiple points are fitted together with padding and a zoom cap', () => {
  const coordinates = [[15, -90], [15.1, -90.2]];
  const item = setup(coordinates);
  item.visible(true); item.ready(); item.tick();
  const flight = item.calls.find(call => call[0] === 'bounds');
  assert.equal(flight[1], coordinates);
  assert.equal(flight[2].padding[0], 32);
  assert.equal(flight[2].maxZoom, 12);
  assert.equal(flight[2].duration, 1.8);
});

test('missing coordinates do not schedule or move the map', () => {
  const item = setup([]);
  item.ready(); item.visible(true); item.tick();
  assert.equal(item.timers.length, 0);
  assert.equal(item.calls.length, 0);
});

test('reduced motion focuses instantly rather than flying', () => {
  const item = setup([[15, -90]], { reduced: true });
  item.ready(); item.visible(true); item.tick();
  assert.equal(item.calls.some(call => call[0] === 'fly' || call[0] === 'bounds'), false);
  assert.equal(item.calls.find(call => call[0] === 'fit')[2].animate, false);
});

test('pointer, wheel, keyboard and drag interaction cancel pending automatic focus', () => {
  for (const event of ['pointerdown', 'wheel', 'keydown', 'dragstart']) {
    const item = setup([[15, -90]]);
    item.ready(); item.visible(true);
    (item.events.get(event) || item.mapEvents.get(event))();
    item.tick();
    assert.equal(item.calls.length, 0);
    item.visible(false); item.visible(true); item.tick();
    assert.equal(item.calls.length, 0);
  }
});

test('interaction stops a running flight and cleanup removes listeners and observers', () => {
  const item = setup([[15, -90]]);
  item.ready(); item.visible(true); item.tick();
  item.events.get('pointerdown')();
  assert.equal(item.calls.filter(call => call[0] === 'stop').length, 1);
  item.cleanup();
  assert.equal(item.events.size, 0);
  assert.equal(item.mapEvents.size, 0);
  assert.equal(item.documentEvents.size, 0);
  assert.equal(item.disconnected(), true);
});

test('hidden tabs defer focusing and strict effect replay does not consume the initial flight', () => {
  const item = setup([[15, -90]], { observing: false });
  item.ready();
  item.replayEffect();
  item.document.hidden = true;
  item.ready(); item.tick();
  assert.equal(item.calls.length, 0);
  item.document.hidden = false;
  item.documentEvents.get('visibilitychange')(); item.tick();
  assert.equal(item.calls.filter(call => call[0] === 'fly').length, 1);
});

test('unmount cancels the delayed flight before it can run', () => {
  const item = setup([[15, -90]], { observing: false });
  item.ready(); item.cleanup(); item.tick();
  assert.equal(item.calls.length, 0);
});

test('cleanup after the parent destroys an animating Leaflet map must not call public stop', () => {
  const item = setup([[15, -90]], { observing: false });
  item.ready(); item.tick();
  assert.ok(item.calls.some(call => call[0] === 'fly'));
  item.removeMap();
  assert.doesNotThrow(() => item.cleanup());
  assert.equal(item.calls.filter(call => call[0] === 'stop').length, 0);
  assert.equal(item.mapEvents.size, 0);
  assert.equal(item.events.size, 0);
  assert.equal(item.documentEvents.size, 0);
});

test('a missing map pane also guards teardown if the unload event was not received', () => {
  const item = setup([[15, -90]], { observing: false });
  item.ready(); item.tick(); item.removeMap(false);
  assert.doesNotThrow(() => item.cleanup());
  assert.equal(item.calls.filter(call => call[0] === 'stop').length, 0);
});

test('cleanup stops a running flight once while its map is still alive', () => {
  const item = setup([[15, -90]], { observing: false });
  item.ready(); item.tick(); item.cleanup(); item.cleanup();
  assert.equal(item.calls.filter(call => call[0] === 'stop').length, 1);
});

test('queued readiness, intersection and timer callbacks do nothing after cleanup or map removal', () => {
  for (const dispose of ['cleanup', 'removeMap']) {
    const item = setup([[15, -90]]);
    item.ready(); item.visible(true);
    const timer = item.timers[0];
    item[dispose]();
    item.ready(); item.visible(true); timer.fn();
    assert.equal(item.calls.length, 0);
    item.cleanup();
  }
});
