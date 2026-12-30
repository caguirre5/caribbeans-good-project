const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const template = require('../../docs/backend/Backend Str/Main/routes/internalEmailTemplate');

module.exports = function internalEmailHarness(file = 'awsRoutes.js') {
  const handlers = new Map();
  const calls = { email: [], raw: [], storage: [] };
  const state = { error: null };
  const document = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0xff, 1, 2]);
  const stored = new Map([['CoffeeAgreement.docx', document], ['CoffeeAgreement_Order.docx', document]]);
  const router = {};
  for (const method of ['post', 'put', 'delete']) router[method] = (url, ...middleware) => handlers.set(`${method} ${url}`, middleware.at(-1));
  const ses = {
    sendEmail(params) {
      calls.email.push(structuredClone(params));
      return { promise: async () => { if (state.error) throw state.error; return { MessageId: 'fake-email' }; } };
    },
    sendRawEmail(params, callback) {
      calls.raw.push(structuredClone(params));
      callback?.(state.error, state.error ? null : { MessageId: 'fake-raw' });
      return { promise: async () => { if (state.error) throw state.error; return { MessageId: 'fake-raw' }; } };
    },
  };
  const s3 = {
    getObject(params) { calls.storage.push(params); return { promise: async () => ({ Body: stored.get(params.Key) }) }; },
    putObject(params) { stored.set(params.Key, params.Body); return { promise: async () => ({}) }; },
  };
  class FakeDocxtemplater {
    setData() {}
    render() {}
    getZip() { return { generate: () => document }; }
  }
  const source = fs.readFileSync(path.join(__dirname, '../../docs/backend/Backend Str/Main/routes', file), 'utf8');
  vm.runInNewContext(source, { module: { exports: {} }, Buffer, console: { log() {}, error() {} },
    require: name => {
      if (name === 'express') return { Router: () => router };
      if (name === '../config/awsConfig') return { ses, s3 };
      if (name === './internalEmailTemplate') return template;
      if (name === './customerEmailTemplate') return require('../../docs/backend/Backend Str/Main/routes/customerEmailTemplate');
      if (name === './sampleAdmin') return require('../../docs/backend/Backend Str/Main/routes/sampleAdmin');
      if (name === './eventParticipation') return require('../../docs/backend/Backend Str/Main/routes/eventParticipation');
      if (name === 'multer') return () => ({ single: () => () => {}, array: () => () => {} });
      if (name === 'uuid') return { v4: () => 'fake-id' };
      if (name === 'aws-sdk') return { SES: class { constructor() { return ses; } }, S3: class { constructor() { return s3; } } };
      if (name === 'pizzip') return class {};
      if (name === 'docxtemplater') return FakeDocxtemplater;
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const request = async (url, body, file) => {
    let status = 200;
    let response;
    const res = { status(value) { status = value; return res; }, send(value) { response = value; return res; }, json(value) { response = value; return res; } };
    await handlers.get(`post ${url}`)({ body, file }, res);
    return { status, body: response };
  };
  return { calls, state, request, document, handlers };
};
