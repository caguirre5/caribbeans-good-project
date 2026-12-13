import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getFirestore } from 'firebase/firestore';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus, faTrash, faXmark, faCircleNotch, faCheck, faArrowLeft } from '@fortawesome/free-solid-svg-icons';
import { useAuth } from '../contexts/AuthContext';
import { fetchReadableInventoryDocs } from '../utils/inventoryVisibility';
import type { SampleAddress, SampleRequest } from '../utils/sampleRequests';
import { adminSampleRequest, AdminSampleError, emptySampleAddress, sampleContacts,
  type AdminSampleInput, type AdminSampleResult, type SampleCustomer, type SampleContact } from '../utils/adminSamples';
import '../styles/admin-forms.css';
import SampleCustomerPicker from './SampleCustomerPicker';

type Coffee = { id: string; label: string };
type Props = { requests: SampleRequest[]; onClose: () => void; onView: (id: string) => void };
const initialInput = (): AdminSampleInput => ({ requestId: '', customerUid: null, customerName: '', customerEmail: '', company: '',
  phone: '', address: emptySampleAddress(), notes: '', sampleType: 'Green', items: [], notifyCustomer: true });

const AdminSampleRequest: React.FC<Props> = ({ requests, onClose, onView }) => {
  const { currentUser } = useAuth();
  const [input, setInput] = useState(initialInput);
  const [customers, setCustomers] = useState<SampleCustomer[]>([]);
  const [coffees, setCoffees] = useState<Coffee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [selectedContact, setSelectedContact] = useState('');
  const [manual, setManual] = useState(false);
  const [coffeeId, setCoffeeId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [stage, setStage] = useState<'edit' | 'review' | 'sending' | 'success' | 'uncertain'>('edit');
  const [result, setResult] = useState<AdminSampleResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [reload, setReload] = useState(0);
  const busy = stage === 'sending' || checking;
  const locked = useRef(false);
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError('');
    const load = async () => {
      try {
        if (!currentUser) throw new Error('Please sign in.');
        const list = await adminSampleRequest<{ customers: SampleCustomer[] }>(await currentUser.getIdToken(), 'customers');
        const inventory = await fetchReadableInventoryDocs(getFirestore(), { isAdmin: true, currentUserId: currentUser.uid, samplesOnly: true });
        if (cancelled) return;
        setCustomers(list.customers);
        setCoffees(inventory.filter(item => item.data().availableForSamples === true).map(item => {
          const data = item.data();
          return { id: item.id, label: [data.farm, data.variety, data.process, data.harvestYear].filter(Boolean).join(' / ') };
        }).sort((a, b) => a.label.localeCompare(b.label)));
      } catch (failure) { if (!cancelled) setLoadError(failure instanceof Error ? failure.message : 'Could not load customers and coffees.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load(); return () => { cancelled = true; };
  }, [currentUser, reload]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    heading.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [stage]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.getAttribute('role') === 'combobox' && event.target.getAttribute('aria-expanded') === 'true') return;
        event.preventDefault(); event.stopImmediatePropagation(); if (!locked.current) closeRef.current();
      }
      if (event.key !== 'Tab') return;
      const elements = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
      if (!elements?.length) { event.preventDefault(); heading.current?.focus(); return; }
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === heading.current)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
  }, []);

  const contacts = useMemo(() => sampleContacts(customers, requests), [customers, requests]);
  const registeredMatch = customers.find(customer => customer.email.toLowerCase() === input.customerEmail.trim().toLowerCase());
  const guestConflict = !input.customerUid && registeredMatch;
  const total = input.items.reduce((sum, item) => sum + item.quantity, 0);
  const chooseContact = (contact: SampleContact) => {
    setInput(value => ({ ...value, customerUid: contact.uid, customerName: contact.name, customerEmail: contact.email,
      company: contact.company, phone: contact.phone, address: { ...contact.address } }));
    setSelectedContact(contact.key); setManual(false); setError('');
  };
  const clearContact = () => {
    setInput(value => ({ ...value, customerUid: null, customerName: '', customerEmail: '', company: '', phone: '', address: emptySampleAddress() }));
    setSelectedContact(''); setManual(false); setError('');
  };
  const newContact = () => { clearContact(); setManual(true); };
  const addCoffee = () => {
    if (!coffeeId || !Number.isSafeInteger(quantity) || quantity < 1) { setError('Choose a coffee and a positive whole quantity.'); return; }
    if (input.items.some(item => item.inventoryItemId === coffeeId)) { setError('This coffee is already selected. Change its quantity below.'); return; }
    setInput(value => ({ ...value, items: [...value.items, { inventoryItemId: coffeeId, quantity }] }));
    setCoffeeId(''); setQuantity(1); setError('');
  };
  const review = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if ((!selectedContact && !manual) || guestConflict) { setError('Select a customer, or enter a contact without an account.'); return; }
    if (!input.items.length || input.items.some(item => !Number.isSafeInteger(item.quantity) || item.quantity < 1) || !Number.isSafeInteger(total)) {
      setError('Add at least one coffee and positive whole sample quantities.'); return;
    }
    setStage('review');
  };
  const finish = (saved: AdminSampleResult) => { setResult(saved); setStage('success'); };
  const submit = async () => {
    if (locked.current || !currentUser) return;
    locked.current = true; setError(''); setStage('sending');
    const requestId = input.requestId || doc(collection(getFirestore(), 'sampleRequests')).id;
    setInput(value => ({ ...value, requestId }));
    try { finish(await adminSampleRequest<AdminSampleResult>(await currentUser.getIdToken(), 'create', { ...input, requestId, confirmed: true })); }
    catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not create the request.');
      setStage(failure instanceof AdminSampleError && !failure.uncertain && failure.status !== 409 ? 'edit' : 'uncertain');
    } finally { locked.current = false; }
  };
  const checkSaved = async () => {
    if (locked.current || !currentUser) return;
    locked.current = true; setChecking(true); setError('');
    try { finish(await adminSampleRequest<AdminSampleResult>(await currentUser.getIdToken(), 'status', { requestId: input.requestId })); }
    catch (failure) {
      if (failure instanceof AdminSampleError && failure.status === 404) { setStage('review'); setError('No saved request was found. You can confirm again using the same reference.'); }
      else setError(failure instanceof Error ? failure.message : 'Could not check the request.');
    } finally { locked.current = false; setChecking(false); }
  };
  const reset = () => {
    setInput(initialInput()); setResult(null); setManual(false); setSelectedContact('');
    setCoffeeId(''); setQuantity(1); setStage('edit'); setError('');
  };
  const field = (key: 'customerName' | 'customerEmail' | 'company' | 'phone', label: string, required = false, type = 'text') =>
    <label>{label}<input type={type} value={input[key]} required={required} maxLength={key === 'customerEmail' ? 254 : key === 'phone' ? 80 : 200}
      readOnly={key === 'customerEmail' && !!input.customerUid} onChange={event => setInput(value => ({ ...value, [key]: event.target.value }))} /></label>;

  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-3 sm:p-5">
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="admin-sample-title" aria-busy={busy}
      className="admin-form flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
      <header className="flex items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
        <h2 ref={heading} tabIndex={-1} id="admin-sample-title" className="text-base font-semibold outline-none">
          {stage === 'review' ? 'Review sample request' : stage === 'success' ? 'Sample request created' : 'Create sample request'}</h2>
        <button type="button" disabled={busy} onClick={onClose} aria-label="Close sample request" title="Close"><FontAwesomeIcon icon={faXmark} /></button>
      </header>
      <div className="min-h-0 overflow-y-auto p-5">
        {loading ? <p role="status" className="py-12 text-center"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2 motion-reduce:animate-none" />Loading customers and coffees...</p> :
          loadError ? <div role="alert"><p className="text-red-700">{loadError}</p><button type="button" onClick={() => setReload(value => value + 1)} className="mt-3">Try again</button></div> :
          stage === 'sending' ? <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-4"><FontAwesomeIcon icon={faCircleNotch} spin className="text-3xl text-[#044421] motion-reduce:animate-none" /><p>Creating sample request...</p></div> :
          stage === 'success' && result ? <div role="status" className="space-y-5 py-8 text-center">
            <FontAwesomeIcon icon={faCheck} className="text-3xl text-[#044421]" /><p><strong>{result.requestNo}</strong> is saved and pending dispatch.</p>
            <p className={result.notifications.status === 'sent' ? 'text-gray-600' : 'text-amber-800'}>
              {result.notifications.status === 'sent' ? (input.notifyCustomer ? 'Staff and customer email requests were accepted.' : 'Staff email requests were accepted. Customer confirmation was not requested.') : 'The request is saved, but some email results are failed or unconfirmed. Do not create it again.'}</p>
            <div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={reset}><FontAwesomeIcon icon={faPlus} />Create another</button>
              <button type="button" className="admin-primary-button" onClick={() => onView(result.id)}>View request</button></div>
          </div> : stage === 'uncertain' ? <div className="space-y-4 py-8"><p role="alert" className="text-amber-800">{error || 'The result is unconfirmed. Check this reference before submitting again.'}</p>
            <p className="break-all">Reference: S-{input.requestId.slice(0, 8).toUpperCase()}</p><button disabled={checking} type="button" className="admin-primary-button" onClick={() => void checkSaved()}>{checking ? 'Checking...' : 'Check saved request'}</button></div> :
          <form onSubmit={review} className="space-y-5">
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}
            {stage === 'edit' ? <>
              <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-semibold">Customer</h3>
                <button type="button" onClick={newContact}><FontAwesomeIcon icon={faPlus} />Contact without an account</button></div>
                <SampleCustomerPicker contacts={contacts} selectedKey={selectedContact} onSelect={chooseContact} onClear={clearContact} />
                <div className="grid gap-3 sm:grid-cols-2">{field('customerName', 'Contact name', true)}{field('customerEmail', 'Customer email', true, 'email')}
                  {field('company', 'Company (optional)')}{field('phone', 'Phone (optional)', false, 'tel')}</div>
                {guestConflict && <div className="space-y-2 text-amber-800"><p>This email belongs to a registered customer.</p><button type="button" onClick={() => { const contact = contacts.find(item => item.uid === registeredMatch.uid); if (contact) chooseContact(contact); }}>Select registered customer</button></div>}
              </section>
              <section className="space-y-3 border-t border-gray-200 pt-4"><h3 className="text-base font-semibold">Shipping address</h3>
                <div className="grid gap-3 sm:grid-cols-2">{(['line1', 'line2', 'city', 'region', 'postcode', 'country'] as (keyof SampleAddress)[]).map((key, index) =>
                  <label key={key}>{['Address line 1', 'Address line 2 (optional)', 'City', 'Region (optional)', 'Postcode', 'Country'][index]}
                    <input required={!['line2', 'region'].includes(key)} maxLength={250} value={input.address[key]} onChange={event => setInput(value => ({ ...value, address: { ...value.address, [key]: event.target.value } }))} /></label>)}</div>
              </section>
              <section className="space-y-3 border-t border-gray-200 pt-4"><h3 className="text-base font-semibold">Samples</h3>
                <label>Sample type<select value={input.sampleType} onChange={event => setInput(value => ({ ...value, sampleType: event.target.value as 'Green' | 'Roasted' }))}><option>Green</option><option>Roasted</option></select></label>
                <label>Coffee<select value={coffeeId} onChange={event => setCoffeeId(event.target.value)}><option value="">Select coffee</option>{coffees.map(coffee => <option key={coffee.id} value={coffee.id}>{coffee.label}</option>)}</select></label>
                <div className="flex flex-wrap items-end gap-3"><label className="w-32">Quantity<input type="number" min={1} step={1} value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label>
                  <button type="button" disabled={!coffeeId} onClick={addCoffee}><FontAwesomeIcon icon={faPlus} />Add coffee</button></div>
                {!coffees.length && <p className="text-gray-500">No coffees are available for samples.</p>}
                <ul className="divide-y divide-gray-200">{input.items.map(item => <li key={item.inventoryItemId} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="min-w-0 flex-1 break-words">{coffees.find(coffee => coffee.id === item.inventoryItemId)?.label || item.inventoryItemId}</span>
                  <label className="w-24">Quantity<input type="number" min={1} step={1} value={item.quantity} onChange={event => setInput(value => ({ ...value, items: value.items.map(line => line.inventoryItemId === item.inventoryItemId ? { ...line, quantity: Number(event.target.value) } : line) }))} /></label>
                  <button type="button" aria-label="Remove coffee" title="Remove coffee" onClick={() => setInput(value => ({ ...value, items: value.items.filter(line => line.inventoryItemId !== item.inventoryItemId) }))}><FontAwesomeIcon icon={faTrash} /></button>
                </li>)}</ul><p className="text-sm font-semibold">Total: {total} samples</p>
              </section>
              <section className="space-y-3 border-t border-gray-200 pt-4"><label>Notes (visible in confirmation email)<textarea maxLength={4000} value={input.notes} onChange={event => setInput(value => ({ ...value, notes: event.target.value }))} /></label>
                <label className="!flex !flex-row items-center gap-2"><input type="checkbox" checked={input.notifyCustomer} onChange={event => setInput(value => ({ ...value, notifyCustomer: event.target.checked }))} />Send confirmation email to customer</label></section>
              <footer className="flex justify-end border-t border-gray-200 pt-4"><button type="submit" disabled={!!guestConflict} className="admin-primary-button">Review request</button></footer>
            </> : <>
              <section className="space-y-2"><h3 className="text-base font-semibold">{input.customerName}</h3><p className="break-all">{input.customerEmail}</p>{input.company && <p>{input.company}</p>}{input.phone && <p>{input.phone}</p>}
                <p className="text-gray-500">{input.customerUid ? 'Registered customer' : 'Contact without an account'}</p><p className="whitespace-pre-line">{Object.values(input.address).filter(Boolean).join('\n')}</p></section>
              <section className="space-y-3 border-t border-gray-200 pt-4"><h3 className="text-base font-semibold">{total} {input.sampleType.toLowerCase()} samples</h3>
                <ul className="space-y-2">{input.items.map(item => <li key={item.inventoryItemId} className="break-words">{item.quantity} x {coffees.find(coffee => coffee.id === item.inventoryItemId)?.label}</li>)}</ul>
                {input.notes && <p className="whitespace-pre-wrap break-words">{input.notes}</p>}
                <p>Customer confirmation: <strong>{input.notifyCustomer ? 'Send email' : 'Do not send'}</strong></p></section>
              <footer className="flex flex-wrap justify-end gap-2 border-t border-gray-200 pt-4"><button type="button" onClick={() => setStage('edit')}><FontAwesomeIcon icon={faArrowLeft} />Back</button>
                <button type="button" className="admin-primary-button" onClick={() => void submit()}><FontAwesomeIcon icon={faCheck} />Confirm and create</button></footer>
            </>}
          </form>}
      </div>
    </div>
  </div>;
};

export default AdminSampleRequest;
