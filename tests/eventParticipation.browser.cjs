// Real admin/client components and backend handler; fake identity, database and SES.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const harness = require('./helpers/eventParticipationHarness.cjs');
const root = path.join(__dirname, '..');
const output = path.join(os.tmpdir(), 'caribbean-event-participation-check');

async function run() {
  const mockAuth = `import React,{createContext,useContext} from 'react'; export const FixtureAuth=createContext(null); export const useAuth=()=>useContext(FixtureAuth);`;
  const mockFirestore = `let sequence=0; export const getFirestore=()=>({}); export const collection=(_,name)=>({name}); export const doc=(_,name,id)=>({id:id||'new_event_'+(++sequence)}); export const orderBy=()=>null; export const query=value=>value; export const serverTimestamp=()=>null;
    export const getDocs=async()=>{const response=await fetch('https://backend.invalid/fixture/events',{method:'POST',body:JSON.stringify({action:'fixture'})}); const data=await response.json(); return {docs:data.map(item=>({id:item.id,data:()=>item.data}))}};
    export const runTransaction=async(_,callback)=>callback({get:async()=>({exists:()=>true,data:()=>({status:'published'})}),update:()=>{}});`;
  const mockBulk = `export const startBulkEmail=async()=>({}); export const runBulkEmailJob=async()=>({}); export const bulkEmailSucceeded=()=>true; export const bulkEmailProblem=()=>'';`;
  const entry = `import React,{useMemo,useState} from 'react'; import {createRoot} from 'react-dom/client';
    import {FixtureAuth} from './src/contexts/AuthContext'; import EventsPanel from './src/components/EventsPanel'; import EventsManager from './src/pages/Portal/AdminSection/EventsManager'; import OriginTrips from './src/pages/Portal/OriginTrips';
    function App(){const [role,setRole]=useState('alice');const uid=role==='trip-admin'?'admin':role==='trips'?'bob':role;const context=useMemo(()=>({currentUser:{uid,email:uid+'@example.test',displayName:uid,getIdToken:async()=>uid},userRoles:[uid==='admin'?'admin':'roaster']}),[uid]);
      return <FixtureAuth.Provider value={context}><nav style={{display:'flex',flexWrap:'wrap',gap:8,marginBottom:20}}><button onClick={()=>setRole('admin')}>Admin view</button><button onClick={()=>setRole('alice')}>Roaster view</button><button onClick={()=>setRole('bob')}>Bob view</button><button onClick={()=>setRole('trip-admin')}>Trip admin</button><button onClick={()=>setRole('trips')}>Trips view</button></nav>{uid==='admin'?<EventsManager key={role} tripEditor={role==='trip-admin'}/>:role==='trips'?<OriginTrips/>:<EventsPanel/>}</FixtureAuth.Provider>}
    createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, absWorkingDir: root, bundle: true, write: false,
    outdir: output, format: 'iife', loader: { '.webp': 'dataurl' }, define: { 'import.meta.env.VITE_FULL_ENDPOINT': '"https://backend.invalid"', 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'isolated-event-services', setup(api) {
      api.onResolve({ filter: /AuthContext$/ }, () => ({ path: 'auth', namespace: 'mock' }));
      api.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path: 'firestore', namespace: 'mock' }));
      api.onResolve({ filter: /utils\/bulkEmail$/ }, () => ({ path: 'bulk', namespace: 'mock' }));
      api.onResolve({ filter: /BulkEmailHistory$/ }, () => ({ path: 'history', namespace: 'mock' }));
      api.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: { auth: mockAuth, firestore: mockFirestore, bulk: mockBulk,
        history: 'export default function History(){return null}; export function BulkEmailResult(){return null}' }[args.path], loader: 'js', resolveDir: root }));
    } }] });
  const content = ['src/components/EventsPanel.tsx', 'src/components/EventParticipants.tsx', 'src/components/EventParticipationDialog.tsx',
    'src/components/EventModal.tsx', 'src/components/EventMutationFeedback.tsx', 'src/components/EventParticipationFields.tsx', 'src/components/AdminFieldLabel.tsx', 'src/components/EventCoverInput.tsx', 'src/pages/Portal/AdminSection/EventsManager.tsx',
    'src/components/EventGalleryInput.tsx', 'src/components/EventDetailMedia.tsx', 'src/components/EventAudienceFields.tsx', 'src/pages/Portal/OriginTrips.tsx']
    .map(file => ({ raw: fs.readFileSync(path.join(root, file), 'utf8'), extension: 'tsx' }));
  const styles = (await postcss([tailwind({ content })]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined })).css +
    bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    for (const width of [1280, 768, 390, 320]) {
      const backend = harness();
      const registration = backend.records.get('companyEvents/event1').participation;
      backend.records.set('companyEvents/manual', backend.event({ title: 'Manual tasting', participation: { ...registration, approval: 'manual' } }));
      backend.records.set('companyEvents/interest', backend.event({ title: 'Producer meet-up', participation: { ...registration, mode: 'interest' } }));
      backend.records.set('companyEvents/legacy', backend.event({ title: 'General announcement', participation: undefined }));
      const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch: width < 640 });
      const errors = [], requests = []; let loseResponse = false, plays = 0;
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'www.youtube-nocookie.com') {
          assert.equal(url.pathname, '/embed/abcdefghijk'); plays++;
          return route.fulfill({ contentType: 'text/html', body: '<p>Isolated video fixture</p>' });
        }
        if (url.hostname === 'caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com') {
          const bytes = backend.objects.get(url.pathname.slice(1));
          assert.ok(bytes, 'only images in the fake storage may be requested');
          return route.fulfill({ contentType: 'image/jpeg', body: bytes });
        }
        assert.equal(new URL(route.request().url()).hostname, 'backend.invalid', 'real network access is forbidden');
        if (route.request().url().endsWith('/fixture/page')) return route.fulfill({ contentType: 'text/html', body: `<html><head><style>${styles}body{font-family:Arial,sans-serif;margin:16px}#root{max-width:1100px;margin:auto}</style></head><body><div id="root"></div></body></html>` });
        if (route.request().url().endsWith('/fixture/events')) return route.fulfill({ json: [...backend.records.entries()].filter(([key]) => key.startsWith('companyEvents/')).map(([key, data]) => ({ id: key.split('/')[1], data })) });
        const body = route.request().postDataJSON(); requests.push(body);
        const token = route.request().headers().authorization.replace('Bearer ', '');
        const result = await backend.request(body, token);
        if (loseResponse && body.action === 'join') { loseResponse = false; return route.abort(); }
        return route.fulfill({ status: result.status, json: result.body });
      });
      await page.goto('https://backend.invalid/fixture/page');
      await page.addScriptTag({ content: javascript });
      await page.getByRole('heading', { name: 'General announcement', exact: true }).waitFor();
      assert.equal(await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'General announcement', exact: true }) }).getByRole('button', { name: /Sign up|Request a place|interested/ }).count(), 0);
      const join = async (button, confirmation, expected) => {
        await page.getByRole('button', { name: button, exact: true }).click();
        await page.getByRole('button', { name: confirmation, exact: true }).click();
        await page.getByRole('heading', { name: expected, exact: true }).waitFor();
        await page.getByRole('button', { name: 'Done', exact: true }).click();
      };
      await join('Sign up', 'Confirm registration', 'Registration confirmed');
      assert.equal(backend.entry().status, 'confirmed');
      await join("I'm interested", 'Confirm interest', 'Interest registered');
      await join('Request a place', 'Confirm request', 'Awaiting approval');
      await page.getByRole('button', { name: /My participation/ }).click();
      await page.screenshot({ path: path.join(output, `roaster-${width}.png`) });
      assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
      await page.getByRole('button', { name: 'Admin view', exact: true }).click();
      await page.getByRole('button', { name: 'Participants for Manual tasting', exact: true }).waitFor();
      const imageBytes = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 675;
        const context = canvas.getContext('2d'); context.fillStyle = '#19462b'; context.fillRect(0, 0, 1200, 675);
        context.fillStyle = '#ffffff'; context.font = '48px sans-serif'; context.fillText('Coffee cupping / cover QA', 90, 340);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      const imageFile = { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(imageBytes, 'base64') };
      await page.getByLabel('Cover image (optional)', { exact: true }).setInputFiles(imageFile);
      await page.getByRole('button', { name: 'Replace image', exact: true }).waitFor();
      assert.equal(backend.storageCalls.length, 0, 'selecting a file must not upload it before save');
      await page.getByRole('button', { name: 'Remove cover image', exact: true }).click();
      await page.getByRole('button', { name: 'Choose image', exact: true }).waitFor();
      assert.equal(backend.storageCalls.length, 0);
      const form = page.locator('.admin-form-surface');
      const headings = await form.getByRole('heading', { level: 3 }).allTextContents();
      assert.deepEqual(headings, ['Event details', 'Date & location', 'Participation', 'Publication']);
      assert.equal((await page.getByLabel('Title', { exact: true }).boundingBox()).height, 40);
      await page.getByLabel('Title', { exact: true }).fill('Customer cupping');
      await page.getByLabel('Title', { exact: true }).press('Tab');
      assert.equal(await page.getByLabel('Tag (optional)', { exact: true }).evaluate(element => document.activeElement === element), true);
      await page.getByRole('button', { name: 'All-day', exact: true }).click();
      await page.getByLabel('Start date', { exact: true }).fill('2027-01-03');
      await page.getByLabel('End date (optional)', { exact: true }).fill('2027-01-02');
      await page.getByRole('alert').filter({ hasText: 'End date cannot be earlier' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Create draft', exact: true }).isDisabled(), true);
      await page.getByLabel('End date (optional)', { exact: true }).fill('2027-01-04');
      await page.getByRole('button', { name: 'Timed', exact: true }).click();
      await page.getByLabel('Participation mode', { exact: true }).selectOption('registration');
      await page.getByLabel('Registration confirmation', { exact: true }).selectOption('manual');
      const modeHelp = page.getByRole('button', { name: 'About Participation mode', exact: true });
      assert.equal(await form.getByRole('button', { name: /^About / }).count(), 4);
      await modeHelp.hover(); assert.equal(await page.getByRole('tooltip').count(), 0);
      await modeHelp.focus(); assert.equal(await page.getByRole('tooltip').count(), 0);
      await modeHelp.press('Enter'); await page.getByRole('tooltip').waitFor();
      await modeHelp.press('Space'); assert.equal(await page.getByRole('tooltip').count(), 0);
      if (width < 640) await modeHelp.tap(); else await modeHelp.click();
      await page.getByRole('tooltip').waitFor();
      assert.match(await page.getByRole('tooltip').innerText(), /does not reserve a place/);
      const tip = await page.getByRole('tooltip').boundingBox(); assert.ok(tip.x >= 0 && tip.x + tip.width <= width);
      await page.screenshot({ path: path.join(output, `field-help-${width}.png`) });
      await page.keyboard.press('Escape'); assert.equal(await page.getByRole('tooltip').count(), 0);
      await modeHelp.click(); await page.getByLabel('Total places (optional)', { exact: true }).click();
      assert.equal(await page.getByRole('tooltip').count(), 0);
      await page.getByLabel('Total places (optional)', { exact: true }).fill('12');
      await page.getByLabel('Registration closes (optional)', { exact: true }).fill('2027-01-01T12:00');
      await page.getByLabel('Pin to top', { exact: true }).check();
      assert.equal(await page.getByLabel('Accept registrations', { exact: true }).isChecked(), true);
      await form.screenshot({ path: path.join(output, `admin-form-${width}.png`) });
      assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
      assert.equal(await form.locator('input, select, textarea, button').evaluateAll(elements => elements.every(element => {
        const control = element.getBoundingClientRect(); const surface = element.closest('.admin-form-surface').getBoundingClientRect();
        if (!control.width || !control.height) return true;
        return control.left >= surface.left && control.right <= surface.right;
      })), true, 'form controls must stay inside the form at every viewport');
      await page.getByLabel('Participation mode', { exact: true }).selectOption('interest');
      assert.equal(await page.getByLabel('Registration confirmation', { exact: true }).count(), 0);
      await page.getByLabel('Interest closes (optional)', { exact: true }).waitFor();
      await page.getByLabel('Participation mode', { exact: true }).selectOption('none');
      assert.equal(await page.getByLabel('Interest closes (optional)', { exact: true }).count(), 0);
      assert.equal(await page.getByLabel('Total places (optional)', { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Participants for Manual tasting', exact: true }).click();
      await page.getByRole('button', { name: 'Approve alice', exact: true }).click();
      await page.getByLabel('Team note (optional, included in the email)').fill('Welcome to the cupping.');
      await page.getByRole('button', { name: 'Confirm decision', exact: true }).click();
      await page.getByRole('dialog').locator('p:visible').filter({ hasText: /^Registration confirmed$/ }).waitFor();
      await page.screenshot({ path: path.join(output, `participants-${width}.png`) });
      await page.getByRole('button', { name: 'Close event dialog', exact: true }).click();
      await page.getByRole('button', { name: 'Roaster view', exact: true }).click();
      await page.getByRole('heading', { name: 'Manual tasting', exact: true }).waitFor();
      const manualCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Manual tasting', exact: true }) });
      await manualCard.getByRole('button', { name: 'View participation' }).click();
      await page.getByRole('button', { name: 'Cancel registration', exact: true }).click();
      await page.getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
      await page.getByRole('heading', { name: 'Cancelled', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      assert.equal(backend.records.get('companyEvents/manual').participationCounts.confirmed, 0);
      await page.getByRole('button', { name: 'Admin view', exact: true }).click();
      await page.getByTitle('Edit event', { exact: true }).first().click();
      await page.getByLabel('Cover image (optional)', { exact: true }).setInputFiles(imageFile);
      await page.getByRole('button', { name: 'Replace image', exact: true }).waitFor();
      await page.getByLabel('Image description (optional)', { exact: true }).fill('Roasters cupping coffee');
      await form.screenshot({ path: path.join(output, `cover-preview-${width}.png`) });
      await page.getByLabel('Status', { exact: true }).selectOption('cancelled');
      await page.getByRole('button', { name: 'Save changes', exact: true }).click();
      const beforeUploadFailure = backend.calls.length;
      backend.state.storageError = new Error('Storage unavailable');
      await page.getByRole('button', { name: 'Confirm changes', exact: true }).click();
      await page.getByRole('dialog').getByRole('alert').filter({ hasText: 'The cover could not be uploaded' }).waitFor();
      assert.equal(backend.records.get('companyEvents/event1').status, 'published');
      assert.equal(backend.calls.length, beforeUploadFailure);
      assert.equal(await page.getByRole('button', { name: 'Confirm changes', exact: true }).isEnabled(), true);
      backend.state.storageError = null;
      await page.getByRole('button', { name: 'Confirm changes', exact: true }).click();
      await page.getByRole('button', { name: 'Create draft', exact: true }).waitFor();
      assert.equal(backend.records.get('companyEvents/event1').status, 'cancelled');
      assert.ok(backend.records.get('companyEvents/event1').cover.fileKey.startsWith('EventCovers/event1/'));
      await page.getByLabel('Title', { exact: true }).fill('New farm discussion');
      await page.getByTitle('Start', { exact: true }).fill('2027-01-03T14:00');
      await page.getByRole('combobox', { name: /^Participation mode/ }).selectOption('interest');
      assert.equal(await page.getByLabel('Visibility', { exact: true }).inputValue(), 'all');
      await page.getByRole('button', { name: 'Create draft', exact: true }).click();
      await page.getByText('New farm discussion', { exact: true }).waitFor();
      assert.equal([...backend.records.values()].find(record => record.title === 'New farm discussion').participation.mode, 'interest');
      await page.screenshot({ path: path.join(output, `admin-${width}.png`) });
      assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
      await page.getByRole('button', { name: 'Roaster view', exact: true }).click();
      await page.getByRole('button', { name: /My participation/ }).click();
      await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Coffee cupping', exact: true }) }).getByText('Event cancelled', { exact: true }).waitFor();
      const covered = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Coffee cupping', exact: true }) });
      await covered.getByRole('img', { name: 'Roasters cupping coffee', exact: true }).waitFor();
      assert.equal(await covered.getByRole('img').evaluate(image => image.complete && image.naturalWidth > 0), true);
      await covered.getByRole('button', { name: 'View participation' }).click();
      await page.getByRole('dialog').getByRole('img', { name: 'Roasters cupping coffee', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close event dialog', exact: true }).click();
      await page.getByRole('button', { name: 'Bob view', exact: true }).click();
      await page.getByRole('button', { name: /^Upcoming/ }).click();
      await page.getByRole('button', { name: "I'm interested", exact: true }).click();
      loseResponse = true;
      await page.getByRole('button', { name: 'Confirm interest', exact: true }).click();
      await page.getByRole('button', { name: 'Check saved change', exact: true }).click();
      await page.getByRole('heading', { name: 'Interest registered', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      assert.equal(requests.filter(request => request.action === 'join').length, 4);
      if (width === 1280 || width === 390) {
        const tripTitle = 'Guatemala producer visit';
        const secondImageBytes = await page.evaluate(() => {
          const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 640;
          const context = canvas.getContext('2d'); context.fillStyle = '#b88e70'; context.fillRect(0, 0, 960, 640);
          context.fillStyle = '#163927'; context.font = '48px sans-serif'; context.fillText('Drying patio / gallery QA', 90, 320);
          return canvas.toDataURL('image/png').split(',')[1];
        });
        await page.getByRole('button', { name: 'Trip admin', exact: true }).click();
        await page.getByRole('heading', { name: 'Create origin trip' }).waitFor();
        const mode = page.getByRole('combobox', { name: 'Participation mode' });
        assert.equal(await mode.inputValue(), 'registration'); assert.equal(await mode.isDisabled(), true);
        assert.equal(await page.getByLabel('Registration confirmation', { exact: true }).inputValue(), 'manual');
        await page.getByLabel('Title', { exact: true }).fill(tripTitle);
        await page.getByTitle('Start', { exact: true }).fill('2027-01-06T14:00');
        await page.getByLabel('Location (optional)', { exact: true }).fill('Guatemala');
        await page.getByLabel('Itinerary (optional)', { exact: true }).fill('Day 1: Cupping with producers');
        await page.getByLabel('Gallery photos (optional)', { exact: true }).setInputFiles([imageFile, { name: 'patio.png', mimeType: 'image/png', buffer: Buffer.from(secondImageBytes, 'base64') }]);
        await page.getByLabel('Photo 2 description (optional)').fill('Coffee drying patio');
        await page.getByLabel('YouTube video link (optional)').fill('https://youtu.be/abcdefghijk');
        assert.equal(await page.getByLabel('Also show in Events').isChecked(), false);
        await page.getByLabel('Visibility', { exact: true }).selectOption('invited');
        const createDraft = page.getByRole('button', { name: 'Create draft', exact: true });
        assert.equal(await createDraft.isDisabled(), true);
        await page.getByRole('button', { name: 'Invite myself', exact: true }).click();
        const onlyInvited = page.getByRole('checkbox', { name: 'Show invited only', exact: true });
        await onlyInvited.check();
        await page.getByRole('checkbox', { name: /admin@example\.test/ }).click();
        await page.getByText('No accounts invited.', { exact: true }).waitFor();
        await onlyInvited.uncheck();
        await page.getByRole('searchbox', { name: 'Search accounts', exact: true }).fill('bob@');
        await page.getByRole('checkbox', { name: /bob@example\.test/ }).check();
        await page.getByText('1 invited / 100 max', { exact: true }).waitFor();
        assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);
        await page.getByLabel('Visibility', { exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, `invite-editor-${width}.png`) });
        await page.getByRole('button', { name: 'Create draft', exact: true }).click();
        await page.getByTitle('Review trip publication').click();
        const mailBefore = backend.calls.length;
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        await page.getByRole('heading', { name: 'Create origin trip' }).waitFor();
        assert.equal(backend.calls.length, mailBefore, 'trip publication must not send a broadcast');
        const storedTrip = [...backend.records.entries()].find(([, item]) => item.title === tripTitle);
        assert.equal(storedTrip[1].status, 'published');
        assert.deepEqual(storedTrip[1].audience, { mode: 'invited', userIds: ['bob'] });
        assert.equal(storedTrip[1].gallery.length, 2);

        await page.getByRole('button', { name: 'Trips view', exact: true }).click();
        const tripCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: tripTitle, exact: true }) });
        await tripCard.waitFor();
        await page.screenshot({ path: path.join(output, `origin-trips-${width}.png`), fullPage: true });
        await tripCard.getByRole('button', { name: 'View trip', exact: true }).click();
        await page.getByText('Day 1: Cupping with producers').waitFor();
        assert.equal(plays, 0);
        await page.getByRole('button', { name: 'Enlarge photo 2', exact: true }).click();
        const lightbox = page.getByRole('dialog', { name: 'Photo 2 of 2' });
        await lightbox.getByRole('img', { name: 'Coffee drying patio' }).waitFor();
        await lightbox.getByRole('button', { name: 'Close event dialog' }).click();
        await page.getByRole('button', { name: 'Play video' }).click();
        await page.frameLocator('iframe[title="Guatemala producer visit video"]').getByText('Isolated video fixture').waitFor();
        assert.equal(plays, 1);
        await page.getByRole('button', { name: 'Close event dialog' }).click();
        await tripCard.getByRole('button', { name: 'Request a place' }).click();
        await page.getByRole('button', { name: 'Confirm request' }).click();
        await page.getByRole('heading', { name: 'Awaiting approval' }).waitFor();
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        await tripCard.getByText('Awaiting approval', { exact: true }).waitFor();

        await page.getByRole('button', { name: 'Bob view', exact: true }).click();
        await page.getByRole('heading', { name: 'General announcement', exact: true }).waitFor();
        assert.equal(await tripCard.count(), 0);
        await page.getByRole('button', { name: 'Admin view', exact: true }).click();
        await page.getByRole('button', { name: `Participants for ${tripTitle}`, exact: true }).locator('..').getByTitle('Edit event').click();
        await page.getByLabel('Also show in Events').check();
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        await page.getByRole('button', { name: 'Confirm changes', exact: true }).click();
        await page.getByRole('heading', { name: 'Create event', exact: true }).waitFor();
        assert.equal(backend.calls.length, mailBefore + 1, 'only the registration sends an email');
        await page.getByRole('button', { name: 'Roaster view', exact: true }).click();
        await page.getByRole('heading', { name: 'General announcement', exact: true }).waitFor();
        assert.equal(await tripCard.count(), 0);
        await page.getByRole('button', { name: 'Bob view', exact: true }).click();
        await tripCard.getByText('Awaiting approval', { exact: true }).waitFor();
        assert.equal(await tripCard.getByRole('button', { name: 'Request a place' }).count(), 0);
        await page.getByRole('button', { name: /My participation/ }).click();
        await tripCard.getByText('Awaiting approval', { exact: true }).waitFor();
        assert.equal(backend.records.get(storedTrip[0]).participantCount, 1);
        assert.equal([...backend.records.values()].filter(item => item.title === tripTitle).length, 1);

        await page.getByRole('button', { name: 'Admin view', exact: true }).click();
        await page.getByRole('button', { name: 'Participants for New farm discussion', exact: true }).locator('..').getByTitle('Edit event').click();
        await page.getByRole('checkbox', { name: 'Origin trip', exact: true }).check();
        assert.equal(await mode.inputValue(), 'registration');
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        await page.getByRole('heading', { name: 'Create event', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Trip admin', exact: true }).click();
        await page.getByText('New farm discussion', { exact: true }).waitFor();

        const pastStart = { seconds: backend.state.now / 1000 - 86400 };
        backend.records.set('companyEvents/past-trip', backend.event({ title: 'Previous harvest visit', startAt: pastStart, trip: { showInEvents: false, recapPublished: true, itinerary: '', recap: 'A day with the producers' } }));
        backend.records.set('companyEvents/hidden-recap', backend.event({ title: 'Unreleased story', startAt: pastStart, trip: { showInEvents: false, recapPublished: false, itinerary: '', recap: 'Not released' } }));
        await page.getByRole('button', { name: 'Trips view', exact: true }).click();
        await page.getByRole('button', { name: 'Past trips', exact: true }).click();
        await page.getByRole('heading', { name: 'Previous harvest visit', exact: true }).waitFor();
        assert.equal(await page.getByRole('heading', { name: 'Unreleased story', exact: true }).count(), 0);
        assert.equal(await page.getByRole('button', { name: /Request a place|Sign up|interested/ }).count(), 0);
        await page.getByRole('button', { name: 'View recap' }).click();
        await page.getByText('A day with the producers').waitFor();
        await page.getByRole('button', { name: 'Close event dialog' }).click();
        assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth), true);

        await page.getByRole('button', { name: 'Admin view', exact: true }).click();
        await page.getByLabel('Title', { exact: true }).fill('Private tasting');
        await page.getByTitle('Start', { exact: true }).fill('2027-01-07T14:00');
        await page.getByLabel('Visibility', { exact: true }).selectOption('invited');
        await page.getByRole('button', { name: 'Invite myself', exact: true }).click();
        await page.getByRole('button', { name: 'Create draft', exact: true }).click();
        await page.getByTitle('Review invited publication', { exact: true }).click();
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
        await page.getByRole('heading', { name: 'Create event', exact: true }).waitFor();
        const [privateKey, privateEvent] = [...backend.records.entries()].find(([, item]) => item.title === 'Private tasting');
        assert.equal(privateEvent.status, 'published');
        assert.deepEqual(privateEvent.audience.userIds, ['admin']);
        assert.equal(backend.calls.length, mailBefore + 1, 'invited event publication must not send email');
        assert.equal((await backend.request({ action: 'details', eventId: privateKey.split('/')[1] }, 'bob')).status, 404);
      }
      assert.deepEqual(errors, []);
      await page.close(); console.log(`PASS admin and roaster event workflows at ${width}px`);
    }
  } finally { await browser.close(); }
  console.log(`Screenshots: ${output}`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
