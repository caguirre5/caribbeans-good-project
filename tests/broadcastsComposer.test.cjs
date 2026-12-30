const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const createBackend = require('./helpers/broadcastHarness.cjs');

// Exercise real component handlers and the real sender against in-memory services.
function composer(backend) {
  const slots = [];
  const effects = [];
  const timers = new Set();
  const requests = [];
  let cursor = 0;
  let nextId = 0;
  const memo = (factory, deps) => {
    const index = cursor++;
    if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index].deps[i]))) {
      slots[index] = { value: factory(), deps };
    }
    return slots[index].value;
  };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; slots[index] ||= { current: initial }; return slots[index]; },
    useMemo: memo,
    useCallback: (callback, deps) => memo(() => callback, deps),
    useEffect(callback, deps) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index].deps[i]))) {
        const previous = slots[index];
        slots[index] = { deps };
        effects.push(() => { previous?.cleanup?.(); slots[index].cleanup = callback(); });
      }
    },
  };
  const request = async body => {
    requests.push(structuredClone(body));
    const response = await backend.request(body);
    if (response.status >= 400) throw new Error(response.body.error);
    return response.body;
  };
  function load(file, overrides) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(compiled, { exports: module.exports, module, AbortController, structuredClone,
      crypto: { randomUUID: () => `ui-${++nextId}` },
      window: { confirm: () => true, setTimeout: callback => { timers.add(callback); return callback; }, clearTimeout: callback => timers.delete(callback) },
      document: { activeElement: null, body: { style: {} }, addEventListener() {}, removeEventListener() {} },
      require: name => Object.hasOwn(overrides, name) ? overrides[name] : require(name),
    });
    return module.exports;
  }
  const api = load('src/utils/broadcasts.ts', { './bulkEmail': { bulkEmailRequest: request } });
  const History = () => null;
  const Component = load('src/pages/Portal/AdminSection/BroadcastsManager.tsx', {
    react,
    '@fortawesome/react-fontawesome': { FontAwesomeIcon: () => null },
    '../../../components/BulkEmailHistory': { __esModule: true, default: History, BulkEmailResult: () => null },
    '../../../utils/eventPublication': { finishEventPublication: async () => false },
    '../../../utils/broadcasts': api,
    '../../../utils/bulkEmail': { bulkEmailRequest: request, runBulkEmailJob: async (id, retry, signal, progress) => {
      let job;
      do { job = await request({ action: 'process', jobId: id }); progress(job); } while (job.pending);
      return job;
    } },
    '../../../styles/admin-forms.css': {}, './BroadcastsManager.css': {},
  }).default;
  let tree;
  const render = () => { cursor = 0; tree = Component(); effects.splice(0).forEach(effect => effect()); return tree; };
  const walk = node => {
    if (Array.isArray(node)) return node.flatMap(item => walk(item));
    return node && typeof node === 'object' ? [node, ...walk(node.props?.children)] : [];
  };
  const all = () => walk(tree);
  const label = name => all().find(node => node.type === 'label' && node.props.children?.[0] === name);
  const button = text => all().find(node => node.type === 'button' && allText(node).includes(text));
  const settle = async () => {
    for (let i = 0; i < 12; i++) {
      render();
      const scheduled = [...timers]; timers.clear(); scheduled.forEach(callback => callback());
      for (let tick = 0; tick < 16; tick++) await Promise.resolve();
    }
    render();
  };
  return { render, settle, all, label, button, requests, history: () => all().find(node => node.type === History) };
}

function allText(node) {
  if (Array.isArray(node)) return node.map(allText).join('');
  if (node && typeof node === 'object') return allText(node.props?.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

test('the global history opens in the Broadcasts Send history tab without sending mail', async () => {
  const backend = createBackend();
  const ui = composer(backend);
  await ui.settle();
  assert.equal(ui.history(), undefined);
  ui.button('Send history').props.onClick(); ui.render();
  assert.ok(ui.history());
  assert.equal(ui.history().props.purposeFilter, undefined);
  assert.equal(backend.calls.length, 0);
});

test('fill message, select two-account group, confirm and send without a save or self-test step', async () => {
  const backend = createBackend();
  await backend.request({ action: 'saveBroadcastGroup', group: {
    id: 'two-test-accounts', name: 'Two test accounts', description: '', userIds: ['alice', 'bob'], revision: 0,
  } });
  const ui = composer(backend);
  await ui.settle();
  for (const [label, value] of [['Subject', 'A real group message'], ['Message heading', 'Hello'], ['Paragraph', 'An update for our two accounts.']]) {
    const field = ui.label(label).props.children[1];
    field.props.onChange({ target: { value } });
    ui.render();
  }
  ui.all().find(node => node.type === 'input' && node.props.type === 'radio' && !node.props.checked).props.onChange();
  ui.render();
  const group = ui.all().find(node => node.type === 'label' && allText(node).includes('Two test accounts (2)'));
  group.props.children[0].props.onChange();
  await ui.settle();
  assert.equal(ui.button('Send message').props.disabled, false);
  ui.button('Send message').props.onClick();
  ui.render();
  assert.equal(ui.button('Send to 2 recipients').props.disabled, true);
  ui.all().find(node => node.type === 'input' && node.props.type === 'checkbox' &&
    ui.all().some(parent => parent.type === 'label' && allText(parent).startsWith('I confirm') && parent.props.children[0] === node))
    .props.onChange({ target: { checked: true } });
  ui.render();
  const confirm = ui.button('Send to 2 recipients');
  assert.equal(confirm.props.disabled, false);
  const first = confirm.props.onClick();
  confirm.props.onClick();
  await first;
  await ui.settle();
  assert.equal(ui.requests.filter(body => body.action === 'sendBroadcast').length, 1);
  assert.equal(ui.requests.some(body => ['saveBroadcastDraft', 'sendTestBroadcast', 'startBroadcast'].includes(body.action)), false);
  assert.equal(backend.calls.length, 2);
  assert.deepEqual(backend.calls.map(call => call.Destination.ToAddresses[0]).sort(), ['alice@example.test', 'bob@example.test']);
  assert.ok(backend.calls.every(call => call.Message.Subject.Data === 'A real group message'));
  assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Message sent'));
  assert.equal(ui.label('Subject'), undefined);
  assert.equal(ui.button('Continue sending'), undefined);
  assert.ok(ui.button('Send another message'));
  ui.button('Send another message').props.onClick();
  await ui.settle();
  assert.equal(ui.label('Subject').props.children[1].props.value, '');
  assert.equal(ui.label('Message heading').props.children[1].props.value, '');
  assert.equal(ui.requests.filter(body => body.action === 'sendBroadcast').length, 1);
});

async function readyToSend(backend) {
  const ui = composer(backend);
  await ui.settle();
  for (const [label, value] of [['Subject', 'A broadcast'], ['Message heading', 'Hello'], ['Paragraph', 'An update.']]) {
    ui.label(label).props.children[1].props.onChange({ target: { value } });
    ui.render();
  }
  await ui.settle();
  ui.button('Send message').props.onClick(); ui.render();
  const confirmation = ui.all().find(node => node.type === 'label' && allText(node).startsWith('I confirm'));
  confirmation.props.children[0].props.onChange({ target: { checked: true } }); ui.render();
  return ui;
}

test('confirmation immediately replaces the form with a simple circular loader until sending completes', async () => {
  const backend = createBackend();
  const original = backend.request;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  backend.request = async body => {
    if (body.action === 'sendBroadcast') await gate;
    return original(body);
  };
  const ui = await readyToSend(backend);
  ui.button('Send to 3 recipients').props.onClick();
  await ui.settle();
  assert.equal(ui.label('Subject'), undefined);
  assert.equal(ui.all().some(node => node.props?.role === 'dialog'), false);
  assert.ok(ui.all().some(node => node.props?.className === 'broadcast-send-spinner'));
  assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Sending message...'));
  assert.equal(ui.button('Send another message'), undefined);
  assert.equal(backend.calls.length, 0);
  release(); await ui.settle();
  assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Message sent'));
  assert.equal(ui.all().some(node => node.props?.className === 'broadcast-send-spinner'), false);
  assert.equal(backend.calls.length, 3);
});

test('interrupted sends offer continuation only for pending recipients and reuse the same job', async () => {
  const backend = createBackend();
  const original = backend.request;
  let interrupted = true;
  backend.request = async body => {
    if (body.action === 'process' && interrupted) throw new Error('Connection interrupted');
    return original(body);
  };
  const ui = await readyToSend(backend);
  ui.button('Send to 3 recipients').props.onClick(); await ui.settle();
  assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Send not finished'));
  assert.ok(ui.button('Continue sending'));
  assert.equal(ui.label('Subject'), undefined);
  interrupted = false;
  ui.button('Continue sending').props.onClick(); await ui.settle();
  assert.equal(ui.button('Continue sending'), undefined);
  assert.ok(ui.button('Send another message'));
  assert.equal(backend.calls.length, 3);
  assert.equal(ui.requests.filter(body => body.action === 'sendBroadcast').length, 1);
});

test('rejections and uncertain outcomes do not display a success state or offer automatic continuation', async () => {
  for (const code of ['MessageRejected', 'NetworkingError']) {
    const backend = createBackend();
    backend.state.errors['alice@example.test'] = Object.assign(new Error('Unable to send'), { code });
    const ui = await readyToSend(backend);
    ui.button('Send to 3 recipients').props.onClick(); await ui.settle();
    assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Send finished with issues'));
    assert.equal(ui.button('Continue sending'), undefined);
    assert.equal(ui.all().some(node => node.type === 'h3' && allText(node) === 'Message sent'), false);
    assert.ok(ui.button('View send history'));
    assert.equal(backend.calls.length, 3);
  }
});

test('a lost initial response shows unconfirmed status and checks the same job without resending', async () => {
  const backend = createBackend();
  const original = backend.request;
  backend.request = async body => {
    const response = await original(body);
    if (body.action === 'sendBroadcast') throw new Error('Response lost');
    return response;
  };
  const ui = await readyToSend(backend);
  ui.button('Send to 3 recipients').props.onClick(); await ui.settle();
  assert.ok(ui.all().some(node => node.type === 'h3' && allText(node) === 'Send not confirmed'));
  assert.equal(ui.button('Send another message'), undefined);
  assert.equal(backend.calls.length, 0);
  ui.button('Check send status').props.onClick(); await ui.settle();
  assert.ok(ui.button('Continue sending'));
  assert.equal(backend.calls.length, 0);
  ui.button('Continue sending').props.onClick(); await ui.settle();
  assert.equal(backend.calls.length, 3);
  assert.equal(ui.requests.filter(body => body.action === 'sendBroadcast').length, 1);
});
