import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAlignLeft, faArrowDown, faArrowUp, faBoxArchive, faCircleCheck, faCircleExclamation, faCircleNotch, faClone, faClock, faDesktop, faFloppyDisk,
  faHeading, faImage, faLink, faListUl, faMobileScreenButton, faPaperPlane, faPause, faPlus, faRotateRight, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import BulkEmailHistory, { BulkEmailResult } from '../../../components/BulkEmailHistory';
import { bulkEmailRequest, runBulkEmailJob, type BulkEmailJob } from '../../../utils/bulkEmail';
import { finishEventPublication } from '../../../utils/eventPublication';
import { broadcastContentKey, getBroadcastLibrary, moveBroadcastBlock, newBroadcastBlock, newBroadcastDraft,
  type BroadcastBlock, type BroadcastDraft, type BroadcastGroup, type BroadcastLibrary, type BroadcastPreview,
  type BroadcastTemplate, type BroadcastUser } from '../../../utils/broadcasts';
import '../../../styles/admin-forms.css';
import './BroadcastsManager.css';

const blankGroup = (): BroadcastGroup => ({ id: crypto.randomUUID(), name: '', description: '', userIds: [], revision: 0 });
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];
const emptyLibrary: BroadcastLibrary = { drafts: [], groups: [], users: [] };
type SendScreen = { phase: 'sending' | 'result' | 'unconfirmed'; job: BulkEmailJob | null };
const blockTypes = [
  ['paragraph', faAlignLeft, 'Paragraph'], ['heading', faHeading, 'Section heading'],
  ['list', faListUl, 'Bullet list'], ['button', faLink, 'Action button'], ['image', faImage, 'Image'],
] as const;

function RecipientPicker({ users, selected, disabled, onChange }: {
  users: BroadcastUser[]; selected: string[]; disabled: boolean; onChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const directory = useMemo(() => [...users, ...selected.filter(id => !users.some(user => user.id === id))
    .map(id => ({ id, name: 'Unavailable account', email: '', eligible: false }))], [users, selected]);
  const filtered = directory.filter(user => `${user.name} ${user.email}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="broadcast-recipients">
    <div className="broadcast-row">
      <input type="search" aria-label="Search recipients" placeholder="Search by name or email" value={search}
        onChange={event => setSearch(event.target.value)} disabled={disabled} />
      <span className="broadcast-muted">{selected.length} selected</span>
    </div>
    <div className="broadcast-recipient-list">
      {filtered.map(user => <label key={user.id} className="broadcast-recipient">
        <input type="checkbox" checked={selectedSet.has(user.id)} disabled={disabled}
          onChange={() => onChange(toggle(selected, user.id))} />
        <span><b>{user.name}</b><small>{user.email || user.id}{!user.eligible ? ' / Not eligible' : ''}</small></span>
      </label>)}
      {!filtered.length && <p className="broadcast-muted">No matching accounts.</p>}
    </div>
  </div>;
}

export default function BroadcastsManager() {
  const [view, setView] = useState<'messages' | 'groups' | 'history'>('messages');
  const [library, setLibrary] = useState<BroadcastLibrary>(emptyLibrary);
  const [draft, setDraft] = useState<BroadcastDraft>(() => newBroadcastDraft());
  const [savedKey, setSavedKey] = useState(() => broadcastContentKey(draft));
  const [group, setGroup] = useState<BroadcastGroup>(() => blankGroup());
  const [preview, setPreview] = useState<(BroadcastPreview & { key: string }) | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [mobilePreview, setMobilePreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);
  const [result, setResult] = useState<BulkEmailJob | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [audienceReviewed, setAudienceReviewed] = useState(false);
  const [sendScreen, setSendScreen] = useState<SendScreen | null>(null);
  const worker = useRef<AbortController | null>(null);
  const dataLoader = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const confirmation = useRef<HTMLElement | null>(null);
  const statusPanel = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const dirty = broadcastContentKey(draft) !== savedKey;
  const busy = saving || runningId !== null;
  busyRef.current = busy;
  const locked = Boolean(draft.sendJobId);
  const validPreview = preview?.key === broadcastContentKey(draft) && !previewing && !previewError;
  const showingSendScreen = view === 'messages' && sendScreen !== null;
  const screenJob = sendScreen?.job;
  const remaining = screenJob ? screenJob.pending + screenJob.sending : 0;
  const hasIssues = Boolean(screenJob && (screenJob.failed || screenJob.unknown));
  const sentSuccessfully = Boolean(screenJob && !remaining && !hasIssues && screenJob.sent > 0 &&
    screenJob.sent + screenJob.skipped === screenJob.eligibleEmails);

  const loadLibrary = useCallback(async () => {
    if (!mounted.current) return null;
    dataLoader.current?.abort();
    const controller = new AbortController();
    dataLoader.current = controller;
    try {
      const data = await getBroadcastLibrary(controller.signal);
      if (!controller.signal.aborted && mounted.current) { setLibrary(data); setPreviewNonce(value => value + 1); }
      return data;
    } catch (failure) {
      if (!controller.signal.aborted && mounted.current) setError(failure instanceof Error ? failure.message : 'Could not load broadcasts.');
      return null;
    } finally { if (mounted.current && !controller.signal.aborted) setLoading(false); }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void loadLibrary();
    return () => { mounted.current = false; worker.current?.abort(); dataLoader.current?.abort(); };
  }, [loadLibrary]);

  useEffect(() => {
    if (!confirming) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    confirmation.current?.querySelector<HTMLElement>('button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); setConfirming(false); }
      if (event.key !== 'Tab') return;
      const elements = confirmation.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
      if (!elements?.length) { event.preventDefault(); confirmation.current?.focus(); return; }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; if (previousFocus?.isConnected) previousFocus.focus(); };
  }, [confirming]);

  useEffect(() => {
    if (!showingSendScreen) return;
    statusPanel.current?.focus({ preventScroll: true });
    statusPanel.current?.scrollIntoView({ block: 'nearest' });
  }, [showingSendScreen, sendScreen?.phase]);

  useEffect(() => {
    if (view !== 'messages' || loading || sendScreen) return;
    const controller = new AbortController();
    setPreviewing(true);
    const key = broadcastContentKey(draft);
    const timer = window.setTimeout(() => {
      void bulkEmailRequest<BroadcastPreview>({ action: 'previewBroadcast', draft }, controller.signal)
        .then(data => { if (!controller.signal.aborted) { setPreview({ ...data, key }); setPreviewError(''); } })
        .catch(failure => { if (!controller.signal.aborted) setPreviewError(failure instanceof Error ? failure.message : 'Could not preview this message.'); })
        .finally(() => { if (!controller.signal.aborted) setPreviewing(false); });
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [draft, view, loading, previewNonce, Boolean(sendScreen)]);

  useEffect(() => { setAudienceReviewed(false); }, [preview?.audience.fingerprint]);

  const installDraft = (next: BroadcastDraft) => {
    setDraft(next); setSavedKey(broadcastContentKey(next)); setAudienceReviewed(false);
    setError(''); setNotice(''); setConfirming(false); setPreview(null); setSendScreen(null);
  };
  const confirmDiscard = () => !dirty || window.confirm('Discard unsaved message changes?');
  const openDraft = async (id: string) => {
    if (busy || !confirmDiscard()) return;
    if (!id) { installDraft(newBroadcastDraft()); return; }
    setSaving(true); setError('');
    try {
      const data = await bulkEmailRequest<{ draft: BroadcastDraft }>({ action: 'broadcastDraft', draftId: id });
      installDraft(data.draft);
      if (data.draft.sendJobId) {
        setSendScreen({ phase: 'sending', job: null });
        const job = await bulkEmailRequest<BulkEmailJob>({ action: 'status', jobId: data.draft.sendJobId });
        setSendScreen({ phase: 'result', job });
      }
    }
    catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not open draft.');
      setSendScreen(current => current ? { phase: 'unconfirmed', job: null } : null);
    }
    finally { setSaving(false); }
  };
  const saveDraft = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      const data = await bulkEmailRequest<{ draft: BroadcastDraft }>({ action: 'saveBroadcastDraft', draftId: draft.id, revision: draft.revision, draft });
      installDraft(data.draft); setNotice('Draft saved.'); await loadLibrary();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save draft.'); }
    finally { setSaving(false); }
  };
  const archiveDraft = async () => {
    if (!draft.revision || !window.confirm('Archive this message? Its send history will be retained.')) return;
    setSaving(true); setError('');
    try {
      await bulkEmailRequest({ action: 'archiveBroadcastDraft', draftId: draft.id });
      installDraft(newBroadcastDraft()); await loadLibrary();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not archive draft.'); }
    finally { setSaving(false); }
  };
  const runSend = async (job: BulkEmailJob, retry = false, showScreen = false) => {
    if (worker.current) throw new Error('An email send is already running.');
    const controller = new AbortController();
    worker.current = controller; setRunningId(job.id); setResult(job);
    let latest = job;
    if (showScreen) setSendScreen({ phase: 'sending', job });
    try {
      const completed = await runBulkEmailJob(job.id, retry, controller.signal, progress => {
        latest = progress; setResult(progress);
        if (showScreen) setSendScreen({ phase: 'sending', job: progress });
      });
      latest = completed;
      await finishEventPublication(completed);
      return completed;
    } finally {
      worker.current = null;
      if (mounted.current) {
        if (showScreen) setSendScreen({ phase: 'result', job: latest });
        setRunningId(null); setHistoryRevision(value => value + 1); void loadLibrary();
      }
    }
  };
  const sendBroadcast = async () => {
    if (busyRef.current || !audienceReviewed || !validPreview || !preview || locked) return;
    busyRef.current = true;
    setConfirming(false); setSendScreen({ phase: 'sending', job: null });
    setSaving(true); setError(''); setNotice('');
    try {
      const job = await bulkEmailRequest<BulkEmailJob>({ action: 'sendBroadcast', draftId: draft.id, revision: draft.revision,
        draft, audienceFingerprint: preview.audience.fingerprint, confirmed: true });
      setSavedKey(broadcastContentKey(draft));
      setDraft(current => ({ ...current, revision: job.draftRevision!, sendJobId: job.id }));
      setConfirming(false); setSaving(false);
      await runSend(job, false, true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not confirm the broadcast. Check send history before changing the message.');
      setSendScreen(current => current?.job ? { phase: 'result', job: current.job } : { phase: 'unconfirmed', job: null });
      setAudienceReviewed(false); setPreviewNonce(value => value + 1);
    }
    finally { busyRef.current = false; setSaving(false); }
  };
  const checkSavedSend = async (resume = false) => {
    const jobId = sendScreen?.job?.id || draft.sendJobId || `broadcast_${draft.id}`;
    if (busyRef.current) return;
    busyRef.current = true;
    setSendScreen({ phase: 'sending', job: null });
    setSaving(true); setError('');
    try {
      const job = await bulkEmailRequest<BulkEmailJob>({ action: 'status', jobId });
      setDraft(current => ({ ...current, sendJobId: job.id, revision: job.draftRevision ?? current.revision }));
      setSavedKey(broadcastContentKey(draft));
      if (resume && (job.pending > 0 || job.sending > 0)) { setSaving(false); await runSend(job, false, true); }
      else setSendScreen({ phase: 'result', job });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not check the saved send.');
      setSendScreen(current => current?.job ? { phase: 'result', job: current.job } : { phase: 'unconfirmed', job: null });
    }
    finally { busyRef.current = false; setSaving(false); }
  };
  const updateBlock = (index: number, next: BroadcastBlock) => setDraft(current => ({ ...current, blocks: current.blocks.map((block, i) => i === index ? next : block) }));
  const saveGroup = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      await bulkEmailRequest({ action: 'saveBroadcastGroup', group });
      const data = await loadLibrary();
      const saved = data?.groups.find(item => item.id === group.id);
      if (saved) setGroup(saved);
      setNotice('Recipient group saved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save recipient group.'); }
    finally { setSaving(false); }
  };
  const deleteGroup = async () => {
    if (!window.confirm(`Remove recipient group "${group.name}"? Access groups and previous sends will not change.`)) return;
    setSaving(true); setError('');
    try { await bulkEmailRequest({ action: 'deleteBroadcastGroup', groupId: group.id }); setGroup(blankGroup()); await loadLibrary(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not remove recipient group.'); }
    finally { setSaving(false); }
  };

  return <section className="broadcast-manager admin-form admin-form-surface" aria-label="Broadcast messages">
    <nav className="broadcast-tabs" aria-label="Broadcast sections">
      {(['messages', 'groups', 'history'] as const).map(tab => <button type="button" key={tab}
        aria-current={view === tab ? 'page' : undefined} disabled={busy} onClick={() => { setView(tab); setError(''); setNotice(''); }}>
        {tab === 'messages' ? 'Messages' : tab === 'groups' ? 'Recipient groups' : 'Send history'}
      </button>)}
      <button type="button" className="broadcast-refresh" title="Refresh broadcast data" aria-label="Refresh broadcast data" disabled={busy || loading}
        onClick={() => { setLoading(true); setError(''); void loadLibrary(); }}><FontAwesomeIcon icon={faRotateRight} /></button>
    </nav>
    {error && !showingSendScreen && <p role="alert" className="broadcast-error">{error}</p>}
    {notice && !showingSendScreen && <p role="status" className="broadcast-notice">{notice}</p>}
    {loading && <p role="status" className="broadcast-muted">Loading broadcasts...</p>}
    {runningId && !showingSendScreen && <div className="broadcast-live"><BulkEmailResult job={result!} /><button type="button" onClick={() => worker.current?.abort()}><FontAwesomeIcon icon={faPause} />Pause</button></div>}

    {showingSendScreen && <section ref={statusPanel} tabIndex={-1} className="broadcast-send-state" aria-labelledby="broadcast-send-title" aria-busy={sendScreen.phase === 'sending'}>
      {sendScreen.phase === 'sending' ? <>
        <FontAwesomeIcon icon={faCircleNotch} className="broadcast-send-spinner" />
        <div role="status" aria-live="polite"><h3 id="broadcast-send-title">Sending message...</h3>
          <p>{screenJob?.subject || draft.subject}</p></div>
        {runningId && <button type="button" onClick={() => worker.current?.abort()}><FontAwesomeIcon icon={faPause} />Pause sending</button>}
      </> : <>
        <FontAwesomeIcon className={`broadcast-send-symbol${sentSuccessfully ? ' is-success' : ''}`} icon={sentSuccessfully ? faCircleCheck : remaining ? faClock : faCircleExclamation} />
        <div role="status" aria-live="polite"><h3 id="broadcast-send-title">{sendScreen.phase === 'unconfirmed' ? 'Send not confirmed' :
          remaining ? 'Send not finished' : hasIssues ? 'Send finished with issues' : sentSuccessfully ? 'Message sent' : 'No messages sent'}</h3>
          <p>{screenJob?.subject || draft.subject}</p></div>
        {screenJob ? <>
          <p className="broadcast-send-description">{remaining ? 'You can continue with the remaining recipients without resending accepted messages.' :
            hasIssues ? 'Some recipients need attention. Review the send history for details.' :
              sentSuccessfully ? `${screenJob.sent} email ${screenJob.sent === 1 ? 'request was' : 'requests were'} accepted for sending.` : 'No eligible recipients received a send request.'}</p>
          <BulkEmailResult job={screenJob} />
        </> : <p className="broadcast-send-description">Check the send status or history before trying again.</p>}
        {error && <p role="alert" className="broadcast-error">{error}</p>}
        <div className="broadcast-row broadcast-send-actions">
          {remaining > 0 && <button type="button" className="admin-primary-button" disabled={busy} onClick={() => void checkSavedSend(true)}><FontAwesomeIcon icon={faPaperPlane} />Continue sending</button>}
          {!screenJob && <button type="button" className="admin-primary-button" disabled={busy} onClick={() => void checkSavedSend()}><FontAwesomeIcon icon={faRotateRight} />Check send status</button>}
          {screenJob && <button type="button" className={sentSuccessfully ? 'admin-primary-button' : undefined} disabled={busy} onClick={() => void openDraft('')}><FontAwesomeIcon icon={faPlus} />Send another message</button>}
          {!screenJob && !locked && <button type="button" disabled={busy} onClick={() => setSendScreen(null)}>Back to message</button>}
          <button type="button" disabled={busy} onClick={() => { setView('history'); setError(''); }}><FontAwesomeIcon icon={faClock} />View send history</button>
        </div>
      </>}
    </section>}

    {view === 'messages' && !loading && !sendScreen && <>
      <div className="broadcast-toolbar">
        <button type="button" disabled={busy} onClick={() => void openDraft('')}><FontAwesomeIcon icon={faPlus} />New message</button>
        <button type="button" disabled={busy || locked || (!dirty && draft.revision > 0)} onClick={() => void saveDraft()}><FontAwesomeIcon icon={faFloppyDisk} />Save for later</button>
        <button type="button" title="Duplicate message" aria-label="Duplicate message" disabled={busy} onClick={() => {
          if (!confirmDiscard()) return;
          const copy = { ...newBroadcastDraft(draft.template), subject: draft.subject, preheader: draft.preheader,
            heading: draft.heading, blocks: structuredClone(draft.blocks), audience: structuredClone(draft.audience) };
          installDraft(copy); setSavedKey('');
        }}><FontAwesomeIcon icon={faClone} /></button>
      </div>
      {library.drafts.length > 0 && <details className="broadcast-saved-messages">
        <summary>Saved messages</summary>
        <div className="broadcast-toolbar">
        <label className="broadcast-draft-select">Message<select aria-label="Saved message" value={draft.revision ? draft.id : ''}
          disabled={busy} onChange={event => void openDraft(event.target.value)}>
          <option value="">New message</option>
          {library.drafts.map(item => <option key={item.id} value={item.id}>{item.subject || 'Untitled message'}{item.sendJobId ? ' / Started' : ''}</option>)}
        </select></label>
        <button type="button" title="Archive message" aria-label="Archive message" disabled={busy || !draft.revision} onClick={() => void archiveDraft()}><FontAwesomeIcon icon={faBoxArchive} /></button>
        </div>
      </details>}
      {locked && <p className="broadcast-notice">This message has a saved send. Its content and recipients are locked.</p>}
      <div className="broadcast-compose-grid">
        <div className="broadcast-fields">
          <label>Template<select value={draft.template} disabled={busy || locked} onChange={event => setDraft({ ...draft, template: event.target.value as BroadcastTemplate })}>
            <option value="announcement">General announcement</option><option value="service_update">Service update</option><option value="product_update">Coffee update</option>
          </select></label>
          <label>Subject<input value={draft.subject} maxLength={200} disabled={busy || locked} onChange={event => setDraft({ ...draft, subject: event.target.value })} /></label>
          <label>Message heading<input value={draft.heading} maxLength={120} disabled={busy || locked} onChange={event => setDraft({ ...draft, heading: event.target.value })} /></label>
          <div className="broadcast-row broadcast-section-heading"><h3>Content</h3><span className="broadcast-muted">{draft.blocks.length} / 20 blocks</span></div>
          {draft.blocks.map((block, index) => <div className="broadcast-block" key={block.id}>
            <div className="broadcast-block-toolbar"><span>{index + 1}. {block.type}</span><div>
              <button type="button" title="Move block up" aria-label="Move block up" disabled={busy || locked || index === 0}
                onClick={() => setDraft({ ...draft, blocks: moveBroadcastBlock(draft.blocks, index, -1) })}><FontAwesomeIcon icon={faArrowUp} /></button>
              <button type="button" title="Move block down" aria-label="Move block down" disabled={busy || locked || index === draft.blocks.length - 1}
                onClick={() => setDraft({ ...draft, blocks: moveBroadcastBlock(draft.blocks, index, 1) })}><FontAwesomeIcon icon={faArrowDown} /></button>
              <button type="button" className="admin-danger-button" title="Remove block" aria-label="Remove block" disabled={busy || locked}
                onClick={() => setDraft({ ...draft, blocks: draft.blocks.filter(item => item.id !== block.id) })}><FontAwesomeIcon icon={faTrash} /></button>
            </div></div>
            {('text' in block) && <label>{block.type === 'heading' ? 'Section heading' : 'Paragraph'}<textarea value={block.text}
              rows={block.type === 'heading' ? 2 : 4} maxLength={block.type === 'heading' ? 120 : 6000} disabled={busy || locked}
              onChange={event => updateBlock(index, { ...block, text: event.target.value })} /></label>}
            {block.type === 'list' && <label>List items<textarea value={block.items.join('\n')} rows={4} disabled={busy || locked}
              placeholder={'First item\nSecond item'} onChange={event => updateBlock(index, { ...block, items: event.target.value.split('\n') })} /></label>}
            {block.type === 'button' && <><label>Button label<input value={block.label} maxLength={60} disabled={busy || locked}
              onChange={event => updateBlock(index, { ...block, label: event.target.value })} /></label>
              <label>HTTPS destination<input type="url" value={block.url} maxLength={2048} disabled={busy || locked}
                onChange={event => updateBlock(index, { ...block, url: event.target.value })} /></label></>}
            {block.type === 'image' && <><label>Hosted image URL<input type="url" value={block.url} maxLength={2048} disabled={busy || locked}
              onChange={event => updateBlock(index, { ...block, url: event.target.value })} /></label>
              <label>Image description<input value={block.alt} maxLength={180} disabled={busy || locked}
                onChange={event => updateBlock(index, { ...block, alt: event.target.value })} /></label></>}
          </div>)}
          <div className="broadcast-add-blocks" aria-label="Add content block">
            {blockTypes.map(([type, icon, label]) => <button type="button" key={type} title={`Add ${label.toLowerCase()}`} aria-label={`Add ${label.toLowerCase()}`}
              disabled={busy || locked || draft.blocks.length >= 20} onClick={() => setDraft({ ...draft, blocks: [...draft.blocks, newBroadcastBlock(type)] })}>
              <FontAwesomeIcon icon={icon} /></button>)}
          </div>

          <fieldset className="broadcast-audience" disabled={busy || locked}><legend>Audience</legend>
            <label className="broadcast-choice"><input type="radio" name="broadcast-audience" checked={draft.audience.mode === 'all'}
              onChange={() => setDraft({ ...draft, audience: { ...draft.audience, mode: 'all' } })} />All eligible users</label>
            <label className="broadcast-choice"><input type="radio" name="broadcast-audience" checked={draft.audience.mode === 'selected'}
              onChange={() => setDraft({ ...draft, audience: { ...draft.audience, mode: 'selected' } })} />Groups and selected accounts</label>
            {draft.audience.mode === 'selected' && <>
              <div className="broadcast-group-options">
                {[...library.groups, ...draft.audience.groupIds.filter(id => !library.groups.some(group => group.id === id))
                  .map(id => ({ id, name: 'Unavailable group', userIds: [] }))].map(item => <label key={item.id} className="broadcast-choice">
                    <input type="checkbox" checked={draft.audience.groupIds.includes(item.id)}
                      onChange={() => setDraft({ ...draft, audience: { ...draft.audience, groupIds: toggle(draft.audience.groupIds, item.id) } })} />{item.name} ({item.userIds.length})
                  </label>)}
              </div>
              <RecipientPicker users={library.users} selected={draft.audience.userIds} disabled={busy || locked}
                onChange={userIds => setDraft({ ...draft, audience: { ...draft.audience, userIds } })} />
            </>}
          </fieldset>
        </div>

        <aside className="broadcast-preview-column">
          <div className="broadcast-row broadcast-preview-toolbar"><h3>Email preview</h3><div className="broadcast-segmented">
            <button type="button" title="Desktop preview" aria-label="Desktop preview" aria-pressed={!mobilePreview} onClick={() => setMobilePreview(false)}><FontAwesomeIcon icon={faDesktop} /></button>
            <button type="button" title="Mobile preview" aria-label="Mobile preview" aria-pressed={mobilePreview} onClick={() => setMobilePreview(true)}><FontAwesomeIcon icon={faMobileScreenButton} /></button>
          </div></div>
          {previewing && <p className="broadcast-muted" role="status">Updating preview...</p>}
          {previewError && <p className="broadcast-muted">{previewError}</p>}
          <div className={`broadcast-preview-frame${mobilePreview ? ' is-mobile' : ''}`}>
            {preview && <iframe title="Broadcast email preview" sandbox="" srcDoc={preview.html} />}
          </div>
          {preview && <div className="broadcast-audience-summary">
            <b>{preview.audience.count} {locked ? 'reviewed' : 'eligible'} email recipients</b>
            <p>{preview.audience.label}</p><small>{preview.audience.excluded} excluded or duplicate accounts</small>
            <ul>{preview.audience.sample.map(email => <li key={email}>{email}</li>)}</ul>
          </div>}
          {result?.draftId === draft.id && <BulkEmailResult job={result} />}
        </aside>
      </div>
      <div className="broadcast-send-toolbar">
        {locked ? <button type="button" disabled={busy} onClick={() => void checkSavedSend()}><FontAwesomeIcon icon={faClock} />View send status</button> :
          <button type="button" className="admin-primary-button" disabled={busy || !validPreview || !preview?.audience.count || preview.audience.count > 500}
            onClick={() => { setAudienceReviewed(false); setConfirming(true); }}><FontAwesomeIcon icon={faPaperPlane} />Send message</button>}
      </div>
    </>}

    {view === 'groups' && !loading && <div className="broadcast-group-editor">
      <div className="broadcast-toolbar"><label className="broadcast-draft-select">Recipient group<select value={group.revision ? group.id : ''} disabled={busy}
        onChange={event => setGroup(library.groups.find(item => item.id === event.target.value) || blankGroup())}>
        <option value="">New recipient group</option>{library.groups.map(item => <option key={item.id} value={item.id}>{item.name} ({item.userIds.length})</option>)}
      </select></label><button type="button" title="New recipient group" aria-label="New recipient group" disabled={busy} onClick={() => setGroup(blankGroup())}><FontAwesomeIcon icon={faPlus} /></button></div>
      <label>Name<input value={group.name} maxLength={80} disabled={busy} onChange={event => setGroup({ ...group, name: event.target.value })} /></label>
      <label>Description<textarea value={group.description} maxLength={280} rows={2} disabled={busy} onChange={event => setGroup({ ...group, description: event.target.value })} /></label>
      <RecipientPicker users={library.users} selected={group.userIds} disabled={busy} onChange={userIds => setGroup({ ...group, userIds })} />
      <div className="broadcast-send-toolbar"><button type="button" className="admin-primary-button" disabled={busy || !group.name.trim() || group.userIds.length > 500}
        onClick={() => void saveGroup()}><FontAwesomeIcon icon={faFloppyDisk} />Save group</button>
        <button type="button" className="admin-danger-button" disabled={busy || !group.revision} onClick={() => void deleteGroup()}><FontAwesomeIcon icon={faTrash} />Remove group</button></div>
    </div>}

    {view === 'history' && <BulkEmailHistory revision={historyRevision} disabled={busy}
      activeJob={result?.id === runningId ? result : null}
      onPause={() => worker.current?.abort()} onResume={async (job, retry) => { await runSend(job, retry, job.purpose === 'general' && job.draftId === draft.id); }} />}

    {confirming && preview && <div className="broadcast-modal-backdrop" onClick={() => { if (!busy) setConfirming(false); }}>
      <section ref={confirmation} tabIndex={-1} className="broadcast-modal" role="dialog" aria-modal="true" aria-labelledby="broadcast-confirm-title" onClick={event => event.stopPropagation()}>
        <div className="broadcast-row"><h3 id="broadcast-confirm-title">Confirm broadcast</h3><button type="button" aria-label="Close confirmation" title="Close" disabled={busy} onClick={() => setConfirming(false)}><FontAwesomeIcon icon={faXmark} /></button></div>
        <p><b>{draft.subject}</b></p><p>{preview.audience.label}</p><p><b>{preview.audience.count}</b> eligible email recipients</p>
        <ul className="broadcast-confirm-recipients">{preview.audience.sample.map(email => <li key={email}>{email}</li>)}</ul>
        <label className="broadcast-choice"><input type="checkbox" checked={audienceReviewed} disabled={busy} onChange={event => setAudienceReviewed(event.target.checked)} />I confirm this message and these recipients. Send now.</label>
        {error && <p role="alert" className="broadcast-error">{error}</p>}
        <div className="broadcast-send-toolbar"><button type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <button type="button" className="admin-primary-button" disabled={busy || !audienceReviewed || !validPreview}
            onClick={() => void sendBroadcast()}><FontAwesomeIcon icon={faPaperPlane} />{busy ? 'Preparing...' : `Send to ${preview.audience.count} recipients`}</button></div>
      </section>
    </div>}
  </section>;
}
