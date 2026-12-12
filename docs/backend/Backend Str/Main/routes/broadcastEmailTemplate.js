const SITE = 'https://www.caribbeangoods.co.uk';
const IMAGE_HOSTS = new Set(['www.caribbeangoods.co.uk', 'caribbeangoods.co.uk',
  'caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com', 'caribbeangoods-content-s3.s3.amazonaws.com']);
const TEMPLATES = { announcement: 'Community announcement', service_update: 'Service update', product_update: 'Coffee update' };
const SOCIAL_LINKS = [
  { name: 'Instagram', url: 'https://www.instagram.com/caribbeangoods/', icon: 'instagram' },
  { name: 'Facebook', url: 'https://www.facebook.com/caribbeangoodsuk', icon: 'facebook' },
  { name: 'LinkedIn', url: 'https://www.linkedin.com/company/caribbean-goods-ltd/', icon: 'linkedin' },
  { name: 'YouTube', url: 'https://www.youtube.com/@caribbeangoods8639', icon: 'youtube' },
];
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const invalid = message => { const error = new Error(message); error.status = 400; throw error; };
const field = (value, max, label) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) invalid(`${label} is too long or invalid.`);
  return value.trim();
};

function safeUrl(value, image = false) {
  let url;
  try { url = new URL(value); } catch { invalid('Use a complete HTTPS URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || (image && !IMAGE_HOSTS.has(url.hostname))) {
    invalid(image ? 'Images must use a Caribbean Goods website or content-bucket HTTPS URL.' : 'Links must use HTTPS without embedded credentials.');
  }
  if (image && url.hostname.includes('s3.') && !['/images/', '/resourcelibrarygallery/'].some(prefix => url.pathname.startsWith(prefix))) {
    invalid('Choose a public website or farm-library image, not a private order or contract file.');
  }
  return url.href;
}

function normalizeContent(input = {}, ready = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('A structured message is required.');
  const content = {
    template: input.template || 'announcement',
    subject: field(input.subject, 200, 'Subject'), preheader: field(input.preheader, 160, 'Preview text'),
    heading: field(input.heading, 120, 'Heading'), blocks: [],
  };
  if (!Object.hasOwn(TEMPLATES, content.template) || /[\r\n]/.test(content.subject)) invalid('Choose a valid template and single-line subject.');
  if (!Array.isArray(input.blocks) || input.blocks.length > 20) invalid('A message can contain up to 20 content blocks.');
  const ids = new Set();
  content.blocks = input.blocks.map(block => {
    if (!block || typeof block.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(block.id) || ids.has(block.id)) invalid('Content blocks need unique valid IDs.');
    ids.add(block.id);
    const normalized = { id: block.id, type: block.type };
    if (block.type === 'paragraph' || block.type === 'heading') {
      normalized.text = field(block.text, block.type === 'heading' ? 120 : 6000, 'Block text');
      if (ready && !normalized.text) invalid('Complete or remove empty text blocks.');
    } else if (block.type === 'list') {
      if (!Array.isArray(block.items) || block.items.length > 20) invalid('Lists can contain up to 20 items.');
      normalized.items = block.items.map(item => field(item, 300, 'List item')).filter(Boolean);
      if (ready && !normalized.items.length) invalid('Complete or remove empty lists.');
    } else if (block.type === 'button') {
      normalized.label = field(block.label, 60, 'Button label');
      normalized.url = field(block.url, 2048, 'Button URL');
      if (normalized.url) normalized.url = safeUrl(normalized.url);
      if (ready && (!normalized.label || !normalized.url)) invalid('Buttons need a label and HTTPS URL.');
    } else if (block.type === 'image') {
      normalized.url = field(block.url, 2048, 'Image URL');
      normalized.alt = field(block.alt, 180, 'Image description');
      if (normalized.url) normalized.url = safeUrl(normalized.url, true);
      if (ready && (!normalized.url || !normalized.alt)) invalid('Images need a hosted URL and description.');
    } else invalid('Unsupported content block.');
    return normalized;
  });
  if (ready && (!content.subject || !content.heading || !content.blocks.length)) invalid('Add a subject, heading and message content.');
  if (Buffer.byteLength(JSON.stringify(content)) > 80000) invalid('Reduce the message content below 80 KB.');
  return content;
}

function renderBroadcastEmail(input) {
  const content = normalizeContent(input, true);
  const paragraph = text => escape(text).replace(/\r?\n/g, '<br>');
  const body = content.blocks.map(block => {
    if (block.type === 'heading') return `<h2 style="margin:28px 0 12px;font-size:20px;font-weight:600;line-height:1.4;color:#202523;">${escape(block.text)}</h2>`;
    if (block.type === 'paragraph') return `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">${paragraph(block.text)}</p>`;
    if (block.type === 'list') return `<ul style="margin:0 0 24px;padding-left:22px;color:#343a37;font-size:16px;line-height:1.75;">${block.items.map(item => `<li style="margin-bottom:8px;">${escape(item)}</li>`).join('')}</ul>`;
    if (block.type === 'image') return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:4px 0 26px;"><img src="${escape(block.url)}" alt="${escape(block.alt)}" width="528" style="display:block;border:0;width:100%;max-width:528px;height:auto;"></td></tr></table>`;
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 28px;max-width:100%;"><tr><td bgcolor="#19462b" style="border-radius:4px;mso-padding-alt:14px 24px;"><a href="${escape(block.url)}" target="_blank" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;line-height:1.5;word-break:break-word;">${escape(block.label)}</a></td></tr></table>`;
  }).join('');
  const firstText = content.blocks.find(block => block.type === 'paragraph' || block.type === 'list');
  const snippet = content.preheader || (firstText?.type === 'list' ? firstText.items.join(' ') : firstText?.text) || content.heading;
  const html = renderCaribbeanEmailShell({ subject: content.subject, preheader: snippet.replace(/\s+/g, ' ').slice(0, 160),
    heading: content.heading, kicker: TEMPLATES[content.template], bodyHTML: body });
  const text = ['Caribbean Goods', TEMPLATES[content.template], content.heading,
    ...content.blocks.map(block => block.type === 'list' ? block.items.map(item => `- ${item}`).join('\n') :
      block.type === 'button' ? `${block.label}: ${block.url}` : block.type === 'image' ? `${block.alt}: ${block.url}` : block.text),
    'The Caribbean Goods Team', 'Stay connected with Caribbean Goods.',
    ...SOCIAL_LINKS.map(social => `${social.name}: ${social.url}`),
    SITE, 'info@caribbeangoods.co.uk', `Copyright ${new Date().getUTCFullYear()} Caribbean Goods`].join('\n\n');
  return { html, text, content, templateVersion: 'caribbean-goods-v3' };
}

// bodyHTML must come from an escaped, trusted renderer, never raw editor input.
function renderCaribbeanEmailShell({ subject, preheader = '', heading, kicker = '', bodyHTML }) {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${escape(subject)}</title>
<style>
body, table, td { font-family:Arial,Helvetica,sans-serif; }
.cg-brand { color:#202523; text-decoration:none; }
.cg-link { color:#19462b; }
@media screen and (max-width:480px) {
  .cg-outer { padding:12px 0 !important; }
  .cg-inset { padding-left:22px !important; padding-right:22px !important; }
  .cg-heading { font-size:28px !important; line-height:1.25 !important; }
  .cg-brand { font-size:18px !important; }
}
</style></head>
<body bgcolor="#ffffff" style="margin:0;padding:0;background:#ffffff;color:#202523;font-family:Arial,Helvetica,sans-serif;overflow-wrap:anywhere;word-wrap:break-word;">
<div style="display:none;font-size:1px;line-height:1px;color:#ffffff;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escape(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="background:#ffffff;"><tr><td class="cg-outer" align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:600px;table-layout:fixed;background:#ffffff;">
<tr><td class="cg-inset" style="padding:26px 36px 30px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr><td width="56" style="vertical-align:middle;"><a href="${SITE}"><img src="${SITE}/green_logo_icon.png" alt="Caribbean Goods logo" width="40" height="40" style="display:block;border:0;width:40px;height:40px;object-fit:contain;"></a></td><td style="vertical-align:middle;"><a class="cg-brand" href="${SITE}" style="font-size:20px;font-weight:bold;line-height:1.4;text-decoration:none;color:#202523;">Caribbean Goods</a><p style="margin:3px 0 0;font-size:11px;line-height:1.5;color:#737b76;">Green coffee from Guatemala</p></td></tr></table></td></tr>
<tr><td class="cg-inset" style="padding:8px 36px 18px;">${kicker ? `<p style="margin:0 0 14px;font-size:11px;line-height:1.5;color:#737b76;">${escape(kicker)}</p>` : ''}<h1 class="cg-heading" style="margin:0 0 28px;font-family:Georgia,'Times New Roman',serif;font-size:34px;font-weight:normal;line-height:1.25;color:#202523;">${escape(heading)}</h1>${bodyHTML}</td></tr>
<tr><td class="cg-inset" style="padding:12px 36px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="64" height="4" bgcolor="#19462b" style="width:64px;height:4px;background:#19462b;font-size:0;line-height:0;">&nbsp;</td>
<td height="4" bgcolor="#c9d3c0" style="height:4px;background:#c9d3c0;font-size:0;line-height:0;">&nbsp;</td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:30px 0 26px;text-align:center;">
<p style="margin:0 0 10px;font-size:13px;font-weight:bold;line-height:1.6;color:#202523;">The Caribbean Goods Team</p>
<p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#737b76;">Stay connected with Caribbean Goods.</p>
<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 20px;"><tr>
${SOCIAL_LINKS.map(social => `<td width="48" align="center"><a href="${social.url}" target="_blank" rel="noopener noreferrer" title="${social.name}" style="display:inline-block;padding:8px;text-decoration:none;"><img src="${SITE}/email/social/${social.icon}.png" alt="${social.name}" width="28" height="28" style="display:block;border:0;width:28px;height:28px;"></a></td>`).join('\n')}
</tr></table>
<p style="margin:0;font-size:12px;line-height:1.9;"><a class="cg-link" href="${SITE}" style="color:#19462b;text-decoration:none;">caribbeangoods.co.uk</a><br><a class="cg-link" href="mailto:info@caribbeangoods.co.uk" style="color:#19462b;text-decoration:none;">info@caribbeangoods.co.uk</a></p>
<p style="margin:18px 0 0;font-size:11px;line-height:1.7;color:#737b76;">&copy; ${new Date().getUTCFullYear()} Caribbean Goods</p>
</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

module.exports = { normalizeContent, renderBroadcastEmail, renderCaribbeanEmailShell };
