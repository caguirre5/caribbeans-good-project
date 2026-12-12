import { bulkEmailRequest } from './bulkEmail';

export type BroadcastTemplate = 'announcement' | 'service_update' | 'product_update';
export type BroadcastBlock =
  | { id: string; type: 'paragraph' | 'heading'; text: string }
  | { id: string; type: 'list'; items: string[] }
  | { id: string; type: 'button'; label: string; url: string }
  | { id: string; type: 'image'; url: string; alt: string };
export type BroadcastAudience = { mode: 'all' | 'selected'; groupIds: string[]; userIds: string[] };
export type BroadcastDraft = {
  id: string; revision: number; template: BroadcastTemplate; subject: string; preheader: string;
  heading: string; blocks: BroadcastBlock[]; audience: BroadcastAudience;
  sendJobId?: string | null; updatedAt?: number;
};
export type BroadcastGroup = { id: string; name: string; description: string; userIds: string[]; revision: number };
export type BroadcastUser = { id: string; name: string; email: string; eligible: boolean };
export type BroadcastLibrary = {
  drafts: Pick<BroadcastDraft, 'id' | 'subject' | 'template' | 'revision' | 'sendJobId' | 'updatedAt'>[];
  groups: BroadcastGroup[]; users: BroadcastUser[];
};
export type BroadcastPreview = {
  html: string; text: string; templateVersion: string;
  audience: { fingerprint: string; count: number; totalSelected: number; excluded: number; label: string; sample: string[] };
};

export function newBroadcastBlock(type: BroadcastBlock['type']): BroadcastBlock {
  const id = crypto.randomUUID();
  if (type === 'list') return { id, type, items: [''] };
  if (type === 'button') return { id, type, label: '', url: '' };
  if (type === 'image') return { id, type, url: '', alt: '' };
  return { id, type, text: '' };
}

export function newBroadcastDraft(template: BroadcastTemplate = 'announcement'): BroadcastDraft {
  return { id: crypto.randomUUID(), revision: 0, template, subject: '', preheader: '', heading: '',
    blocks: [newBroadcastBlock('paragraph')], audience: { mode: 'all', groupIds: [], userIds: [] } };
}

export function broadcastContentKey(draft: BroadcastDraft) {
  return JSON.stringify({ template: draft.template, subject: draft.subject, preheader: draft.preheader,
    heading: draft.heading, blocks: draft.blocks, audience: draft.audience });
}

export function moveBroadcastBlock(blocks: BroadcastBlock[], index: number, direction: -1 | 1) {
  const target = index + direction;
  if (target < 0 || target >= blocks.length) return blocks;
  const moved = [...blocks];
  [moved[index], moved[target]] = [moved[target], moved[index]];
  return moved;
}

export async function getBroadcastLibrary(signal?: AbortSignal) {
  const capabilities = await bulkEmailRequest<{ capabilities?: string[] }>({ action: 'info' }, signal);
  if (!capabilities.capabilities?.includes('broadcasts-direct-v1')) throw new Error('Update the backend before using the simplified Broadcasts sender.');
  return bulkEmailRequest<BroadcastLibrary>({ action: 'broadcastData' }, signal);
}
