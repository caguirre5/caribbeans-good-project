import { useEffect, useState } from 'react';
import { collection, doc, documentId, getDocFromServer, getDocsFromServer, getFirestore, query, where, type DocumentData } from 'firebase/firestore';
import EventModal from '../../../components/EventModal';
import { reservationBreakdown } from '../../../utils/reservationBreakdown';

async function loadReservations(itemId: string) {
  const db = getFirestore();
  const [item, records] = await Promise.all([
    getDocFromServer(doc(db, 'inventoryItems', itemId)),
    getDocsFromServer(query(collection(db, 'stockReservations'), where('inventoryItemId', '==', itemId))),
  ]);
  if (!item.exists()) throw new Error('Inventory item unavailable');
  const reservations = records.docs.map(record => record.data());
  const ids = [...new Set(reservations.filter(r => r.sourceType === 'contract' &&
    String(r.status || 'active').toLowerCase() === 'active' && typeof r.sourceId === 'string' &&
    r.sourceId && !r.sourceId.includes('/')).map(r => r.sourceId))];
  const contracts = new Map<string, DocumentData>();
  for (let i = 0; i < ids.length; i += 30) {
    const batch = await getDocsFromServer(query(collection(db, 'contracts'), where(documentId(), 'in', ids.slice(i, i + 30))));
    batch.forEach(record => contracts.set(record.id, record.data()));
  }
  return reservationBreakdown(itemId, Number(item.data().reservedBags ?? 0), reservations, contracts);
}

export default function ReservationDetails({ itemId, label, onClose }: {
  itemId: string; label: string; onClose: () => void;
}) {
  const [data, setData] = useState<ReturnType<typeof reservationBreakdown>>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let closed = false;
    setFailed(false);
    loadReservations(itemId).then(value => { if (!closed) setData(value); })
      .catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; };
  }, [itemId, attempt]);

  return <EventModal wide title="Reservation details" closeLabel="Close reservation details" onClose={onClose}>
    <h3 className="font-semibold break-words">{label}</h3>
    {failed ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
      Could not load reservations. Check your connection and permissions.
      <button type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button>
    </div> : !data ? <p role="status" className="text-sm">Loading reservations...</p> : <>
      <dl className="flex flex-wrap gap-x-10 gap-y-3 border-y py-4 text-sm">
        <div><dt>Reserved in inventory</dt><dd className="font-semibold">{data.total} bags</dd></div>
        <div><dt>Matched to active contracts</dt><dd className="font-semibold">{data.identified} bags</dd></div>
      </dl>
      {data.difference !== 0 && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        {data.difference > 0 ? 'Unmatched inventory bags: ' : 'Contract bags above inventory reservations: '}
        <strong>{Math.abs(data.difference)}</strong>. Review the records before adjusting stock.
      </p>}
      {!data.rows.length && <p className="text-sm">No active reservation records found for this coffee.</p>}
      <ul className="divide-y text-sm">
        {data.rows.map(({ reservation: r, contract: c, status, recorded, bags, kg }, i) => {
          const customer = c?.details?.customer ?? c?.customer;
          const company = c?.companyName || customer?.companyName || customer?.company;
          const date = r.createdAt?.toDate?.();
          return <li key={i} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] break-words">
            <div>
              <p className="text-sm font-semibold">{c?.name || customer?.fullName || r.customerName || 'Customer unavailable'}</p>
              {typeof company === 'string' && <p className="text-xs text-gray-600">{company}</p>}
              <p className="text-xs text-gray-600">{c?.email || customer?.email || r.customerEmail}</p>
            </div>
            <div>
              <p className="text-sm font-medium">{c?.contractNo || r.contractNo || r.sourceId || 'Unknown reference'}</p>
              <p className="text-xs text-gray-600">{c ? 'Contract: ' + status : 'Contract unavailable'}</p>
              {date && <p className="text-xs text-gray-600">Reserved {date.toLocaleDateString('en-GB')}</p>}
              {typeof c?.s3Url === 'string' && /^https:\/\//i.test(c.s3Url) &&
                <a href={c.s3Url} target="_blank" rel="noopener noreferrer" className="text-[#044421] underline">View contract</a>}
            </div>
            <div className="sm:text-right">
              <p className="text-sm font-semibold">{bags} matched {bags === 1 ? 'bag' : 'bags'}</p>
              {kg !== null && <p className="text-xs text-gray-600">{kg.toLocaleString('en-GB')} kg</p>}
              {recorded !== bags && <p className="text-xs text-amber-800">Recorded: {recorded} bags</p>}
            </div>
          </li>;
        })}
      </ul>
    </>}
  </EventModal>;
}
