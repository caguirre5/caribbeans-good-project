const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../infra/cloudfront/spa-router.js'), 'utf8'), context);

for (const uri of ['/', '/Portal', '/MyOrders', '/MyAccount', '/About', '/Forum/post/123']) {
  for (const method of ['GET', 'HEAD']) {
    test(`${method} ${uri} serves the SPA entry point`, () => {
      const request = { uri, method, querystring: { search: { value: 'coffee' } } };
      assert.equal(context.handler({ request }), request);
      assert.equal(request.uri, '/index.html');
      assert.equal(request.querystring.search.value, 'coffee');
    });
  }
}

for (const uri of ['/index.html', '/assets', '/assets/', '/assets/index-a1.js', '/assets/missing', '/vite.svg', '/PrivacyPolicy.txt', '/.well-known/security.txt']) {
  test(`preserves the resource path ${uri}`, () => {
    const request = { uri, method: 'GET' };
    assert.equal(context.handler({ request }).uri, uri);
  });
}

for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
  test(`does not rewrite ${method} requests`, () => {
    const request = { uri: '/Portal', method };
    assert.equal(context.handler({ request }).uri, '/Portal');
  });
}
