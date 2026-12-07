const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, overrides = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, module,
    require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id) });
  return module.exports;
}

function transition(reducedMotion) {
  const motion = { div: 'motion-div' };
  const { default: Transition } = load('src/components/LoadingScreenTransition.tsx', {
    'framer-motion': { motion, useReducedMotion: () => reducedMotion },
    './Loader': { default: () => null, __esModule: true },
  });
  return Transition();
}

test('initial screen has no entrance and exits through a true viewport-sized circle', () => {
  const root = transition(false);
  assert.equal(root.props.initial, false);
  assert.equal(root.props.animate, 'open');
  assert.equal(root.props.exit, 'closed');
  const surface = root.props.children;
  assert.equal(surface.props.variants.open.clipPath, 'circle(75vmax at 50% 50%)');
  assert.equal(surface.props.variants.closed.clipPath, 'circle(0vmax at 50% 50%)');
  // A 75vmax radius covers even the square viewport's half-diagonal.
  assert.ok(75 >= 100 * Math.SQRT1_2);
  assert.equal(surface.props.variants.open.transition.duration, 0);
  assert.ok(surface.props.variants.closed.transition.duration > 0);
  assert.equal(surface.props.children.props.variants.closed.opacity, 0);
});

test('reduced motion uses a short fade without masking or spatial motion', () => {
  const root = transition(true);
  const surface = root.props.children;
  assert.equal(surface.props.variants.open.clipPath, 'none');
  assert.equal(surface.props.variants.closed.clipPath, 'none');
  assert.equal(root.props.variants.closed.opacity, 0);
  assert.ok(root.props.transition.duration <= 0.15);
  assert.equal(surface.props.children.props.variants.closed.y, 0);
});
