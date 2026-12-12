const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

module.exports = function customerContentHarness() {
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(__dirname, '../../src/utils/customerEmailContent.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, URL });
  return module.exports;
};
