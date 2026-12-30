const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function setup(fetch) {
  const source = read('src/utils/eventParticipation.ts').replaceAll('import.meta.env.VITE_FULL_ENDPOINT', '"https://backend.test"');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, fetch, AbortSignal });
  return module.exports;
}

test('participation defaults are opt-in and labels never equate interest or pending requests with a place', () => {
  const api = setup(); assert.equal(api.defaultParticipation().mode, 'none');
  assert.equal(api.participationAction({ participation: { mode: 'interest' } }), "I'm interested");
  assert.equal(api.participationAction({ participation: { mode: 'registration', approval: 'manual' } }), 'Request a place');
  assert.equal(api.participationAction({ participation: { mode: 'registration', approval: 'automatic' } }), 'Sign up');
  assert.equal(api.participationLabels.pending, 'Awaiting approval');
});

test('email feedback distinguishes saved data from acceptance, rejection, pending and unconfirmed sends', () => {
  const api = setup();
  for (const [counts, expected] of [[{ unknown: 1 }, /unconfirmed/], [{ sending: 1 }, /unconfirmed/], [{ failed: 1 }, /rejected/],
    [{ pending: 1 }, /Pending/], [{ total: 1, sent: 1 }, /accepted/], [{ total: 1, skipped: 1 }, /superseded/]]) {
    assert.match(api.eventEmailNotice({ notifications: counts }), expected);
  }
});

test('API calls are authenticated, bounded and never automatically repeat failed mutations', async () => {
  const calls = [];
  const api = setup(async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ saved: true }) }; });
  await api.eventParticipationRequest('token', 'join', { eventId: 'one', operationId: 'stable' });
  assert.equal(calls.length, 1); assert.equal(calls[0].options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(calls[0].options.body), { action: 'join', eventId: 'one', operationId: 'stable' });
  const lost = setup(async () => { throw new Error('Response lost'); });
  await assert.rejects(lost.eventParticipationRequest('token', 'join'), error => error.uncertain === true);
  const denied = setup(async () => ({ ok: false, status: 403, json: async () => ({ error: 'Denied' }) }));
  await assert.rejects(denied.eventParticipationRequest('token', 'participants'), error => error.uncertain === false);
});

test('new participation data is server-only and direct event mutations cannot bypass the backend', () => {
  const rules = read('docs/firestore-with-samples.rules');
  for (const name of ['eventParticipants', 'eventParticipationOperations']) assert.match(rules, new RegExp(`match /${name}/[^}]+} \\{\\s*allow read, write: if false;`));
  const events = rules.slice(rules.indexOf('match /companyEvents'), rules.indexOf('match /eventParticipants'));
  assert.match(events, /allow create, delete: if false/);
  assert.match(events, /isAdmin\(\) \|\| isDeveloper\(\)/);
  assert.match(events, /allow read: if isAdmin\(\) \|\| isDeveloper\(\);/);
  assert.match(events, /hasOnly\(\['status', 'updatedAt'\]\)/);
  assert.match(events, /resource\.data\.status != 'cancelled'/);
});

test('admin and roaster flows use the existing form standard and accessible confirmation dialogs', () => {
  const editor = read('src/pages/Portal/AdminSection/EventsManager.tsx');
  assert.match(editor, /EventParticipationFields/); assert.match(editor, /EventParticipants/);
  assert.doesNotMatch(editor, /await addDoc|await deleteDoc|await updateDoc/);
  assert.match(editor, /expectedRevision:/); assert.match(editor, /Confirm changes/);
  assert.match(editor, /bulkEmailSucceeded\(result\)/);
  const panel = read('src/components/EventsPanel.tsx');
  assert.match(panel, /My participation/); assert.match(panel, /Event cancelled/);
  const dialog = read('src/components/EventModal.tsx');
  assert.match(dialog, /showModal\(\)/); assert.match(dialog, /aria-labelledby=/); assert.match(dialog, /previous\.focus\(\)/);
  assert.match(read('src/components/EventParticipationFields.tsx'), /admin-forms\.css/);
});

test('event editing is a single grouped form with associated labels and unchanged save safeguards', () => {
  const editor = read('src/pages/Portal/AdminSection/EventsManager.tsx');
  const form = editor.slice(editor.indexOf('{/* CREATE / EDIT CARD */}'), editor.indexOf('{/* LIST SECTION */}'));
  assert.match(form, /admin-form admin-form-surface/);
  const headings = ['Event details', 'Date &amp; location', '<EventParticipationFields', 'Publication'];
  for (let index = 1; index < headings.length; index++) assert.ok(form.indexOf(headings[index]) > form.indexOf(headings[index - 1]));
  for (const id of ['event-title', 'event-tag', 'event-description', 'event-start-date', 'event-end-date', 'event-start-time', 'event-end-time', 'event-location', 'event-status', 'event-pinned']) {
    assert.ok(form.includes(`htmlFor="${id}"`) && form.includes(`id="${id}"`), `${id} needs an associated label`);
  }
  assert.match(form, /aria-pressed=\{isAllDay\}/);
  assert.match(form, /aria-pressed=\{!isAllDay\}/);
  assert.match(form, /id="event-pinned" type="checkbox"/);
  assert.match(form, /onClick=\{\(\) => void handleSubmit\(\)\}/);
  assert.match(form, /disabled=\{submitting \|\| mutation.busy \|\| mutation.uncertain \|\| coverPreparing\}/);
  assert.doesNotMatch(form, /Tip:|\/500|Create announcements/);
});

test('cover controls and field help use accessible opt-in UI without changing event sending', () => {
  const help = read('src/components/AdminFieldLabel.tsx');
  assert.match(help, /role="tooltip"/); assert.match(help, /aria-describedby=/);
  assert.match(help, /onClick=\{\(\) => \{ if \(open\) close\(\); else show\(\); \}\}/);
  assert.doesNotMatch(help, /onMouseEnter|onMouseLeave|onFocus|title=/);
  assert.match(help, /help\?: ReactNode/);
  assert.match(help, /event.key === 'Escape'/); assert.match(help, /pointerdown/);
  const fields = read('src/components/EventParticipationFields.tsx');
  for (const explanation of ['does not reserve a place', 'Pending requests do not reserve places', 'unlimited capacity', 'There is no waiting list']) assert.ok(fields.includes(explanation));
  const cover = read('src/components/EventCoverInput.tsx');
  assert.match(cover, /prepareDispatchPhoto\(file\)/);
  assert.match(cover, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.doesNotMatch(cover, /fetch\(|deleteObject|sendEmail/);
  for (const file of ['src/components/EventsPanel.tsx', 'src/components/EventDetailMedia.tsx', 'src/pages/Portal/OriginTrips.tsx']) assert.match(read(file), /EventCoverImage/);
});

test('event help is limited to participation modes, confirmation, capacity and closing deadlines', () => {
  const editor = read('src/pages/Portal/AdminSection/EventsManager.tsx');
  const cover = read('src/components/EventCoverInput.tsx');
  assert.doesNotMatch(editor, /<AdminFieldLabel[^>]+\bhelp=/);
  assert.doesNotMatch(cover, /<AdminFieldLabel[^>]+\bhelp=/);
  const fields = read('src/components/EventParticipationFields.tsx');
  assert.equal((fields.match(/\bhelp=/g) || []).length, 4);
});
