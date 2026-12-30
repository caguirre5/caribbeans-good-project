const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const shared = postcss.parse(read('src/styles/admin-forms.css'));
const layout = postcss.parse(read('src/pages/Portal/AdminSection/BroadcastsManager.css'));
const page = read('src/pages/Portal/AdminSection/BroadcastsManager.tsx');

function declarations(sheet, selector) {
  const values = {};
  sheet.walkRules(rule => {
    if (rule.selectors.includes(selector)) {
      rule.walkDecls(decl => { values[decl.prop] = decl.value; });
    }
  });
  return values;
}

test('shared form tokens follow the Events control baseline', () => {
  const tokens = declarations(shared, '.admin-form');
  assert.equal(tokens['--admin-form-primary'], '#044421');
  assert.equal(tokens['--admin-form-primary-hover'], '#06603a');
  assert.equal(tokens['--admin-form-control-height'], '40px');
  assert.equal(tokens['--admin-form-icon-size'], '36px');
  assert.equal(tokens['--admin-form-radius'], '8px');
  assert.equal(tokens['--admin-form-border'], '#d1d5db');
  const events = read('src/pages/Portal/AdminSection/EventsManager.tsx');
  for (const reference of ['h-10 rounded-lg border border-gray-300 px-3 text-sm',
    'text-xs font-semibold text-gray-700', 'focus:ring-[#044421]/25',
    'focus:border-[#044421]/40', 'hover:bg-[#06603a]']) {
    assert.ok(events.includes(reference), `Events reference missing: ${reference}`);
  }
});

test('labels, focus, icon sizing, and disabled states have consistent definitions', () => {
  const inputSelector = ".admin-form input:where(:not([type='checkbox']):not([type='radio']))";
  assert.equal(declarations(shared, inputSelector).height, 'var(--admin-form-control-height)');
  assert.doesNotMatch(shared.toString(), /\.admin-form input:not\(/,
    'Base input specificity must not override focus or disabled styles');
  const label = declarations(shared, '.admin-form label');
  assert.equal(label['font-size'], '12px');
  assert.equal(label['font-weight'], '600');
  assert.equal(label.gap, '4px');
  const focus = declarations(shared, '.admin-form input:focus');
  assert.equal(focus['border-color'], 'rgb(4 68 33 / .4)');
  assert.equal(focus['box-shadow'], '0 0 0 2px var(--admin-form-focus)');
  const icon = declarations(shared, '.admin-form button[aria-label]');
  assert.equal(icon.width, 'var(--admin-form-icon-size)');
  assert.equal(icon.height, icon.width);
  assert.equal(icon.padding, '0');
  const disabled = declarations(shared, '.admin-form button:disabled');
  assert.equal(disabled.background, '#f3f4f6');
  assert.equal(disabled.color, '#9ca3af');
  assert.equal(disabled.cursor, 'not-allowed');
  assert.ok(shared.toString().includes('prefers-reduced-motion: reduce'));
});

test('requested admin forms opt in without leaking styles to other screen surfaces', () => {
  assert.match(page, /import '\.\.\/\.\.\/\.\.\/styles\/admin-forms\.css';/);
  assert.match(page, /className="broadcast-manager admin-form admin-form-surface"/);
  assert.match(page, /className="admin-primary-button"/);
  assert.match(page, /className="admin-danger-button"/);
  assert.doesNotMatch(page, /broadcast-primary/);
  shared.walkRules(rule => {
    for (const selector of rule.selectors) {
      assert.ok(selector.startsWith('.admin-form'), `Unscoped shared selector: ${selector}`);
    }
  });
  const events = read('src/pages/Portal/AdminSection/EventsManager.tsx');
  assert.match(events, /import '\.\.\/\.\.\/\.\.\/styles\/admin-forms\.css';/);
  assert.match(events, /className="admin-form admin-form-surface"/);
  assert.match(events, /<div className="w-full">/);
});

test('feature layout does not redefine control skins or reuse the email palette', () => {
  layout.walkRules(rule => {
    if (rule.parent.type === 'atrule' && rule.parent.name === 'keyframes') {
      assert.ok(rule.parent.params.startsWith('broadcast-'));
      return;
    }
    assert.ok(rule.selectors.every(selector => selector.startsWith('.broadcast-')));
    assert.ok(!rule.selectors.some(selector => /^\.broadcast-manager\s+(button|input|textarea|select|label)(?:\b|:)/.test(selector)),
      `Control styling belongs in the shared stylesheet: ${rule.selector}`);
  });
  assert.doesNotMatch(layout.toString(), /#19462b|#263c31|#c8d5cd|border-radius:\s*4px/i);
  assert.equal(declarations(layout, '.broadcast-block').border, undefined);
  assert.equal(declarations(layout, '.broadcast-block')['border-top'], '1px solid var(--admin-form-divider)');
  assert.equal(declarations(layout, '.broadcast-preview-frame').height, '650px');
  assert.match(page, /sandbox="" srcDoc=\{preview\.html\}/);
});

test('future admin work is directed to the saved standard and separate email guidance', () => {
  const guide = read('docs/admin-ui-standard.md');
  const instructions = read('AGENTS.md');
  assert.ok(instructions.includes('docs/admin-ui-standard.md'));
  assert.ok(guide.includes('EventsManager.tsx'));
  assert.ok(guide.includes('src/styles/admin-forms.css'));
  assert.ok(guide.includes('docs/caribbean-goods-email-standard.md'));
  assert.ok(guide.includes('Do not send real mail'));
});

test('send feedback uses a small circular spinner and respects reduced motion', () => {
  assert.match(page, /icon=\{faCircleNotch\} className="broadcast-send-spinner"/);
  assert.doesNotMatch(page, /Continue saved send|<Loader|<progress/);
  const spinner = declarations(layout, '.broadcast-send-spinner');
  assert.equal(spinner.width, '32px');
  assert.equal(spinner.height, '32px');
  assert.ok(layout.toString().includes('prefers-reduced-motion: reduce'));
});
