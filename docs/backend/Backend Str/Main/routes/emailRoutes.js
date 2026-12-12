const express = require('express');
const { ses } = require('../config/awsConfig');

const admin = require('firebase-admin');
const createBulkEmailHandler = require('./bulkEmailSender');
const { renderCustomerEmail, renderWelcomeEmail, renderAccessRequestEmail } = require('./customerEmailTemplate');

const router = express.Router();

router.post('/sendWelcomeEmail', async (req, res) => {
  console.log("📨 Petición para enviar correo de bienvenida");

  const { recipientEmail, userName } = req.body;

  if (!recipientEmail || !userName) {
    return res.status(400).send('recipientEmail and userName are required');
  }

  const customerEmail = renderWelcomeEmail(userName);

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk',
    Destination: {
      ToAddresses: [recipientEmail],
    },
    Message: {
      Subject: {
        Data: 'Welcome to the Caribbean Goods portal!',
        Charset: 'UTF-8',
      },
      Body: {
        Html: {
          Data: customerEmail.html,
          Charset: 'UTF-8',
        },
        Text: { Data: customerEmail.text, Charset: 'UTF-8' },
      },
    },
  };

  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('✅ Correo de bienvenida enviado:', data);
    res.status(200).send('Welcome email sent successfully');
  } catch (err) {
    console.error('❌ Error enviando correo de bienvenida:', err);
    res.status(500).send('Error sending welcome email');
  }
});


// Route to send any message
router.post('/sendEmailMessage', async (req, res) => {
  console.log("📩 Petición recibida para enviar correo simple sin token");

  const { recipientEmail, subject, message } = req.body;

  // Validación básica
  if (!recipientEmail || !subject || !message) {
    return res.status(400).send('recipientEmail, subject, and message are required');
  }

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk', // Dirección verificada en SES
    Destination: {
      ToAddresses: [recipientEmail],
    },
    Message: {
      Subject: {
        Data: subject,
        Charset: 'UTF-8',
      },
      Body: {
        Text: {
          Data: message,
          Charset: 'UTF-8',
        },
      },
    },
  };

  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('✅ Correo enviado correctamente:', data);
    res.status(200).send('Simple email sent successfully');
  } catch (err) {
    console.error('❌ Error enviando correo:', err);
    res.status(500).send('Error sending simple email');
  }
});


//Route to send acces request message
router.post('/sendAccessRequestEmail', async (req, res) => {
  console.log("📨 Petición para enviar correo de solicitud de acceso");

  const { recipientEmail } = req.body;

  if (!recipientEmail) {
    return res.status(400).send('recipientEmail is required');
  }

  const customerEmail = renderAccessRequestEmail();

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk',
    Destination: {
      ToAddresses: [recipientEmail],
    },
    Message: {
      Subject: {
        Data: 'We’ve got your request, hang tight! ☕',
        Charset: 'UTF-8',
      },
      Body: {
        Html: {
          Data: customerEmail.html,
          Charset: 'UTF-8',
        },
        Text: { Data: customerEmail.text, Charset: 'UTF-8' },
      },
    },
  };

  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('✅ Correo de solicitud de acceso enviado:', data);
    res.status(200).send('Access request email sent successfully');
  } catch (err) {
    console.error('❌ Error enviando correo de solicitud de acceso:', err);
    res.status(500).send('Error sending access request email');
  }
});

// Nueva ruta para enviar un correo totalmente personalizado
router.post('/sendCustomEmail', async (req, res) => {
  console.log("📩 Petición para enviar correo custom");

  const { recipientEmail, subject, html, customerTemplate } = req.body || {};

  // Validaciones mínimas
  if (!recipientEmail || !subject || !html) {
    return res.status(400).send('recipientEmail, subject and html are required');
  }

  let renderedHtml = html;
  if (customerTemplate !== undefined) {
    try { renderedHtml = renderCustomerEmail({ subject, html, customerTemplate }); }
    catch (error) { return res.status(400).send(error.message); }
  }

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk', // emisor fijo
    Destination: {
      ToAddresses: [recipientEmail],
    },
    Message: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: {
        Html: { Data: renderedHtml, Charset: 'UTF-8' },
      },
    },
  };

  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('✅ Correo enviado:', data);
    return res.status(200).send('Custom email sent');
  } catch (err) {
    console.error('❌ Error enviando correo:', err);
    return res.status(500).send('Error sending custom email');
  }
});

router.post('/sendCustomEmailToAllUsers', createBulkEmailHandler({ admin, ses }));

module.exports = router;
