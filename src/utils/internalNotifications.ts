export type InternalNotification = {
  category: string;
  title: string;
  summary: string;
  rows: { label: string; value: string; emphasis?: boolean; tone?: 'warning' }[];
  sections?: { title: string; body: string }[];
  actionLabel?: string;
};

export function accessRequestNotification(email: string, name: string, method: string): InternalNotification {
  return {
    category: 'Access requests', title: 'New access request',
    summary: 'A new user has requested access to the Caribbean Goods portal.',
    rows: [
      { label: 'Name', value: name || 'Not provided' },
      { label: 'Email', value: email },
      { label: 'Sign-up method', value: method },
      { label: 'Status', value: 'Pending approval', emphasis: true, tone: 'warning' },
    ],
    actionLabel: 'Review access request',
  };
}
