const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function setup() {
  const source = fs.readFileSync(path.join(__dirname, '../src/components/LoadingScreenBoundary.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const state = [];
  const timers = [];
  let cursor = 0;
  let now = 0;
  let effect;
  let cleanup;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; state[index] ??= { current: initial }; return state[index]; },
    useCallback: callback => callback,
    useEffect: callback => { effect = callback; },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: module.exports, module, Date: { now: () => now },
    window: {
      setTimeout: (callback, delay) => { const timer = { callback, delay, cancelled: false }; timers.push(timer); return timer; },
      clearTimeout: timer => { timer.cancelled = true; },
    },
    require: id => {
      if (id === 'react') return react;
      if (id === 'framer-motion') return { AnimatePresence: 'presence' };
      if (id === '../contexts/LoadingScreenContext') return { LoadingScreenContext: { Provider: 'provider' } };
      if (id === './LoadingScreenTransition') return { default: () => null, __esModule: true };
      return require(id);
    },
  });
  const Boundary = module.exports.default;
  function render() {
    cleanup?.(); cursor = 0;
    const tree = Boundary({ children: 'Page' });
    cleanup = effect();
    return tree;
  }
  const first = render();
  return {
    render, timers, register: first.props.children[0].props.value,
    advanceTo: value => { now = value; },
    visible: () => state[1], pending: () => state[0],
    leaving: () => state[2],
  };
}

test('initial page retains its screen for at least one second even when content is ready', () => {
  const item = setup();
  assert.equal(item.visible(), true);
  assert.equal(item.timers.at(-1).delay, 1000);
  item.advanceTo(1000); item.timers.at(-1).callback();
  const tree = item.render();
  assert.equal(item.visible(), false);
  assert.equal(tree.props.children[1].props.children, false);
  assert.equal(item.leaving(), true);
});

test('subsequent page loads never reopen the initial screen or impose a delay', () => {
  const item = setup();
  item.advanceTo(1000); item.timers.at(-1).callback();
  item.render().props.children[1].props.onExitComplete();
  item.render();
  const timerCount = item.timers.length;
  item.advanceTo(2000); const release = item.register(); item.render();
  assert.equal(item.visible(), false);
  assert.equal(item.leaving(), false);
  assert.equal(item.pending(), 0);
  release(); release(); item.render();
  assert.equal(item.pending(), 0);
  assert.equal(item.timers.length, timerCount);
});

test('slow loads have no extra one-second delay after finishing', () => {
  const item = setup();
  const release = item.register(); item.render();
  assert.equal(item.timers[0].cancelled, true);
  item.advanceTo(2400); release(); item.render();
  assert.equal(item.timers.at(-1).delay, 0);
});

test('overlapping screens and repeated cleanup cannot end another pending load', () => {
  const item = setup();
  const first = item.register(); const second = item.register(); item.render();
  assert.equal(item.pending(), 2);
  first(); first(); item.render();
  assert.equal(item.pending(), 1);
  assert.equal(item.visible(), true);
  second(); item.render(); assert.equal(item.pending(), 0);
});

test('covered content is inert and hidden from assistive navigation until the screen ends', () => {
  const item = setup();
  let covered = item.render().props.children[0].props.children;
  assert.equal(covered.props.inert, '');
  assert.equal(covered.props['aria-hidden'], true);
  item.advanceTo(1000); item.timers.at(-1).callback();
  const exiting = item.render();
  covered = exiting.props.children[0].props.children;
  assert.equal(covered.props.inert, '');
  exiting.props.children[1].props.onExitComplete();
  covered = item.render().props.children[0].props.children;
  assert.equal(covered.props.inert, undefined);
  assert.equal(covered.props['aria-hidden'], undefined);
});

test('initial page skips entrance animation, but keeps presence for exit', () => {
  const presence = setup().render().props.children[1];
  assert.equal(presence.props.initial, false);
  assert.equal(presence.props.children.key, 'coffee-loading-screen');
});

test('additional initial data during exit cannot be unlocked by a stale exit callback', () => {
  const item = setup();
  item.advanceTo(1000); item.timers.at(-1).callback();
  const exiting = item.render();
  const release = item.register(); item.render(); item.render();
  exiting.props.children[1].props.onExitComplete();
  assert.equal(item.visible(), true);
  assert.equal(item.leaving(), true);
  assert.equal(item.render().props.children[0].props.children.props.inert, '');
  release();
});
