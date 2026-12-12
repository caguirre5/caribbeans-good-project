const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const harness = require('./helpers/internalEmailHarness.cjs');
const { renderInternalEmail } = require('../docs/backend/Backend Str/Main/routes/internalEmailTemplate');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('internal shell follows the approved layout, with a stripe below the heading and no promotion', () => {
  const mail = renderInternalEmail({ category: 'Orders', title: 'New order pending approval',
    summary: 'An order is waiting for review.', rows: [
      { label: 'Order reference', value: 'ORDER-1', emphasis: true },
      { label: 'Status', value: 'Pending approval', emphasis: true, tone: 'warning' },
    ], actionLabel: 'Review order' });
  assert.match(mail.html, /Internal notification/);
  assert.match(mail.html, /Automated internal notification/);
  assert.match(mail.html, /height="3" bgcolor="#c9d3c0"/);
  assert.ok(mail.html.indexOf('</h1>') < mail.html.indexOf('bgcolor="#c9d3c0"'));
  assert.match(mail.html, /href="https:\/\/www.caribbeangoods.co.uk\/Portal"/);
  assert.match(mail.html, />Review order<\/a>/);
  assert.match(mail.html, /scope="row"/);
  assert.match(mail.text, /Order reference: ORDER-1/);
  assert.doesNotMatch(mail.html, /instagram|facebook|linkedin|youtube|unsubscribe|Design preview|DEMO-0001|example roastery/i);
});

test('all internal fields are escaped and user-provided HTML or action URLs cannot enter the template', () => {
  const mail = renderInternalEmail({ category: '<script>bad</script>', title: '<img src=x onerror=alert(1)>',
    summary: '<b>Not markup</b>\nSecond line', rows: [{ label: '<Name>', value: 'A & B "quote"' }, null],
    sections: [{ title: '<Message>', body: '</p><script>bad()</script>' }],
    actionLabel: '<Open>', actionUrl: 'javascript:alert(1)' });
  assert.doesNotMatch(mail.html, /<script>|onerror=alert\(1\)>|javascript:/);
  assert.match(mail.html, /&lt;b&gt;Not markup&lt;\/b&gt;<br>Second line/);
  assert.match(mail.html, /A &amp; B &quot;quote&quot;/);
  assert.match(mail.html, /&lt;Open&gt;/);
});

test('existing signup alerts keep their subject, destination and plain text while gaining internal HTML', async () => {
  const api = harness();
  const result = await api.request('/sendalert', { recipientEmail: 'staff@example.test', alertMessage: 'New user: customer@example.test' });
  assert.equal(result.status, 200);
  assert.equal(result.body, 'Alert email sent successfully');
  const message = api.calls.email[0];
  assert.deepEqual(message.Destination.ToAddresses, ['staff@example.test']);
  assert.equal(message.Message.Subject.Data, 'User has signed up');
  assert.equal(message.Message.Body.Text.Data, 'New user: customer@example.test');
  assert.match(message.Message.Body.Html.Data, /Internal notification/);
});

test('order and sample staff notifications use the same existing alert route with their original subjects', async () => {
  const api = harness();
  for (const category of ['Orders', 'Samples']) {
    const subject = category === 'Orders' ? 'New order pending approval' : 'New sample request S-123 from Customer';
    await api.request('/sendalert', { recipientEmail: 'staff@example.test', subject,
      notification: { category, title: subject, summary: 'Awaiting review', rows: [{ label: 'Reference', value: '123' }] } });
    const mail = api.calls.email.at(-1);
    assert.equal(mail.Message.Subject.Data, subject);
    assert.ok(mail.Message.Body.Html.Data.includes(subject));
    assert.match(mail.Message.Body.Text.Data, /Reference: 123/);
  }
  assert.equal(api.handlers.has('post /sendinternalnotification'), false);
});

test('contact notifications retain Reply-To and the existing message in both email formats', async () => {
  const api = harness();
  const result = await api.request('/sendcontact', { recipientEmail: 'staff@example.test', firstName: 'Alice', lastName: 'Smith',
    email: 'customer@example.test', message: 'Hello <script>test</script>\nSecond line' });
  assert.equal(result.status, 200);
  assert.equal(result.body, 'Contact email sent successfully');
  const mail = api.calls.email[0];
  assert.deepEqual(mail.ReplyToAddresses, ['customer@example.test']);
  assert.equal(mail.Message.Subject.Data, 'Message from Alice Smith');
  assert.match(mail.Message.Body.Html.Data, /Hello &lt;script&gt;test&lt;\/script&gt;<br>Second line/);
  assert.match(mail.Message.Body.Text.Data, /Hello <script>test<\/script>/);
  assert.equal((await api.request('/sendcontact', { recipientEmail: 'staff@example.test' })).status, 400);
});

test('internal email failures retain existing error responses without sending fallback duplicates', async () => {
  const api = harness();
  api.state.error = new Error('SES unavailable');
  assert.equal((await api.request('/sendalert', { recipientEmail: 'staff@example.test', alertMessage: 'An update' })).status, 500);
  assert.equal(api.calls.email.length, 1);
  assert.equal(api.calls.raw.length, 0);
});

function decodedParts(raw) {
  // These fixtures use the three explicit base64 parts emitted by our builder.
  return raw.split('Content-Transfer-Encoding: base64\r\n\r\n').slice(1)
    .map(part => Buffer.from(part.split('\r\n--')[0].replace(/\r\n/g, ''), 'base64'));
}

for (const [file, route, body, filename, subject] of [
  ['awsRoutes.js', '/sendcontractdocx', { userEmail: 'customer@example.test' }, 'CoffeeAgreement.docx', 'Coffee Supply Agreement (.docx)'],
  ['docxProcessor.js', '/generate', { replacements: { EMAIL: 'customer@example.test', NAME: 'Customer' } }, 'Contract.docx', 'New contract request - customer@example.test'],
]) {
  test(`${route} preserves its two staff recipients, document bytes and filename with an internal HTML body`, async () => {
    const api = harness(file);
    assert.equal((await api.request(route, body)).status, 200);
    assert.deepEqual(api.calls.raw.map(mail => mail.Destinations[0]).sort(), ['caguirre.dt@gmail.com', 'info@caribbeangoods.co.uk']);
    for (const mail of api.calls.raw) {
      const raw = mail.RawMessage.Data;
      assert.ok(raw.includes(`Subject: ${subject}\r\n`));
      assert.ok(raw.includes(`filename="${filename}"`));
      assert.match(raw, /Content-Type: multipart\/alternative/);
      const parts = decodedParts(raw);
      assert.equal(parts.length, 3);
      assert.match(parts[0].toString(), /customer@example.test/);
      assert.match(parts[1].toString(), /Internal notification/);
      assert.match(parts[1].toString(), /#c9d3c0/);
      assert.deepEqual(parts[2], api.document);
    }
  });
}

test('frontend access details are structured data and cannot introduce raw HTML into the renderer', () => {
  const module = { exports: {} };
  const source = ts.transpileModule(read('src/utils/internalNotifications.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports });
  const notification = module.exports.accessRequestNotification('user@example.test', 'A <B>', 'Google');
  assert.equal(notification.actionLabel, 'Review access request');
  assert.match(renderInternalEmail(notification).html, /A &lt;B&gt;/);
  assert.match(renderInternalEmail(notification).text, /Sign-up method: Google/);
});

test('the customer migration leaves the internal sample and DOCX builders unchanged', () => {
  const expected = [
    ['src/components/SampleForm.tsx', 'buildAdminNotification', '31f06470bda21a78589567f0caf0491c69b2f2756f62fe5894bc1122a389e7e5'],
    ['src/components/SampleForm.tsx', 'buildSampleRows', 'becd5bce2bed1a9cecd0d85f441d2a8f5adb24c0d0635d4b9feccaa8a43b0074'],
    ['docs/backend/Backend Str/Main/routes/awsRoutes.js', 'buildRawEmailDocx', 'c67bc549454497958917aac0941a7b148340a3f2e47cfd209911dae5fd6309ae'],
  ];
  for (const [file, name, digest] of expected) {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JS);
    let actual;
    function visit(node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) actual = node.initializer.getText(source);
      ts.forEachChild(node, visit);
    }
    visit(source);
    assert.ok(actual, name);
    assert.equal(crypto.createHash('sha256').update(actual.replace(/\r\n/g, '\n')).digest('hex'), digest, name);
  }
  for (const [file, digest] of [
    ['docs/backend/Backend Str/Main/routes/internalEmailTemplate.js', '2bcb0e75437cb3517ba459d38a09455b357fd75e0ad825a5c61f7a8730e25572'],
    ['docs/backend/Backend Str/Main/routes/docxProcessor.js', 'fb2354b2aaa846f87fc624632deeced49464990d77a114202a450d0fa4de606d'],
    ['src/utils/internalNotifications.ts', 'ee5f430f2445985cb297f63a4178cc03555b764b200f4e9c07fe9b65e13b4d5c'],
  ]) assert.equal(crypto.createHash('sha256').update(read(file).replace(/\r\n/g, '\n')).digest('hex'), digest, file);
});
