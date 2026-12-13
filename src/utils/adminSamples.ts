import type { SampleAddress, SampleRequest, SampleType } from './sampleRequests';

export const emptySampleAddress = (): SampleAddress => ({ line1: '', line2: '', city: '', region: '', postcode: '', country: 'United Kingdom' });
export type SampleCustomer = { uid: string; email: string; name: string; company: string; phone: string };
export type SampleContact = Omit<SampleCustomer, 'uid'> & { uid: string | null; key: string; address: SampleAddress; fromHistory: boolean };
export type AdminSampleInput = {
  requestId: string; customerUid: string | null; customerName: string; customerEmail: string; company: string;
  phone: string; address: SampleAddress; notes: string; sampleType: SampleType;
  items: { inventoryItemId: string; quantity: number }[]; notifyCustomer: boolean;
};
export type AdminSampleResult = { id: string; requestNo: string; created?: boolean; customerUid: string | null;
  notifications: { status: string } };
const normalizeEmail = (value: string) => value.trim().toLowerCase();
const time = (request: SampleRequest) => request.createdAt?.toMillis?.() ?? (new Date(request.createdAt || 0).getTime() || 0);

export const sampleContacts = (customers: SampleCustomer[], requests: SampleRequest[]): SampleContact[] => {
  const history = [...requests].sort((a, b) => time(b) - time(a));
  const registered = customers.map(customer => {
    const previous = history.find(request => request.customerUid === customer.uid ||
      (!request.source && request.createdBy === customer.uid) || normalizeEmail(request.customerEmail) === normalizeEmail(customer.email));
    return { ...customer, key: `user:${customer.uid}`, fromHistory: !!previous,
      company: previous?.company || customer.company, phone: previous?.phone || customer.phone,
      address: { ...emptySampleAddress(), ...previous?.address } };
  });
  const known = new Set(customers.map(customer => normalizeEmail(customer.email)));
  const guests: SampleContact[] = [];
  for (const request of history) {
    const email = normalizeEmail(request.customerEmail);
    if (request.source !== 'admin' || request.customerUid || known.has(email)) continue;
    known.add(email);
    guests.push({ key: `contact:${email}`, uid: null, email, name: request.customerName, company: request.company || '', phone: request.phone,
      address: { ...emptySampleAddress(), ...request.address }, fromHistory: true });
  }
  return [...registered, ...guests].sort((a, b) => a.name.localeCompare(b.name));
};

export class AdminSampleError extends Error {
  constructor(message: string, public status = 0) { super(message); }
  get uncertain() { return this.status === 0 || this.status >= 500; }
}

export const adminSampleRequest = async <T>(token: string, action: string, data: Record<string, unknown> = {}): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/resourcelibray/admin-samples`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...data, action }), signal: AbortSignal.timeout(120000),
    });
  } catch { throw new AdminSampleError('The result could not be confirmed. Check the saved request before trying again.'); }
  let result;
  try { result = await response.json(); }
  catch { throw new AdminSampleError('The service returned an unreadable response. Check the saved request.', response.ok ? 0 : response.status); }
  if (!response.ok) throw new AdminSampleError(result.error || 'Sample request could not be completed.', response.status);
  return result;
};
