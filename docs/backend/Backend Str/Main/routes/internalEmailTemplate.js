const SITE = 'https://www.caribbeangoods.co.uk';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const paragraph = value => escape(value).replace(/\r?\n/g, '<br>');

function renderInternalEmail({ category = 'Notifications', title, summary = '', rows = [], sections = [], actionLabel = 'Open admin portal' }) {
  const fields = Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object') : [];
  const details = Array.isArray(sections) ? sections.filter(section => section && typeof section === 'object') : [];
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>${escape(title)}</title>
  <style>
    body, table, td, th { font-family: Arial, Helvetica, sans-serif; }
    @media screen and (max-width: 480px) {
      .internal-outer { padding: 16px 0 !important; }
      .internal-inset { padding-left: 22px !important; padding-right: 22px !important; }
      .internal-heading { font-size: 22px !important; }
      .internal-data th { width: 40% !important; }
    }
  </style>
</head>
<body bgcolor="#ffffff" style="margin:0;padding:0;background:#ffffff;color:#202523;font-family:Arial,Helvetica,sans-serif;word-wrap:break-word;overflow-wrap:anywhere;">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escape(summary)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"><tr>
    <td class="internal-outer" align="center" style="padding:40px 12px;">
      <!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;table-layout:fixed;background:#ffffff;">
        <tr><td class="internal-inset" style="padding:0 32px 22px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>
            <td width="46" valign="middle"><img src="${SITE}/green_logo_icon.png" alt="Caribbean Goods logo" width="32" height="32" style="display:block;border:0;width:32px;height:32px;object-fit:contain;"></td>
            <td valign="middle"><p style="margin:0;font-size:14px;font-weight:bold;line-height:1.5;color:#202523;">Caribbean Goods</p><p style="margin:2px 0 0;font-size:11px;line-height:1.5;color:#737b76;">Internal notification</p></td>
          </tr></table>
        </td></tr>
        <tr><td class="internal-inset" style="padding:0 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td height="1" bgcolor="#e5e7e6" style="height:1px;font-size:0;line-height:0;">&nbsp;</td></tr></table>
        </td></tr>
        <tr><td class="internal-inset" style="padding:26px 32px 22px;">
          <p style="margin:0 0 10px;font-size:11px;font-weight:bold;line-height:1.5;color:#19462b;">${escape(String(category).toUpperCase())}</p>
          <h1 class="internal-heading" style="margin:0 0 16px;font-size:24px;font-weight:600;line-height:1.35;color:#202523;">${escape(title)}</h1>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;"><tr>
            <td width="48" height="3" bgcolor="#19462b" style="width:48px;height:3px;background:#19462b;font-size:0;line-height:0;">&nbsp;</td>
            <td height="3" bgcolor="#c9d3c0" style="height:3px;background:#c9d3c0;font-size:0;line-height:0;">&nbsp;</td>
          </tr></table>
          <p style="margin:0;font-size:14px;line-height:1.7;color:#525b55;">${paragraph(summary)}</p>
        </td></tr>
        ${fields.length ? `<tr><td class="internal-inset" style="padding:0 32px;">
          <table class="internal-data" aria-label="Notification details" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse;border-top:1px solid #e5e7e6;">
            ${fields.map(row => `<tr><th scope="row" width="36%" align="left" valign="top" style="padding:13px 12px 13px 0;border-bottom:1px solid #e5e7e6;font-size:12px;font-weight:normal;line-height:1.6;color:#737b76;">${escape(row.label)}</th><td valign="top" style="padding:13px 0;border-bottom:1px solid #e5e7e6;font-size:14px;font-weight:${row.emphasis ? 'bold' : 'normal'};line-height:1.6;color:${row.tone === 'warning' ? '#92400e' : '#202523'};">${paragraph(row.value)}</td></tr>`).join('\n')}
          </table>
        </td></tr>` : ''}
        ${details.map(section => `<tr><td class="internal-inset" style="padding:22px 32px 0;"><h2 style="margin:0 0 8px;font-size:14px;font-weight:bold;line-height:1.5;color:#202523;">${escape(section.title)}</h2><p style="margin:0;font-size:14px;line-height:1.7;color:#525b55;">${paragraph(section.body)}</p></td></tr>`).join('\n')}
        <tr><td class="internal-inset" style="padding:26px 32px 30px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="max-width:100%;"><tr><td bgcolor="#19462b" style="background:#19462b;border-radius:4px;mso-padding-alt:13px 22px;"><a href="${SITE}/Portal" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 22px;font-size:14px;font-weight:bold;line-height:1.5;color:#ffffff;text-decoration:none;">${escape(actionLabel)}</a></td></tr></table>
        </td></tr>
        <tr><td class="internal-inset" style="padding:0 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:20px 0 0;border-top:1px solid #e5e7e6;"><p style="margin:0;font-size:11px;line-height:1.7;color:#737b76;">Automated internal notification</p><p style="margin:3px 0 0;font-size:11px;line-height:1.7;color:#737b76;">Caribbean Goods / Admin portal</p></td></tr></table>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr></table>
</body>
</html>`;
  const text = ['Caribbean Goods / Internal notification', title, summary,
    ...fields.map(row => `${row.label}: ${row.value ?? ''}`),
    ...details.map(section => `${section.title}\n${section.body ?? ''}`),
    `${actionLabel}: ${SITE}/Portal`, 'Automated internal notification'].join('\n\n');
  return { html, text };
}

// Existing DOCX notifications keep their attachments; only the message body changes.
function buildInternalDocxEmail({ recipientEmail, clientEmail, fileBuffer, fileName, subject, summary, plainText }) {
  const notification = renderInternalEmail({ category: 'Contracts', title: 'New contract request', summary,
    rows: [{ label: 'Customer email', value: clientEmail }, { label: 'Attachment', value: fileName }],
    actionLabel: 'Review contract request' });
  const boundary = `cg_internal_${Date.now().toString(36)}`;
  const alternative = `${boundary}_body`;
  const header = value => String(value).replace(/[\r\n]/g, '');
  const base64 = value => Buffer.from(value).toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
  return ['MIME-Version: 1.0', `From: info@caribbeangoods.co.uk`, `To: ${header(recipientEmail)}`,
    `Subject: ${header(subject)}`, `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, `Content-Type: multipart/alternative; boundary="${alternative}"`, '',
    `--${alternative}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64(plainText || notification.text), '',
    `--${alternative}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64(notification.html), '', `--${alternative}--`, '',
    `--${boundary}`, `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document; name="${header(fileName)}"`,
    `Content-Disposition: attachment; filename="${header(fileName)}"`, 'Content-Transfer-Encoding: base64', '', base64(fileBuffer), '', `--${boundary}--`, ''].join('\r\n');
}

module.exports = { renderInternalEmail, buildInternalDocxEmail };
