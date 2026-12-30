import type { DocumentData } from 'firebase/firestore';

const quantity = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0;

export function reservationBreakdown(itemId: string, total: number, reservations: DocumentData[], contracts: Map<string, DocumentData>) {
  // Multiple reservation records may draw from the same remaining contract line.
  const balances = new Map<string, number>();
  const rows = reservations.filter(r => r.inventoryItemId === itemId && String(r.status || 'active').toLowerCase() === 'active')
    .sort((a,b) => Number(a.selectionIndex == null) - Number(b.selectionIndex == null))
    .map(r => {
      const contract = r.sourceType === 'contract' ? contracts.get(r.sourceId) : undefined;
      const status = String(contract?.status || 'Unknown').toLowerCase();
      const lines = contract?.details?.selections ?? contract?.selections;
      const recorded = quantity(r.bagsReserved);
      const size = quantity(r.bagKg ?? r.bagSizeKg) || (recorded ? quantity(r.kgReserved) / recorded : 0);
      let bags = 0;
      if (status === 'active' && Array.isArray(lines)) {
        lines.forEach((line, index) => {
          if (line?.inventoryItemId !== itemId || (r.selectionIndex != null && Number(r.selectionIndex) !== index)) return;
          const lineSize = quantity(line.bagKg ?? contract?.details?.totals?.pricePerBagKg);
          if (lineSize && size && lineSize !== size) return;
          const key = r.sourceId + ':' + index;
          const remaining = balances.get(key) ?? quantity(line.remainingBags ?? line.bags);
          const matched = Math.min(remaining, recorded - bags);
          balances.set(key, remaining - matched);
          bags += matched;
        });
      }
      return { reservation: r, contract, status, recorded, bags, kg: size ? bags * size : null };
    });
  const identified = rows.reduce((sum, row) => sum + row.bags, 0);
  return { rows, total, identified, difference: total - identified };
}
