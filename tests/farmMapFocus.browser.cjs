// Real React/Leaflet lifecycle, no auth, backend, tile requests or app server.
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const root = path.join(__dirname, '..');

async function run() {
  const entry = `import React,{useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {MapContainer,CircleMarker} from 'react-leaflet';
    import L from 'leaflet'; import 'leaflet/dist/leaflet.css';
    import FarmMapFocus from './src/components/FarmMapFocus';
    import RouteErrorBoundary from './src/components/RouteErrorBoundary';
    window.IntersectionObserver=undefined;
    window.flights=0;
    const fly=L.Map.prototype.flyTo;
    L.Map.prototype.flyTo=function(...args){window.flights++;return fly.apply(this,args)};
    const points={single:[[15.65,-91.5]],multiple:[[15.65,-91.5],[15.7,-91.6],[15.6,-91.55]]};
    function App(){const [farm,setFarm]=useState(null);return <RouteErrorBoundary>
      {farm ? <><button onClick={()=>setFarm(null)}>Back to all farms</button>
        <MapContainer key={farm} center={[15.877539,-90.368891]} zoom={7} style={{height:450,width:'100%'}} scrollWheelZoom={false}>
          <FarmMapFocus coordinates={points[farm]}/>{points[farm].map((point,index)=><CircleMarker key={index} center={point} radius={6}/>)}</MapContainer></>:
        <><h1>All farms</h1><button onClick={()=>setFarm('single')}>Single farm</button><button onClick={()=>setFarm('multiple')}>Multiple points</button></>}
    </RouteErrorBoundary>}
    createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, absWorkingDir: root,
    bundle: true, write: false, outdir: path.join(root, 'dist-test'), format: 'iife', loader: { '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' } });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'no-preference' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      await page.route('**/*', route => { errors.push(`Unexpected external request: ${route.request().url()}`); return route.abort(); });
      await page.setContent(`<html><head><style>${css}body{margin:20px;font-family:Arial,sans-serif}button{padding:12px;margin:8px}</style></head><body><div id="root"></div></body></html>`);
      await page.addScriptTag({ content: javascript });
      const assertList = async () => {
        await page.getByRole('heading', { name: 'All farms', exact: true }).waitFor({ timeout: 3000 });
        assert.equal(await page.getByText('This page could not be loaded.', { exact: true }).count(), 0);
        assert.deepEqual(errors, []);
      };
      await assertList();
      for (let cycle = 0; cycle < 6; cycle++) {
        const before = await page.evaluate(() => window.flights);
        await page.getByRole('button', { name: cycle % 2 ? 'Multiple points' : 'Single farm', exact: true }).click();
        await page.locator('.leaflet-container').waitFor();
        if (cycle < 4) {
          await page.waitForFunction(count => window.flights > count, before);
          await page.waitForTimeout(cycle % 2 ? 600 : 100);
        }
        await page.getByRole('button', { name: 'Back to all farms', exact: true }).click();
        await assertList();
      }
      // Completed flights and reduced-motion maps must still unmount cleanly.
      await page.getByRole('button', { name: 'Multiple points', exact: true }).click();
      await page.waitForTimeout(2600);
      await page.getByRole('button', { name: 'Back to all farms', exact: true }).click(); await assertList();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const before = await page.evaluate(() => window.flights);
      await page.getByRole('button', { name: 'Single farm', exact: true }).click();
      await page.waitForTimeout(700);
      assert.equal(await page.evaluate(() => window.flights), before);
      await page.getByRole('button', { name: 'Back to all farms', exact: true }).click(); await assertList();
      await page.close();
      console.log(`PASS real Leaflet opening/closing maps at ${width}px`);
    }
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
