const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const source = ts.createSourceFile('OrderOptions.tsx', fs.readFileSync(path.join(__dirname, '../src/components/OrderOptions.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let renderer;
let selectedRenderer;
let confirmRenderer;
let orderMapper;
const functions = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && ['coffeeOptionKey', 'coffeeOptionValue', 'coffeeStockBags', 'handleVarietySelect', 'handleAddItem', 'selectedCoffee'].includes(node.name.getText(source))) {
    functions.set(node.name.getText(source), node.initializer);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'map'
      && node.expression.expression.getText(source) === 'coffeeOptionsForPicker') {
    renderer = node.arguments[0];
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'map'
      && node.expression.expression.getText(source) === 'coffeeSelections') {
    const callback = node.arguments[0];
    let body = callback.body;
    while (body && ts.isParenthesizedExpression(body)) body = body.expression;
    if (body && ts.isJsxElement(body)) {
      if (body.openingElement.tagName.getText(source) === 'li') selectedRenderer = callback;
      if (body.openingElement.tagName.getText(source) === 'tr') confirmRenderer = callback;
    }
    if (ts.isVariableDeclaration(node.parent) && node.parent.name.getText(source) === 'items') orderMapper = callback;
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(renderer, 'Coffee picker renderer not found');
const keyCode = `const coffeeOptionKey = ${functions.get('coffeeOptionKey').getText(source)};`;
const compiled = ts.transpileModule(`${keyCode}\nconst renderOption = ${renderer.getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React }, fileName: 'picker.tsx',
}).outputText;
const renderOption = vm.runInNewContext(`${compiled}\nrenderOption;`, {
  React, selectedCoffeeKey: '', handleVarietySelect: () => {},
  coffeeOptionValue: (item) => item.optionValue || item.Variety,
  coffeeStockBags: (item) => Number(item['30 KG Sacks']),
  toNum: (value) => Number(value),
});
const item = {
  id: 'coffee', Variety: '2026 - Catuai Bourbon', Farm: 'Santa Ana',
  Process: 'Natural Carbonic Maceration', '30 KG Sacks': '2', Price: '13.55',
};
const render = (overrides = {}) => renderToStaticMarkup(renderOption({ ...item, ...overrides }, 0));
assert.ok(selectedRenderer && confirmRenderer && orderMapper, 'Selected coffee renderers and payload mapper not found');
const selectionCode = ts.transpileModule(`const selected = ${selectedRenderer.getText(source)}; const confirmation = ${confirmRenderer.getText(source)}; const payload = ${orderMapper.getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React }, fileName: 'selection.tsx',
}).outputText;
const selectionAPI = vm.runInNewContext(`${selectionCode}\n({ selected, confirmation, payload });`, {
  React, BAG_KG: 24, setCoffeeSelections: () => {}, lineSubtotal: (item) => item.amount * (item.bagKg || 24) * item.price,
});
const selectedItem = { inventoryItemId: 'coffee', variety: '2026 - Catuai Bourbon (Santa Ana)', process: 'Natural Carbonic Maceration', amount: 1, bagKg: 23, price: 13.55, sourceType: 'inventory' };
const renderSelected = (overrides = {}) => renderToStaticMarkup(selectionAPI.selected({ ...selectedItem, ...overrides }, 0));

function pickerSetup(options) {
  const context = {
    visibleSheetData: options, selectedCoffeeKey: '', coffeeSelections: [], amount: 2, price: 0,
    BAG_KG: 24, toNum: (value) => Number(value), alerts: [],
  };
  for (const field of ['SelectedCoffeeKey', 'CoffeeQuery', 'ShowCoffeeOptions', 'Price', 'StockAvailable', 'Amount']) {
    const key = field[0].toLowerCase() + field.slice(1);
    context[`set${field}`] = (value) => { context[key] = value; };
  }
  context.setCoffeeSelections = (update) => { context.coffeeSelections = update(context.coffeeSelections); };
  context.alert = (message) => context.alerts.push(message);
  const declarations = ['coffeeOptionKey', 'coffeeOptionValue', 'coffeeStockBags', 'handleVarietySelect', 'handleAddItem'].map(name => `const ${name} = ${functions.get(name).getText(source)};`);
  declarations.push(`const findSelectedCoffee = ${functions.get('selectedCoffee').arguments[0].getText(source)};`);
  const code = ts.transpileModule(declarations.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const api = vm.runInNewContext(`${code}\n({ key: coffeeOptionKey, select: handleVarietySelect, add: handleAddItem, find: findSelectedCoffee });`, context);
  Object.defineProperty(context, 'selectedCoffee', { get: () => api.find() });
  return { api, state: context };
}

test('contract reserved coffee shows its process underneath the farm and retains contract details', () => {
  const html = render({ sourceType: 'contract_reserved', contractId: 'contract', contractNo: 'C-26-0028', contractSelectionIndex: 0 });
  assert.match(html, /Santa Ana/);
  assert.match(html, /Natural Carbonic Maceration/);
  assert.match(html, /Contract C-26-0028/);
  assert.ok(html.indexOf('Santa Ana') < html.indexOf('Natural Carbonic Maceration'));
  assert.ok(html.indexOf('Natural Carbonic Maceration') < html.indexOf('Contract C-26-0028'));
  assert.match(html, /2 reserved bags/);
  assert.match(html, /GBP 13.55\/kg/);
});
test('normal inventory still shows its process without a contract badge', () => {
  const html = render({ sourceType: 'inventory', Process: 'Double Fermentation Washed' });
  assert.match(html, /Double Fermentation Washed/);
  assert.doesNotMatch(html, /Contract/);
});
test('same farm and variety remain visually distinguishable by process', () => {
  for (const process of ['Natural', 'Washed', 'Natural Carbonic Maceration']) {
    const html = render({ sourceType: 'contract_reserved', Process: process, contractNo: 'C-26-0028' });
    assert.match(html, /Santa Ana/);
    assert.ok(html.includes(process));
  }
});
test('missing process does not invent a process; metadata is HTML-escaped', () => {
  assert.doesNotMatch(render({ Process: '' }), /Natural Carbonic Maceration/);
  const html = render({ Process: '<script>alert(1)</script> & Washed' });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Washed/);
});

test('selecting same-named coffees uses the inventory ID and the correct price and stock', () => {
  const first = { ...item, id: 'natural', Process: 'Natural', Price: '11.45', '30 KG Sacks': '15' };
  const second = { ...item, id: 'washed', Process: 'Washed', Price: '9.55', '30 KG Sacks': '13' };
  const { api, state } = pickerSetup([first, second]);
  api.select(api.key(second));
  assert.equal(api.find().id, 'washed');
  assert.equal(state.price, 9.55);
  assert.equal(state.stockAvailable, 13);
  api.add();
  assert.equal(state.coffeeSelections[0].inventoryItemId, 'washed');
  assert.equal(state.coffeeSelections[0].variety, '2026 - Catuai Bourbon (Santa Ana)');
  assert.equal(state.coffeeSelections[0].price, 9.55);
  assert.equal(state.coffeeSelections[0].process, 'Washed');
  api.select(api.key(first)); state.amount = 1; api.add();
  assert.equal(state.coffeeSelections.length, 2);
  api.select(api.key(second)); state.amount = 1; api.add();
  assert.equal(state.coffeeSelections.length, 2);
  assert.equal(state.alerts.length, 1);
});
test('same-named reserved lines retain their contract selection index and old payload labels', () => {
  const first = { ...item, id: 'natural', Process: 'Natural', sourceType: 'contract_reserved', contractId: 'contract', contractNo: 'C-26-0028', contractSelectionIndex: 0, optionValue: '2026 - Catuai Bourbon (Santa Ana) - Contract C-26-0028' };
  const second = { ...first, id: 'washed', Process: 'Washed', contractSelectionIndex: 1 };
  const third = { ...first, contractSelectionIndex: 2 };
  const { api, state } = pickerSetup([first, second, third, { ...first, sourceType: 'inventory', contractId: undefined, contractSelectionIndex: undefined }]);
  assert.notEqual(api.key(first), api.key(third));
  assert.notEqual(api.key(first), api.key(state.visibleSheetData[3]));
  api.select(api.key(second)); api.add();
  assert.equal(state.coffeeSelections[0].inventoryItemId, 'washed');
  assert.equal(state.coffeeSelections[0].contractId, 'contract');
  assert.equal(state.coffeeSelections[0].contractSelectionIndex, 1);
  assert.equal(state.coffeeSelections[0].variety, second.optionValue);
  assert.equal(state.coffeeSelections[0].process, 'Washed');
  api.select(api.key(first)); state.amount = 1; api.add();
  assert.equal(state.coffeeSelections.length, 2);
});

test('Selected Coffees displays each process beneath the same coffee name without changing totals', () => {
  for (const [process, price, subtotal] of [['Natural Carbonic Maceration', 13.55, '311.65'], ['Double Fermentation Washed', 9.55, '219.65'], ['Natural', 11.45, '263.35']]) {
    const html = renderSelected({ process, price });
    assert.ok(html.indexOf(selectedItem.variety) < html.indexOf(process));
    assert.ok(html.includes(subtotal));
  }
  const reserved = renderSelected({ sourceType: 'contract_reserved', contractNo: 'C-26-0028', companyName: 'Test Company' });
  assert.match(reserved, /Natural Carbonic Maceration/);
  assert.match(reserved, /Reserved contract C-26-0028/);
});
test('confirmation also displays process; missing values are omitted and HTML is escaped', () => {
  const html = renderToStaticMarkup(selectionAPI.confirmation(selectedItem, 0));
  assert.match(html, /Natural Carbonic Maceration/);
  assert.doesNotMatch(renderSelected({ process: undefined }), /Natural Carbonic Maceration/);
  assert.match(renderSelected({ process: '<b>Washed</b>' }), /&lt;b&gt;Washed&lt;\/b&gt;/);
});
test('display-only process is not added to the order payload for stock or reserved items', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(selectionAPI.payload(selectedItem))), {
    inventoryItemId: 'coffee', varietyName: selectedItem.variety, bags: 1, bagKg: 23, unitPricePerKg: 13.55, sourceType: 'inventory',
  });
  const reserved = selectionAPI.payload({ ...selectedItem, sourceType: 'contract_reserved', contractId: 'contract', contractNo: 'C-26-0028', contractSelectionIndex: 2 });
  assert.equal(reserved.contractId, 'contract');
  assert.equal(reserved.contractSelectionIndex, 2);
  assert.equal(Object.hasOwn(reserved, 'process'), false);
});

module.exports = { renderCoffeeOption: render, renderSelectedCoffee: renderSelected };
