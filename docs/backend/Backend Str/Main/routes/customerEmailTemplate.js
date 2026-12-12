const { renderCaribbeanEmailShell } = require('./broadcastEmailTemplate');
const SITE = 'https://www.caribbeangoods.co.uk';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const p = text => `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">${escape(text).replace(/\r?\n/g, '<br>')}</p>`;
const button = (label, path = '/Portal') => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 28px;"><tr><td bgcolor="#19462b" style="border-radius:4px;mso-padding-alt:14px 24px;"><a href="${SITE}${path}" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;line-height:1.5;">${escape(label)}</a></td></tr></table>`;

function renderCustomerEmail({ subject, html, customerTemplate }) {
  if (typeof html !== 'string' || /<\/?(?:html|head|body)(?:\s|>)/i.test(html) ||
    !customerTemplate || customerTemplate.version !== 'customer-v1' || typeof customerTemplate.heading !== 'string' ||
    !customerTemplate.heading.trim() || customerTemplate.heading.length > 200 ||
    (customerTemplate.kicker != null && (typeof customerTemplate.kicker !== 'string' || customerTemplate.kicker.length > 100)) ||
    (customerTemplate.preheader != null && (typeof customerTemplate.preheader !== 'string' || customerTemplate.preheader.length > 200))) {
    const error = new Error('Invalid customer email template.'); error.status = 400; throw error;
  }
  // html is a fragment produced by the existing escaped application builders.
  return renderCaribbeanEmailShell({ subject, heading: customerTemplate.heading,
    kicker: customerTemplate.kicker || '', preheader: customerTemplate.preheader || '', bodyHTML: html });
}

function renderWelcomeEmail(userName) {
  const images = ['2A8A6887', '2A8A6985', '2A8A7169', '2A8A7210'];
  const gallery = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;margin:0 0 22px;">${[0, 2].map(index => `<tr>${images.slice(index, index + 2).map((name, offset) => `<td width="50%" style="padding:4px;"><img src="https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/images/utilImages/${name}.jpg" alt="Photo ${index + offset + 1}" width="256" style="display:block;width:100%;max-width:256px;height:auto;border:0;"></td>`).join('')}</tr>`).join('')}</table>`;
  const paragraphs = [
    `Hi ${userName},`,
    'Welcome to the Caribbean Goods portal and thank you for signing up!',
    'If you have any questions at all, just drop us an email at info@caribbeangoods.co.uk. We\u2019re always happy to help!',
    'In the meantime, feel free to explore our resource library and learn more about the incredible farmers we work with!',
    'A few handy details:\n- All our coffees come in 23kg bags.\n- We\u2019re based in Glasgow, so you\u2019re very welcome to pick up directly from us, no minimum order required.',
    'Also, if you\u2019re ever in Glasgow, have you visited our coffee shop and coffee lab? We\u2019d love to welcome you for a brew and a chat.',
    'Thanks again for joining us, we\u2019re excited to have you on board!',
  ];
  const impactHTML = `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">Did you know that every time someone buys a bag of <strong>Hunbatz</strong>, <a href="https://treesforlife.org.uk/groves/474546/" style="color:#19462b;">we plant a tree with Trees For Life</a>, and every time someone buys <strong>Los Antiguos (Formerly Hunchouen)</strong>, <a href="https://www.maiaimpact.org/" style="color:#19462b;">we donate $0.20 to MAIA</a> to support girls' education in Guatemala?<br>Since October 2024, we've donated $3,183.98 USD to MAIA &mdash; and counting!</p>`;
  const html = renderCustomerEmail({ subject: 'Welcome to the Caribbean Goods portal!',
    customerTemplate: { version: 'customer-v1', heading: 'Welcome to Caribbean Goods', kicker: 'Your portal access', preheader: 'Welcome to the Caribbean Goods portal and thank you for signing up!' },
    html: paragraphs.slice(0, 5).map(p).join('') + impactHTML + gallery + paragraphs.slice(5).map(p).join('') + button('Explore the portal') });
  return { html, text: [...paragraphs.slice(0, 5), 'Hunbatz: Trees For Life - https://treesforlife.org.uk/groves/474546/',
    'Los Antiguos (Formerly Hunchouen): $0.20 to MAIA per purchase, supporting girls\' education in Guatemala. Since October 2024: $3,183.98 USD donated. https://www.maiaimpact.org/',
    ...paragraphs.slice(5), `Explore the portal: ${SITE}/Portal`, 'The Caribbean Goods Team', SITE].join('\n\n') };
}

function renderAccessRequestEmail() {
  const paragraphs = ['Hi there!',
    'Just popping in to say we\u2019ve received your request to join our portal, awesome to have you on board!',
    'Quick heads-up: this is a roasters-only site. We display pictures and stories of people behind the coffee, and we\u2019ve made a promise to share these only with folks who actively roast coffee. If you\u2019re already roasting, brilliant, we\u2019ll get back to you ASAP to get you all set up.',
    'If you\u2019re thinking about roasting, that\u2019s exciting! Just drop us an email at info@caribbeangoods.co.uk and we\u2019ll be happy to chat.',
    'In the meantime, if you have any questions (or just want to talk coffee), don\u2019t hesitate to reach out.', 'Thanks for getting in touch!'];
  return { html: renderCustomerEmail({ subject: 'We\u2019ve got your request, hang tight! \u2615',
    customerTemplate: { version: 'customer-v1', heading: 'We\u2019ve received your access request', kicker: 'Your portal access', preheader: 'Your request to join the Caribbean Goods portal has been received.' },
    html: paragraphs.map(p).join('') }), text: [...paragraphs, 'The Caribbean Goods Team', SITE, 'info@caribbeangoods.co.uk'].join('\n\n') };
}

function buildCustomerPdfEmail(recipientEmail, pdfFile) {
  const boundary = `cg_customer_${Date.now().toString(36)}`;
  const alternative = `${boundary}_body`;
  const text = 'Attached is your coffee supply agreement.';
  const html = renderCustomerEmail({ subject: 'Your Coffee Supply Agreement',
    customerTemplate: { version: 'customer-v1', heading: 'Your coffee supply agreement', kicker: 'Your contract', preheader: text },
    html: p(text) + p('You can review your contract details in the portal. If you have any questions, please reply to this email.') + button('View the portal') });
  const b64 = value => Buffer.from(value).toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
  return ['From: info@caribbeangoods.co.uk', `To: ${String(recipientEmail).replace(/[\r\n]/g, '')}`, 'Subject: Your Coffee Supply Agreement',
    'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, `Content-Type: multipart/alternative; boundary="${alternative}"`, '',
    `--${alternative}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text), '',
    `--${alternative}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(html), '', `--${alternative}--`, '',
    `--${boundary}`, 'Content-Type: application/pdf; name="signed_contract.pdf"', 'Content-Disposition: attachment; filename="signed_contract.pdf"',
    'Content-Transfer-Encoding: base64', '', b64(pdfFile.buffer), '', `--${boundary}--`, ''].join('\r\n');
}

module.exports = { renderCustomerEmail, renderWelcomeEmail, renderAccessRequestEmail, buildCustomerPdfEmail };
