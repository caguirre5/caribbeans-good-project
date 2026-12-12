const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const content = require('./helpers/customerContentHarness.cjs')();
const backend = require('../docs/backend/Backend Str/Main/routes/customerEmailTemplate');
const harness = require('./helpers/internalEmailHarness.cjs');

function builders(file, names, context = {}) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(source))) declarations.push(`const ${node.name.getText(source)} = ${node.initializer.getText(source)};`);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(declarations.length, names.length);
  const code = ts.transpileModule(`${declarations.join('\n')}\n({${names.join(',')}});`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return vm.runInNewContext(code, { ...content, ...context });
}

function wrap(html, heading = 'Your update') {
  const result = backend.renderCustomerEmail({ subject: heading, html, customerTemplate: content.customerTemplate(heading, 'Your account') });
  assert.equal((result.match(/<!doctype html>/g) || []).length, 1);
  assert.equal((result.match(/<h1 /g) || []).length, 1);
  for (const name of ['instagram', 'facebook', 'linkedin', 'youtube']) assert.ok(result.includes(`/email/social/${name}.png`));
  assert.match(result, /height="4" bgcolor="#c9d3c0"/);
  assert.doesNotMatch(result, /Internal notification|#f6f8fa/);
  return result;
}

test('content helpers escape user data, reject unsafe links and produce fragments rather than documents', () => {
  const html = content.emailParagraph('<script>alert(1)</script>\nHello & welcome') +
    content.emailSection('<Heading>', content.emailDetails([['<Key>', '<Value>']])) + content.emailButton('Open <portal>');
  assert.doesNotMatch(html, /<script>|<html>|<body>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;Value&gt;/);
  assert.throws(() => content.emailButton('Bad', 'javascript:alert(1)'));
  assert.throws(() => content.emailButton('Bad', 'https://user:password@example.test'));
  wrap(html);
});

test('the backend rejects nested documents for opt-in templates, avoiding duplicate headers and footers', () => {
  for (const html of ['<html><body>Hello</body></html>', '<body>Hi</body>', {}]) {
    assert.throws(() => backend.renderCustomerEmail({ subject: 'Hi', html, customerTemplate: content.customerTemplate('Hello', 'Account') }));
  }
});

test('welcome keeps the four original photographs, impact links and escaped customer name', () => {
  const mail = backend.renderWelcomeEmail('Alice <script>bad()</script>');
  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /Alice &lt;script&gt;/);
  assert.equal((mail.html.match(/alt="Photo /g) || []).length, 4);
  assert.match(mail.html, /width="50%"/);
  assert.match(mail.html, /treesforlife.org.uk\/groves\/474546/);
  assert.match(mail.html, /www.maiaimpact.org/);
  assert.match(mail.html, /All our coffees come in 23kg bags/);
  assert.match(mail.html, /email\/social\/youtube.png/);
  assert.match(mail.text, /Explore the portal/);
});

test('access acknowledgement stays pending without promising approval or immediate access', () => {
  const mail = backend.renderAccessRequestEmail();
  assert.match(mail.html, /received your access request/);
  assert.match(mail.html, /roasters-only/);
  assert.match(mail.html, /get back to you ASAP/);
  assert.doesNotMatch(mail.html, /has been approved|now active|access is approved/i);
  assert.match(mail.html, /email\/social\/instagram.png/);
});

test('order receipt uses persisted totals, preserves variable bag weights and handles missing delivery dates', () => {
  const { buildOrderEmailHTML } = builders('src/components/OrderOptions.tsx', ['buildOrderEmailHTML'], { BAG_KG: 23 });
  const html = buildOrderEmailHTML('Alice <B>', 'alice@example.test', [{ variety: 'Coffee <test>', amount: 2, bagKg: 30, price: 9.5 }], '', 'economy',
    { subtotal: 570, deliveryFee: 18.75, total: 588.75 }, '26-0007');
  assert.match(html, /26-0007/);
  assert.match(html, /2 bags \/ 30 kg per bag/);
  for (const amount of ['570.00', '18.75', '588.75']) assert.ok(html.includes(`GBP ${amount}`));
  assert.match(html, /Not specified/);
  assert.doesNotMatch(html, /Invalid Date|Coffee <test>|Alice <B>/);
  assert.match(html, /Coffee &lt;test&gt;/);
  wrap(html, 'Thanks for your order');
});

test('all order statuses retain their reference and tracking; only completed messages request feedback', () => {
  const { buildOrderStatusEmailHTML } = builders('src/pages/Portal/AdminSection/OrdersList.tsx', ['buildOrderStatusEmailHTML']);
  for (const status of ['pending', 'processing', 'Ready for pickup', 'On the way', 'completed', 'cancelled']) {
    const html = buildOrderStatusEmailHTML('26-0042', status, status === 'On the way' ? 'TRACK<&>' : undefined, status === 'completed');
    assert.ok(html.includes(status));
    assert.match(html, /26-0042/);
    assert.equal(html.includes('Leave a review'), status === 'completed');
    if (status === 'On the way') assert.match(html, /TRACK&lt;&amp;&gt;/);
    else assert.doesNotMatch(html, /Tracking number/);
    wrap(html, 'Your order status has changed');
  }
});

test('contract activation and status retain names, references and statuses without unescaped values', () => {
  const { buildApprovedEmailHTML } = builders('src/pages/Portal/AdminSection/Contracts/Contracts.tsx', ['buildApprovedEmailHTML']);
  const activation = buildApprovedEmailHTML('<Alice>', 'C-42');
  assert.match(activation, /&lt;Alice&gt;/);
  assert.match(activation, /C-42/);
  assert.match(activation, /Active/);
  wrap(activation, 'Your contract is now active');
  const { buildStatusEmailHTML } = builders('src/components/utils/mailTemplates.ts', ['buildStatusEmailHTML']);
  for (const status of ['active', 'completed', 'cancelled']) {
    const html = buildStatusEmailHTML('<Alice>', 'C-42', status);
    assert.ok(html.includes(status));
    wrap(html, 'Your contract status has changed');
  }
});

test('contract dispatch preserves all tracking metadata, dispatched and remaining quantities', () => {
  const { buildDispatchEmailHTML } = builders('src/components/utils/mailTemplates.ts', ['buildDispatchEmailHTML']);
  const html = buildDispatchEmailHTML({ customerName: 'Alice', contractNo: 'C-42', dispatchDateUK: '13 December 2026',
    lines: [{ variety: 'Bourbon <A>', bagsDispatched: 3, totalKg: 69, remainingBags: 7, remainingKg: 161 }],
    dispatchId: 'D-1', deliveryPostcode: 'G1 1AA', consignmentNumber: 'TRACK-42', referenceNumber: 'REF-42' });
  for (const value of ['C-42', 'D-1', 'G1 1AA', 'TRACK-42', 'REF-42', 'Dispatched bags: 3', 'Dispatched KG: 69', 'Remaining bags: 7', 'Remaining KG: 161']) assert.ok(html.includes(value), value);
  assert.match(html, /Bourbon &lt;A&gt;/);
  wrap(html, 'Dispatch confirmation');
  const noTracking = buildDispatchEmailHTML({ customerName: 'Alice', contractNo: 'C-42', dispatchDateUK: '13 December 2026', lines: [] });
  assert.doesNotMatch(noTracking, /Consignment number|Reference number|undefined|null/);
});

test('contract report retains volumes, completion and reverse chronological dispatch history', () => {
  const api = builders('src/pages/Portal/AdminSection/Contracts/ContractsList.tsx',
    ['fmtNum', 'dispatchHistoryTime', 'formatDispatchReportDate', 'buildContractStatusReportHTML']);
  const metrics = { totals: { totalBags: 10, totalKg: 230, collectedBags: 3, collectedKg: 69, remainingBags: 7, remainingKg: 161 },
    rows: [{ variety: 'Bourbon <A>', totalBags: 10, totalKg: 230, collectedBags: 3, collectedKg: 69, remainingBags: 7, remainingKg: 161 }], completion: 30 };
  const entry = { deliveryPostcode: 'G1', consignmentNumber: 'TRACK', referenceNumber: 'REF', lines: [{ variety: 'Bourbon', kg: 23, bags: 1, remainingKg: 161, remainingBags: 7 }] };
  const html = api.buildContractStatusReportHTML({ roasterName: 'Alice', contractNo: 'C-42', monthYear: 'December 2026', metrics,
    dispatchHistory: [{ ...entry, dispatchId: 'OLDER', createdAt: { seconds: 1000 } }, { ...entry, dispatchId: 'NEWER', createdAt: { seconds: 2000 } }] });
  for (const value of ['230', '69', '161', '30%', 'December 2026', 'C-42', 'G1', 'TRACK', 'REF', 'Remaining after dispatch']) assert.ok(html.includes(value), value);
  assert.ok(html.indexOf('NEWER') < html.indexOf('OLDER'));
  assert.match(html, /Bourbon &lt;A&gt;/);
  wrap(html, 'Your contract status report');
});

test('signed PDF email retains the recipient, subject, filename and exact attachment bytes', async () => {
  const api = harness();
  const pdf = Buffer.from('%PDF-1.7\nSigned document\n\x00\xff');
  const response = await api.request('/sendemail', { recipientEmail: 'customer@example.test' }, { buffer: pdf });
  assert.equal(response.status, 200);
  assert.equal(api.calls.raw.length, 1);
  assert.deepEqual(api.calls.raw[0].Destinations, ['customer@example.test']);
  const raw = api.calls.raw[0].RawMessage.Data;
  assert.match(raw, /Subject: Your Coffee Supply Agreement\r\n/);
  assert.match(raw, /filename="signed_contract.pdf"/);
  const parts = raw.split('Content-Transfer-Encoding: base64\r\n\r\n').slice(1)
    .map(part => Buffer.from(part.split('\r\n--')[0].replace(/\r\n/g, ''), 'base64'));
  assert.equal(parts.length, 3);
  assert.equal(parts[0].toString(), 'Attached is your coffee supply agreement.');
  assert.match(parts[1].toString(), /email\/social\/instagram.png/);
  assert.doesNotMatch(parts[1].toString(), /Internal notification/);
  assert.deepEqual(parts[2], pdf);
});
