export const escapeEmailText = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]!));

export const customerTemplate = (heading: string, kicker: string, preheader = '') => ({
  version: 'customer-v1', heading, kicker, preheader,
});

export const emailParagraph = (text: unknown) => `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">${escapeEmailText(text).replace(/\r?\n/g, '<br>')}</p>`;
export const emailSection = (title: unknown, bodyHTML: string) => `<h2 style="margin:28px 0 12px;font-size:20px;line-height:1.4;color:#202523;">${escapeEmailText(title)}</h2>${bodyHTML}`;
export const emailDetails = (rows: [string, unknown][]) => `<table aria-label="Details" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:0 0 22px;font-size:14px;line-height:1.6;">${rows.map(([label, value]) => `<tr><th scope="row" width="42%" align="left" valign="top" style="padding:10px 10px 10px 0;border-bottom:1px solid #e5e7e6;color:#737b76;font-weight:normal;word-break:break-word;">${escapeEmailText(label)}</th><td valign="top" style="padding:10px 0;border-bottom:1px solid #e5e7e6;color:#202523;word-break:break-word;">${escapeEmailText(value).replace(/\r?\n/g, '<br>')}</td></tr>`).join('')}</table>`;
export const emailButton = (label: string, url = 'https://www.caribbeangoods.co.uk/Portal') => {
  const link = new URL(url);
  if (link.protocol !== 'https:' || link.username || link.password) throw new Error('Email links must use HTTPS.');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 28px;max-width:100%;"><tr><td bgcolor="#19462b" style="border-radius:4px;mso-padding-alt:14px 24px;"><a href="${escapeEmailText(link.href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;line-height:1.5;word-break:break-word;">${escapeEmailText(label)}</a></td></tr></table>`;
};
