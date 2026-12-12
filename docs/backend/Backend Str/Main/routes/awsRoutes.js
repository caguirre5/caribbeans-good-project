// awsRoutes.js
const express = require('express');
const { s3, ses } = require('../config/awsConfig');
const multer = require('multer');
const upload = multer();
const { v4: uuidv4 } = require('uuid');
const { renderInternalEmail, buildInternalDocxEmail } = require('./internalEmailTemplate');

const router = express.Router();

//-------------------------------------------------------
//-------------------- Send Contact request -------------
// ------------------------------------------------------

router.post('/sendcontact', async (req, res) => {
  console.log("📩 Nueva solicitud de contacto recibida");

  const { recipientEmail, firstName, lastName, email, message } = req.body;

  if (!recipientEmail || !firstName || !lastName || !email || !message) {
    return res.status(400).send('Missing required contact fields');
  }

  const fullMessage = `
New contact form submission:

Name: ${firstName} ${lastName}
Email: ${email}
Message:
${message}
`;

 const emailParams = {
  Source: 'info@caribbeangoods.co.uk',
  Destination: {
    ToAddresses: [recipientEmail],
  },
  ReplyToAddresses: [email], // <-- responder al cliente directamente
  Message: {
    Subject: {
      Data: `Message from ${firstName} ${lastName}`, // 👈 Más personalizado
      Charset: 'UTF-8',
    },
    Body: {
      Html: {
        Data: renderInternalEmail({ category: 'Contact', title: 'New contact message',
          summary: 'A new message has been received through the website contact form.',
          rows: [{ label: 'Name', value: `${firstName} ${lastName}` }, { label: 'Email', value: email }],
          sections: [{ title: 'Message', body: message }], actionLabel: 'Open admin portal' }).html,
        Charset: 'UTF-8',
      },
      Text: {
        Data: `
You have received a new message through the contact form.

Name: ${firstName} ${lastName}
Email: ${email}

Message:
${message}

This message was sent from the website contact form.
        `,
        Charset: 'UTF-8',
      },
    },
  },
};


  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('✅ Correo de contacto enviado:', data);
    res.status(200).send('Contact email sent successfully');
  } catch (err) {
    console.error('❌ Error al enviar correo de contacto:', err);
    res.status(500).send('Error sending contact email');
  }
});


//-------------- CONTRACTS ----------------------------
// -----------------------------------------------------

const buildRawEmailDocx = (recipientEmail, clientEmail, fileBuffer) => {
  return buildInternalDocxEmail({ recipientEmail, clientEmail, fileBuffer, fileName: 'CoffeeAgreement.docx',
    subject: 'Coffee Supply Agreement (.docx)', summary: 'A client has requested a coffee supply agreement. The document is attached.',
    plainText: `Attached is the Coffee Supply Agreement document in .docx format.\n\nCliente: ${clientEmail}` });
};

router.post('/sendcontractdocx', async (req, res) => {
  console.log("Enviando contrato .docx por correo");

  const { userEmail } = req.body;

  if (!userEmail) {
    return res.status(400).send('User email is required');
  }

  const fixedRecipients = [
    'caguirre.dt@gmail.com',
    'info@caribbeangoods.co.uk',
  ];

  const bucketName = 'caribbeangoods-content-s3';
  const objectKey = 'CoffeeAgreement.docx';

  try {
    const fileData = await s3.getObject({
      Bucket: bucketName,
      Key: objectKey,
    }).promise();

    const rawDoc = fileData.Body;

    const sendEmailTo = async (recipientEmail) => {
      const emailParams = {
        Source: 'info@caribbeangoods.co.uk',
        Destinations: [recipientEmail],
        RawMessage: {
          Data: buildRawEmailDocx(recipientEmail, userEmail, rawDoc),
        },
      };

      return ses.sendRawEmail(emailParams).promise();
    };

    await Promise.all(
      fixedRecipients.map((email) => sendEmailTo(email))
    );

    res.status(200).send('Contract .docx sent to fixed recipients');
  } catch (error) {
    console.error('Error sending DOCX email:', error);
    res.status(500).send('Failed to send DOCX to fixed recipients');
  }
});

// ----------------------------------------------------------
// ----------------------------------------------------------

router.put('/upload', async (req, res) => {
  console.log("Petición realizada");
  const { fileName, fileContent, user, contentType } = req.body; // Asegúrate de enviar 'user' desde el frontend

  // Obtener extensión segura
  const extension = fileName.split('.').pop();
  const userName = `${user.firstName}_${user.lastName}`.replace(/\s+/g, '_');
  const dateStr = new Date().toISOString().split('T')[0];
  const newFileName = `${userName}_${dateStr}_${uuidv4()}.${extension}`;

  const buffer = Buffer.from(fileContent.split(',')[1], 'base64'); // decodificar base64 si se envía con prefijo

  const params = {
    Bucket: "caribbeangoods-content-s3",
    Key: `contracts/${newFileName}`, // <== guarda en carpeta 'contracts'
    Body: buffer,
    ContentType: contentType, // cambia según sea necesario
  };

  s3.putObject(params, (err, data) => {
    if (err) {
      console.error('Error subiendo archivo a S3:', err);
      res.status(500).send('Error uploading file');
    } else {
      res.status(200).send({
        message: 'File uploaded successfully',
        fileKey: params.Key, // para construir URL luego
      });
    }
  });
});


// Guardar exclusivamente el catalogo de farms, sin modificar la subida de contratos.
router.put('/uploadfarms', async (req, res) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return res.status(401).send('Please sign in to save farms.');

  try {
    const admin = require('firebase-admin');
    const decoded = await admin.auth().verifyIdToken(token, true);
    const snapshot = await admin.firestore().collection('users').doc(decoded.uid).get();
    const user = snapshot.data();
    if (!snapshot.exists || user.isActive === false || !Array.isArray(user.roles) || !user.roles.includes('admin')) {
      return res.status(403).send('Only active administrators can save farms.');
    }
  } catch (error) {
    console.error('Error verifying farm administrator:', error);
    return res.status(401).send('Could not verify your session. Please sign in again.');
  }

  let catalog;
  try {
    catalog = JSON.parse(req.body?.fileContent);
    if (!catalog || !Array.isArray(catalog.farms)) throw new Error('Missing farms array');
  } catch (error) {
    return res.status(400).send('A valid farm catalog is required.');
  }

  try {
    await s3.putObject({
      Bucket: 'caribbeangoods-content-s3',
      Key: 'file1.json',
      Body: JSON.stringify(catalog),
      ContentType: 'application/json',
      CacheControl: 'no-cache',
    }).promise();
    return res.status(200).json({ message: 'Farm catalog saved successfully.' });
  } catch (error) {
    console.error('Error saving farm catalog:', error);
    return res.status(500).send('Could not save the farm catalog. Please try again.');
  }
});

// Route to build email

router.post('/sendemail', upload.single('file'), (req, res) => {
  console.log("Petición realizada para enviar correo con PDF");
  const { recipientEmail } = req.body;
  const pdfFile = req.file; // Aquí está el archivo PDF adjunto

  if (!pdfFile) {
    return res.status(400).send('No PDF file uploaded');
  }

  // Generar el contenido MIME para enviar el correo con un archivo adjunto
  const emailParams = {
    Source: 'info@caribbeangoods.co.uk', // Correo electrónico verificado en Amazon SES
    Destinations: [recipientEmail], // Correo del destinatario
    RawMessage: {
      Data: buildRawEmail(recipientEmail, pdfFile),
    },
  };

  // Enviar el correo con el PDF adjunto
  ses.sendRawEmail(emailParams, (err, data) => {
    if (err) {
      console.error('Error enviando correo:', err);
      res.status(500).send('Error sending email');
    } else {
      console.log('Correo enviado:', data);
      res.status(200).send('Email sent successfully with PDF attachment');
    }
  });
});

// Función para construir el correo electrónico con formato MIME
const buildRawEmail = (recipientEmail, pdfFile) => {
  const boundary = `----=_Part_${Date.now()}`;
  const rawEmail = [
    `From: info@caribbeangoods.co.uk`,
    `To: ${recipientEmail}`,
    `Subject: Your Coffee Supply Agreement`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 7bit`,
    ``,
    `Attached is your coffee supply agreement.`,
    ``,
    `--${boundary}`,
    `Content-Type: application/pdf; name="signed_contract.pdf"`,
    `Content-Disposition: attachment; filename="signed_contract.pdf"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    pdfFile.buffer.toString('base64'), // Convierte el archivo PDF en base64
    ``,
    `--${boundary}--`,
    ``,
  ].join('\n');

  return rawEmail;
};


router.post('/sendalert', async (req, res) => {
  console.log("Petición realizada para enviar alerta por correo");

  const { recipientEmail, alertMessage, subject, notification } = req.body;
  const internalEmail = renderInternalEmail({ category: 'Access requests', title: 'New access request',
    summary: alertMessage || '', ...notification });

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk', // Dirección verificada en Amazon SES
    Destination: {
      ToAddresses: [recipientEmail], // Destinatarios
    },
    Message: {
      Subject: {
        Data: subject || 'User has signed up', // Preserve the existing access-alert subject.
        Charset: 'UTF-8',
      },
      Body: {
        Html: { Data: internalEmail.html, Charset: 'UTF-8' },
        Text: {
          Data: alertMessage || internalEmail.text,
          Charset: 'UTF-8',
        },
      },
    },
  };

  try {
    const data = await ses.sendEmail(emailParams).promise();
    console.log('Correo enviado:', data);
    res.status(200).send('Alert email sent successfully');
  } catch (err) {
    console.error('Error enviando correo:', err);
    res.status(500).send('Error sending alert email');
  }
});




router.post('/sendemailwithimage', upload.single('image'), (req, res) => {
  console.log("Petición realizada para enviar correo con imagen adjunta");

  const { recipientEmail, message } = req.body;
  const imageFile = req.file;

  if (!imageFile) {
    return res.status(400).send('No image file uploaded');
  }

  const boundary = `----Boundary${Date.now()}`;
  const rawEmail = [
    `From: info@caribbeangoods.co.uk`,
    `To: ${recipientEmail}`,
    `Subject: Mensaje con imagen adjunta`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 7bit`,
    ``,
    `${message}`,
    ``,
    `--${boundary}`,
    `Content-Type: ${imageFile.mimetype}; name="${imageFile.originalname}"`,
    `Content-Disposition: attachment; filename="${imageFile.originalname}"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    imageFile.buffer.toString('base64'),
    ``,
    `--${boundary}--`,
  ].join('\n');

  const emailParams = {
    Source: 'info@caribbeangoods.co.uk',
    Destinations: [recipientEmail],
    RawMessage: {
      Data: Buffer.from(rawEmail).toString('base64'),
    },
  };

  ses.sendRawEmail(emailParams, (err, data) => {
    if (err) {
      console.error('Error enviando correo con imagen adjunta:', err);
      res.status(500).send('Error sending email with image');
    } else {
      console.log('Correo con imagen adjunta enviado:', data);
      res.status(200).send('Email with image sent successfully');
    }
  });
});


// Nueva ruta para subir el contrato PDF a S3 en la carpeta contracts
router.post('/uploadcontract', upload.single('file'), (req, res) => {
  console.log("Subiendo contrato a S3");

  const { fileName } = req.body;
  const pdfFile = req.file; // Aquí está el archivo PDF adjunto

  if (!pdfFile) {
    return res.status(400).send('No PDF file uploaded');
  }

  // Generar un nombre de archivo único usando UUID y mantener la extensión .pdf
  const uniqueFileName = `contracts/${uuidv4()}_${fileName}`;

  const params = {
    Bucket: "caribbeangoods-content-s3",
    Key: uniqueFileName, // Subir en la carpeta contracts con un nombre único
    Body: pdfFile.buffer,
    ContentType: 'application/pdf',
  };

  s3.putObject(params, (err, data) => {
    if (err) {
      console.error('Error subiendo archivo a S3:', err);
      return res.status(500).send('Error uploading file');
    }

    // Generar la URL del archivo en S3
    const fileUrl = `https://${params.Bucket}.s3.eu-west-2.amazonaws.com/${uniqueFileName}`;

    // Devolver la URL del archivo en la respuesta
    res.status(200).json({ fileUrl });
  });
});

// Ruta para subir imágenes agrupadas en carpetas por el título de la granja
router.post('/uploadimages', upload.array('files', 10), (req, res) => {
  const { farmId } = req.body;
  const files = req.files;

  if (!files || !farmId) {
    return res.status(400).send('No images or farm title provided');
  }

  const folderName = `resourcelibrarygallery/${farmId}`; // Carpeta con el título de la granja

  const uploadPromises = files.map((file) => {
    const params = {
      Bucket: 'caribbeangoods-content-s3',
      Key: `${folderName}/${file.originalname}`, // Nombre del archivo en S3
      Body: file.buffer,
      ContentType: file.mimetype,
    };

    return s3.upload(params).promise();
  });

  Promise.all(uploadPromises)
    .then(() => {
      res.status(200).send('Images uploaded successfully');
    })
    .catch((error) => {
      console.error('Error uploading images:', error);
      res.status(500).send('Error uploading images');
    });
});

// Ruta para eliminar imágenes asociadas a una granja
router.delete('/deleteimages', async (req, res) => {
  const { farmId } = req.body;

  if (!farmId) {
    return res.status(400).send('No farm ID provided');
  }

  const folderName = `resourcelibrarygallery/${farmId}/`; // Carpeta con el título de la granja

  try {
    // Primero, listamos todos los objetos dentro de la carpeta
    const listParams = {
      Bucket: 'caribbeangoods-content-s3',
      Prefix: folderName, // Esta es la "carpeta"
    };

    const listedObjects = await s3.listObjectsV2(listParams).promise();

    if (listedObjects.Contents.length === 0) {
      // Si no hay imágenes, devolver un 200 con un mensaje indicando que no se encontraron imágenes
      return res.status(200).send('No images found for the given farm, nothing to delete');
    }

    // Creamos un array de objetos a eliminar
    const deleteParams = {
      Bucket: 'caribbeangoods-content-s3',
      Delete: { Objects: [] },
    };

    listedObjects.Contents.forEach(({ Key }) => {
      deleteParams.Delete.Objects.push({ Key });
    });

    // Eliminamos todos los objetos
    await s3.deleteObjects(deleteParams).promise();

    res.status(200).send('Images deleted successfully');
  } catch (error) {
    console.error('Error deleting images:', error);
    res.status(500).send('Error deleting images');
  }
});


module.exports = router;
