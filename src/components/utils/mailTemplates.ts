import { emailParagraph, emailDetails, emailSection, emailButton } from '../../utils/customerEmailContent';

export const buildStatusEmailHTML = (name: string | null, contractNo: string, newStatus: string) =>
  emailParagraph(`Hello ${name || 'there'}, your contract #${contractNo} has been updated.`) +
  emailDetails([['Contract', contractNo], ['New status', newStatus]]) +
  emailParagraph('You can review it any time in My Orders. If you have questions, just reply to this email.') +
  emailButton('View my orders', 'https://www.caribbeangoods.co.uk/Portal?tab=my-orders');
export interface DispatchEmailLine {
  variety: string;
  bagsDispatched: number;
  kgPerBag?: number;
  totalKg?: number;
  remainingBags?: number;
  remainingKg?: number;
}

export const buildDispatchEmailHTML = (opts: {
  customerName: string; contractNo: string; dispatchDateUK: string; lines: DispatchEmailLine[];
  dispatchId?: string; deliveryPostcode?: string; consignmentNumber?: string; referenceNumber?: string;
}) => {
  const metadata: [string, unknown][] = [['Contract', opts.contractNo], ['Dispatch date', opts.dispatchDateUK]];
  if (opts.dispatchId) metadata.push(['Dispatch ID', opts.dispatchId]);
  if (opts.deliveryPostcode) metadata.push(['Delivery postcode', opts.deliveryPostcode]);
  if (opts.consignmentNumber) metadata.push(['Consignment number', opts.consignmentNumber]);
  if (opts.referenceNumber) metadata.push(['Reference number', opts.referenceNumber]);
  return emailParagraph(`Hello ${opts.customerName || 'there'}, we have processed a new delivery related to your contract #${opts.contractNo}.`) +
    emailDetails(metadata) + emailSection('Dispatched coffee', emailDetails(opts.lines.map(line => [line.variety,
      `Dispatched bags: ${line.bagsDispatched}\nDispatched KG: ${line.totalKg ?? ''}\nRemaining bags: ${line.remainingBags ?? ''}\nRemaining KG: ${line.remainingKg ?? ''}`]))) +
    emailParagraph('If you have any questions, just reply to this email. Thank you for your trust in Caribbean Goods!') +
    emailButton('View my orders', 'https://www.caribbeangoods.co.uk/Portal?tab=my-orders');
};
