const express = require('express');
const router = express.Router();
const AWS = require('aws-sdk');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const { buildInternalDocxEmail } = require('./internalEmailTemplate');

const ses = new AWS.SES(); 
const s3 = new AWS.S3({ region: 'us-east-1' });

function getFormattedDate() {
  const now = new Date();
  return now.toISOString().split('T')[0].replace(/-/g, '');
}


const buildRawEmailDocx = (recipientEmail, clientEmail, docBuffer) => {
  return buildInternalDocxEmail({ recipientEmail, clientEmail, fileBuffer: docBuffer, fileName: 'Contract.docx',
    subject: `New contract request - ${clientEmail}`,
    summary: 'A new client has requested a contract. The generated document is attached.',
    plainText: `A new client has requested the contract.\n\nClient email: ${clientEmail}\n\nThe contract document is attached.` });
};


router.post('/generate', async (req, res) => {
  try {
    console.log("📩 Recibido payload:", req.body);

    const { replacements } = req.body;
    if (!replacements || typeof replacements !== 'object') {
      throw new Error("Faltan los datos de 'replacements'");
    }

    if (!replacements.EMAIL) {
      return res.status(400).json({ error: 'Missing user email in replacements' });
    }

    const bucket = 'caribbeangoods-content-s3';
    const templateKey = 'CoffeeAgreement_Order.docx';

    // Leer plantilla desde S3
    const s3Template = await s3.getObject({ Bucket: bucket, Key: templateKey }).promise();

    const zip = new PizZip(s3Template.Body);
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
    });

    doc.setData(replacements);
    doc.render();

    const docBuffer = doc.getZip().generate({ type: 'nodebuffer' });

    // Generar un nombre único
    const nameSafe = (replacements.NAME || 'user').replace(/\s+/g, '');
    const newKey = `agreements/${nameSafe}_${getFormattedDate()}.docx`;

    // Subir el nuevo documento generado
    await s3.putObject({
      Bucket: bucket,
      Key: newKey,
      Body: docBuffer,
      ContentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }).promise();

    console.log("📤 Documento subido como:", newKey);

    // 🔁 Recuperar desde S3 para usar el mismo patrón del correo anterior
    const s3GeneratedFile = await s3.getObject({
      Bucket: bucket,
      Key: newKey,
    }).promise();

    const finalDocBuffer = s3GeneratedFile.Body;

    // 📧 Enviar correo con el documento adjunto
    const sendEmailTo = async (recipientEmail) => {
      const emailParams = {
        Source: 'info@caribbeangoods.co.uk',
        Destinations: [recipientEmail],
        RawMessage: {
          Data: buildRawEmailDocx(recipientEmail, replacements.EMAIL, finalDocBuffer),
        },
      };
      try {
        await ses.sendRawEmail(emailParams).promise();
        console.log(`✅ Correo enviado a ${recipientEmail}`);
      } catch (err) {
        console.error(`❌ Error enviando a ${recipientEmail}:`, err);
      }
    };

    await Promise.all([
      sendEmailTo('info@caribbeangoods.co.uk'),
      sendEmailTo('caguirre.dt@gmail.com'),
    ]);

    res.status(200).json({ message: 'Contrato generado y enviado correctamente' });

  } catch (error) {
    console.error("❌ Error en generación:", error);
    res.status(500).json({ error: "Error al generar o enviar el documento" });
  }
});


module.exports = router;
