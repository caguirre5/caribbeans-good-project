const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, overrides) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, module,
    require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id) });
  return module.exports.default;
}

test('navigation runs inside a transition and only pending navigation shows the bar', () => {
  for (const pending of [false, true]) {
    let insideTransition = false;
    let destination;
    const options = { replace: true };
    const Provider = load('src/components/SiteNavigationProvider.tsx', {
      react: {
        useCallback: callback => callback,
        useTransition: () => [pending, callback => { insideTransition = true; callback(); insideTransition = false; }],
      },
      'react-router-dom': { useNavigate: () => (to, actualOptions) => {
        assert.equal(insideTransition, true);
        assert.equal(actualOptions, options);
        destination = to;
      } },
      '../contexts/SiteNavigationContext': { SiteNavigationContext: { Provider: 'provider' } },
      './PageNavigationProgress': { default: 'progress', __esModule: true },
    });
    const tree = Provider({ children: 'Current page' });
    assert.equal(tree.props.children[0], 'Current page');
    assert.equal(Boolean(tree.props.children[1]), pending);
    tree.props.value('/About', options);
    assert.equal(destination, '/About');
  }
});

function link(props = {}) {
  const navigations = [];
  const SiteLink = load('src/components/SiteLink.tsx', {
    'react-router-dom': { Link: 'link' },
    '../contexts/SiteNavigationContext': { useSiteNavigate: () => (...args) => navigations.push(args) },
  });
  return { tree: SiteLink({ to: '/Ethos', ...props }), navigations };
}

function click(overrides = {}) {
  return { button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...overrides };
}

test('normal internal links navigate exactly once without reloading the document', () => {
  let clicks = 0;
  const state = { source: 'menu' };
  const { tree, navigations } = link({ replace: true, state, onClick: () => { clicks++; } });
  const event = click();
  tree.props.onClick(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(clicks, 1);
  assert.equal(navigations.length, 1);
  assert.equal(navigations[0][0], '/Ethos');
  assert.equal(navigations[0][1].replace, true);
  assert.equal(navigations[0][1].state, state);
});

test('links preserve native modified clicks, new tabs, reloads and external destinations', () => {
  const cases = [
    [{}, { ctrlKey: true }], [{}, { metaKey: true }], [{}, { shiftKey: true }],
    [{}, { altKey: true }], [{}, { button: 1 }], [{ target: '_blank' }, {}],
    [{ reloadDocument: true }, {}], [{ to: 'https://example.com' }, {}],
    [{ to: '//example.com' }, {}],
  ];
  for (const [props, eventProps] of cases) {
    const { tree, navigations } = link(props);
    const event = click(eventProps);
    tree.props.onClick(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(navigations.length, 0);
  }
});

test('a consumer can cancel navigation', () => {
  const { tree, navigations } = link({ onClick: event => event.preventDefault() });
  tree.props.onClick(click());
  assert.equal(navigations.length, 0);
});

test('route fallback tracks initial loading and releases it on cleanup', () => {
  let effect;
  let registered = 0;
  let released = 0;
  const RoutePending = load('src/components/RoutePending.tsx', {
    react: { useContext: () => () => { registered++; return () => { released++; }; }, useEffect: callback => { effect = callback; } },
    '../contexts/LoadingScreenContext': { LoadingScreenContext: {} },
    './PageNavigationProgress': { default: 'progress', __esModule: true },
  });
  const tree = RoutePending();
  assert.equal(tree.props.children.type, 'progress');
  const cleanup = effect();
  assert.equal(registered, 1);
  cleanup();
  assert.equal(released, 1);
});

test('progress is indeterminate and has an accessible label', () => {
  const Progress = load('src/components/PageNavigationProgress.tsx', {});
  const tree = Progress();
  assert.equal(tree.props.role, 'progressbar');
  assert.equal(tree.props['aria-label'], 'Loading page');
  assert.equal(tree.props['aria-valuenow'], undefined);
});

test('public header menu uses client links rather than hard reload anchors', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/components/HeaderControls.tsx'), 'utf8');
  const ast = ts.createSourceFile('Header.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const destinations = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === 'SiteLink') {
      destinations.push(node.attributes.properties.find(attr => attr.name?.text === 'to')?.initializer.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.deepEqual(destinations, ['/Ethos', '/About', '/Roasters', '/Contact', '/Subscribe']);
});
