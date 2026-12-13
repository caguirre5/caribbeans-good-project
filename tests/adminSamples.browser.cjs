// Isolated browser checks: real component, fake auth/catalog/backend, no server or emails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const root = path.join(__dirname, '..');
const output = path.join(os.tmpdir(), 'caribbean-admin-samples-check');

async function run() {
  const mockAuth = `const user = {uid:'admin',email:'admin@example.test',getIdToken:async()=>'fake-token'}; export const useAuth = () => ({currentUser:user,userRoles:['admin']});`;
  const mockFirestore = `let sequence=0; export const getFirestore=()=>({}); export const collection=()=>({}); export const doc=()=>({id:'sample_test'+(++sequence)});`;
  const mockCatalog = `export const fetchReadableInventoryDocs=async()=>Array.from({length:9},(_,i)=>({id:'coffee'+i,data:()=>({availableForSamples:true,farm:'Farm '+i,variety:'Bourbon',process:'Washed',harvestYear:'2026'})}));`;
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client'; import AdminSampleRequest from './src/components/AdminSampleRequest';
    window.historyFixtures=[{id:'old',source:'admin',customerUid:null,customerName:'Returning guest',customerEmail:'guest@example.test',company:'Guest Roastery',phone:'123',createdAt:'2026-12-12',address:{line1:'10 Previous Road',line2:'',city:'Glasgow',region:'Scotland',postcode:'G1',country:'United Kingdom'}}];
    createRoot(document.getElementById('root')).render(<AdminSampleRequest requests={window.historyFixtures} onClose={()=>{window.closedDialog=true}} onView={id=>{window.viewed=id}}/>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, absWorkingDir: root, bundle: true, write: false,
    outdir: output, format: 'iife', define: { 'import.meta.env.VITE_FULL_ENDPOINT': '"https://backend.invalid"', 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'isolated-services', setup(api) {
      api.onResolve({ filter: /AuthContext$/ }, () => ({ path: 'auth', namespace: 'mock' }));
      api.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path: 'firestore', namespace: 'mock' }));
      api.onResolve({ filter: /inventoryVisibility$/ }, () => ({ path: 'inventory', namespace: 'mock' }));
      api.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: ({ auth: mockAuth, firestore: mockFirestore, inventory: mockCatalog })[args.path], loader: 'js' }));
    } }] });
  const css = await postcss([tailwind({ content: [{ raw: fs.readFileSync(path.join(root, 'src/components/AdminSampleRequest.tsx'), 'utf8'), extension: 'tsx' }], corePlugins: { preflight: true } })]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const styles = css.css + bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const calls = []; let loseCreate = false, saved = false;
      await page.route('**/*', async route => {
        assert.equal(new URL(route.request().url()).hostname, 'backend.invalid', 'no real network requests');
        const body = route.request().postDataJSON(); calls.push(body);
        if (body.action === 'customers') return route.fulfill({ json: { customers: [{ uid: 'user', name: 'Registered customer', email: 'registered@example.test', company: 'Registered Roastery', phone: '' }] } });
        if (body.action === 'create') { saved = true; if (loseCreate) return route.abort(); await new Promise(resolve => setTimeout(resolve, 300)); }
        if (body.action === 'status') assert.equal(saved, true);
        return route.fulfill({ json: { id: body.requestId, requestNo: 'S-SAMPLE_T', customerUid: body.customerUid || null, notifications: { status: 'sent' } } });
      });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.setContent(`<html><head><style>${styles}body{font-family:Arial,sans-serif}</style></head><body><div id="root"></div></body></html>`);
      await page.addScriptTag({ content: javascript });
      const customerPicker = page.getByRole('combobox', { name: 'Customer or previous contact', exact: true });
      await customerPicker.waitFor();
      assert.equal(await customerPicker.count(), 1);
      assert.equal(await page.getByRole('searchbox').count(), 0);
      await customerPicker.fill('guest@example.test');
      const suggestions = page.getByRole('listbox', { name: 'Customers and previous contacts' });
      assert.equal(await suggestions.getByRole('option').count(), 1);
      await page.screenshot({ path: path.join(output, `customer-picker-${width}.png`) });
      await suggestions.getByRole('option', { name: /Returning guest/ }).click();
      assert.match(await customerPicker.inputValue(), /Returning guest/);
      assert.equal(await customerPicker.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.getByLabel('Address line 1', { exact: true }).inputValue(), '10 Previous Road');
      await customerPicker.click();
      await customerPicker.fill('nothing matches this');
      await page.getByRole('status').filter({ hasText: 'No matching customers or contacts.' }).waitFor();
      await customerPicker.press('Escape');
      assert.equal(await customerPicker.getAttribute('aria-expanded'), 'false');
      assert.notEqual(await page.evaluate(() => window.closedDialog), true);
      assert.match(await customerPicker.inputValue(), /Returning guest/);
      await customerPicker.click();
      await customerPicker.fill('Registered Roastery');
      await customerPicker.press('Enter');
      assert.equal(await page.getByLabel('Customer email', { exact: true }).inputValue(), 'registered@example.test');
      await page.getByRole('button', { name: 'Clear selected customer', exact: true }).click();
      assert.equal(await page.getByLabel('Customer email', { exact: true }).inputValue(), '');
      assert.equal(await page.getByLabel('Address line 1', { exact: true }).inputValue(), '');
      await customerPicker.fill('Returning guest');
      await customerPicker.press('ArrowDown');
      await customerPicker.press('Enter');
      assert.equal(await page.getByLabel('Customer email', { exact: true }).inputValue(), 'guest@example.test');
      await page.getByLabel('Address line 1', { exact: true }).fill('20 New Road');
      await page.getByRole('combobox', { name: /^Coffee/ }).selectOption('coffee0');
      await page.getByLabel('Quantity', { exact: true }).fill('9');
      await page.getByRole('button', { name: 'Add coffee', exact: true }).click();
      await page.screenshot({ path: path.join(output, `form-${width}.png`) });
      assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
      await page.getByRole('button', { name: 'Review request', exact: true }).click();
      await page.screenshot({ path: path.join(output, `review-${width}.png`) });
      assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
      const overflows = await page.getByRole('dialog').locator('input,select,button,p,li').evaluateAll(elements => elements.filter(element => element.scrollWidth > element.clientWidth + 2).map(element => element.outerHTML));
      assert.deepEqual(overflows, []);
      await page.getByRole('button', { name: 'Confirm and create' }).dblclick();
      await page.getByText('Creating sample request...', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('Contact name', { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Create another' }).waitFor();
      assert.equal(calls.filter(call => call.action === 'create').length, 1);
      const created = calls.find(call => call.action === 'create');
      assert.equal(created.items[0].quantity, 9); assert.equal(created.customerUid, null);
      assert.equal(created.address.line1, '20 New Road'); assert.equal(created.notifyCustomer, true);
      assert.equal(await page.evaluate(() => window.historyFixtures[0].address.line1), '10 Previous Road');
      await page.screenshot({ path: path.join(output, `success-${width}.png`) });
      await page.getByRole('button', { name: 'Create another' }).click();
      await page.getByRole('button', { name: 'Contact without an account', exact: true }).click();
      await page.getByLabel('Contact name', { exact: true }).fill('New contact');
      await page.getByLabel('Customer email', { exact: true }).fill('registered@example.test');
      await page.getByRole('button', { name: 'Select registered customer' }).click();
      assert.equal(await page.getByLabel('Customer email', { exact: true }).getAttribute('readonly'), '');
      await page.getByLabel('Address line 1', { exact: true }).fill('1 Road');
      await page.getByLabel('City', { exact: true }).fill('Glasgow'); await page.getByLabel('Postcode', { exact: true }).fill('G1');
      await page.getByRole('combobox', { name: /^Coffee/ }).selectOption('coffee1'); await page.getByRole('button', { name: 'Add coffee', exact: true }).click();
      await page.getByLabel('Send confirmation email to customer').uncheck();
      await page.getByRole('button', { name: 'Review request', exact: true }).click();
      loseCreate = true;
      await page.getByRole('button', { name: 'Confirm and create' }).click();
      await page.getByRole('button', { name: 'Check saved request' }).waitFor();
      const previousSends = calls.filter(call => call.action === 'create').length;
      await page.getByRole('button', { name: 'Check saved request' }).click();
      await page.getByRole('button', { name: 'Create another' }).waitFor();
      assert.equal(calls.filter(call => call.action === 'create').length, previousSends);
      assert.equal(calls.filter(call => call.action === 'create').at(-1).notifyCustomer, false);
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => window.closedDialog), true);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`PASS isolated admin sample workflow at ${width}px`);
    }
  } finally { await browser.close(); }
  console.log(`Screenshots: ${output}`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
