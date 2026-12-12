const express = require('express');
const { ses } = require('../config/awsConfig');

const admin = require('firebase-admin');
const createBulkEmailHandler = require('./bulkEmailSender');

const router = express.Router();

router.post('/sendWelcomeEmail', async (req, res) => {
  console.log("📨 Petición para enviar correo de bienvenida");

  const { recipientEmail, userName } = req.body;

  if (!recipientEmail || !userName) {
    return res.status(400).send('recipientEmail and userName are required');
  }

  const htmlContent = `
    <html>
      <body style="font-family: Arial, sans-serif; line-height: 1.6;">
        <p>Hi ${userName},</p>
        <p>Welcome to the Caribbean Goods portal and thank you for signing up!</p>
        <p>If you have any questions at all, just drop us an email at <a href="mailto:info@caribbeangoods.co.uk">info@caribbeangoods.co.uk</a>.</p>
        <p>We’re always happy to help!</p>

        <p>In the meantime, feel free to explore our resource library and learn more about the incredible farmers we work with!</p>
        <p><strong>A few handy details:</strong><br>
        - All our coffees come in 23kg bags.<br>
        - We’re based in Glasgow, so you’re very welcome to pick up directly from us, no minimum order required.</p>

        <p>
		Did you know that every time someone buys a bag of <strong>Hunbatz</strong>, 
		<a href="https://treesforlife.org.uk/groves/474546/" target="_blank">we plant a tree with Trees For Life</a> 🌱, 
		and every time someone buys <strong>Los Antiguos (Formerly Hunchouen)</strong>, 
		<a href="https://www.maiaimpact.org/" target="_blank">we donate $0.20 to MAIA</a> to support girls’ education in Guatemala? 💛<br>
		Since October 2024, we’ve donated $3,183.98 USD to MAIA — and counting!
	</p>

	<table role="presentation" cellpadding="5" cellspacing="0" style="margin-top: 10px;">
  		<tr>
    			<td><img src="https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/images/utilImages/2A8A6887.jpg" alt="Photo 1" width="160" /></td>
    			<td><img src="https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/images/utilImages/2A8A6985.jpg" alt="Photo 2" width="160" /></td>
    			<td><img src="https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/images/utilImages/2A8A7169.jpg" alt="Photo 3" width="160" /></td>
			<td><img src="https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/images/utilImages/2A8A7210.jpg" alt="Photo 4" width="160" /></td>
  		</tr>
	</table>


        <p>Also, if you’re ever in Glasgow, have you visited our coffee shop and coffee lab? We’d love to welcome you for a brew and a chat.</p>

        <p>Thanks again for joining us, we’re excited to have you on board!</p>
        <p>Best wishes,<br/>
        The Caribbean Goods Team</p>
      </body>
    </html>
  `;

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
          Data: htmlContent,
          Charset: 'UTF-8',
        },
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

  const htmlContent = `
    <html>
      <body style="font-family: Arial, sans-serif; line-height: 1.6;">
        <p>Hi there!</p>
        <p>Just popping in to say we’ve received your request to join our portal, awesome to have you on board! 🎉</p>

        <p>
          Quick heads-up: this is a roasters-only site. We display pictures and stories of people behind the coffee, 
          and we’ve made a promise to share these only with folks who actively roast coffee.
          If you’re already roasting, brilliant, we’ll get back to you ASAP to get you all set up.
        </p>

        <p>
          If you’re thinking about roasting, that’s exciting! Just drop us an email at 
          <a href="mailto:info@caribbeangoods.co.uk">info@caribbeangoods.co.uk</a> and we’ll be happy to chat 😊
        </p>

        <p>
          In the meantime, if you have any questions (or just want to talk coffee), don’t hesitate to reach out.
        </p>

        <p>Thanks for getting in touch!<br/>
        Cheers,<br/><br/>
        The Caribbean Goods Team 🌴</p>
      </body>
    </html>
  `;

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
          Data: htmlContent,
          Charset: 'UTF-8',
        },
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

  const { recipientEmail, subject, html } = req.body || {};

  // Validaciones mínimas
  if (!recipientEmail || !subject || !html) {
    return res.status(400).send('recipientEmail, subject and html are required');
  }

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk', // emisor fijo
    Destination: {
      ToAddresses: [recipientEmail],
    },
    Message: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: {
        Html: { Data: html, Charset: 'UTF-8' },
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
