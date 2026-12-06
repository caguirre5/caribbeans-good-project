const express = require('express');
const router = express.Router();
const { s3, ses } = require('../config/awsConfig');
const { v4: uuidv4 } = require('uuid');

// Upload Team Member Photo
router.put('/uploadTeamMemberPhoto', async (req, res) => {
    console.log("Team Member Photo upload initiated");
    const { fileName, fileContent, contentType, user } = req.body;

    try {
        // Prepare unique file name
        const extension = fileName.split('.').pop();
        const userName = user ? `${user.firstName}_${user.lastName}`.replace(/\s+/g, '_') : 'Member';
        const dateStr = new Date().toISOString().split('T')[0];
        const uniqueName = `${userName}_${dateStr}_${uuidv4()}.${extension}`;

        // Convert base64 to buffer
        const buffer = Buffer.from(fileContent.split(',')[1], 'base64');

        const params = {
            Bucket: "caribbeangoods-content-s3",
            Key: `TeamMembers/${uniqueName}`, // Save in TeamMembers folder
            Body: buffer,
            ContentType: contentType,
        };

        await s3.putObject(params).promise();

        const s3Url = `https://${params.Bucket}.s3.amazonaws.com/${params.Key}`;

        res.status(200).json({
            message: 'Team member photo uploaded successfully',
            fileKey: params.Key,
            s3Url
        });
    } catch (error) {
        console.error('Error uploading team member photo:', error);
        res.status(500).send('Failed to upload team member photo');
    }
});

// Delete Team Member Photo
router.delete('/deleteTeamMemberPhoto', async (req, res) => {
    console.log("Team Member Photo delete initiated");

    const { fileKey } = req.body; // asegúrate de enviar { fileKey } desde el frontend

    if (!fileKey) {
        return res.status(400).send('Missing fileKey');
    }

    try {
        const params = {
            Bucket: "caribbeangoods-content-s3",
            Key: fileKey, // ejemplo: 'TeamMembers/Javier_2025-07-04_uuid.jpg'
        };

        await s3.deleteObject(params).promise();

        res.status(200).json({
            message: 'Team member photo deleted successfully from S3',
            fileKey: fileKey,
        });
    } catch (error) {
        console.error('Error deleting team member photo:', error);
        res.status(500).send('Failed to delete team member photo');
    }
});

// Delete Contract File from S3
router.delete('/deleteContractFile', async (req, res) => {
    console.log("Contract file delete initiated");

    const { fileKey } = req.body; // asegúrate de enviar { fileKey } desde el front

    if (!fileKey) {
        return res.status(400).send('Missing fileKey');
    }

    try {
        const params = {
            Bucket: "caribbeangoods-content-s3",
            Key: fileKey, // Ejemplo: 'contracts/Javier_2025-07-04_uuid.pdf'
        };

        await s3.deleteObject(params).promise();

        res.status(200).json({
            message: 'Contract file deleted successfully from S3',
            fileKey,
        });
    } catch (error) {
        console.error('Error deleting contract file:', error);
        res.status(500).send('Failed to delete contract file');
    }
});

async function requireOrderPhotoAdmin(req, res) {
    try {
        const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
        if (!token) { res.status(401).json({ message: 'Sign in to continue.' }); return false; }
        const admin = require('firebase-admin');
        const user = await admin.auth().verifyIdToken(token, true);
        const snapshot = await admin.firestore().collection('users').doc(user.uid).get();
        const data = snapshot.exists ? snapshot.data() : {};
        if (!snapshot.exists || data.isActive === false ||
            !(user.admin === true || (Array.isArray(data.roles) && data.roles.some(role => ['admin', 'owner', 'developer'].includes(role))))) {
            res.status(403).json({ message: 'Administrator access is required.' }); return false;
        }
        return true;
    } catch { res.status(401).json({ message: 'Your session is invalid or expired.' }); return false; }
}

// Order photos use the existing bucket, in their own folder.
router.put('/uploadOrderPhoto', async (req, res) => {
    if (!(await requireOrderPhotoAdmin(req, res))) return;
    const { fileContent, contentType, photoId } = req.body || {};
    const id = photoId || uuidv4();
    const match = typeof fileContent === 'string' && /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(fileContent);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || contentType !== 'image/jpeg' || !match) {
        return res.status(400).json({ message: 'A prepared JPG photo and valid photo ID are required.' });
    }
    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length < 4 || buffer.length > 2 * 1024 * 1024 ||
        buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff ||
        buffer[buffer.length - 2] !== 0xff || buffer[buffer.length - 1] !== 0xd9) {
        return res.status(400).json({ message: 'Choose a valid JPG photo smaller than 2 MB.' });
    }
    try {
        const params = { Bucket: 'caribbeangoods-content-s3', Key: `OrderPhotos/${id}.jpg`,
            Body: buffer, ContentType: 'image/jpeg', CacheControl: 'private, no-store' };
        await s3.putObject(params).promise();
        return res.status(200).json({ fileKey: params.Key,
            s3Url: `https://${params.Bucket}.s3.eu-west-2.amazonaws.com/${params.Key}` });
    } catch (error) {
        console.error('Error uploading order photo:', error.code || error.message);
        return res.status(500).json({ message: 'The order photo could not be uploaded. Remove it to continue without a photo.' });
    }
});

router.delete('/deleteOrderPhoto', async (req, res) => {
    if (!(await requireOrderPhotoAdmin(req, res))) return;
    const { fileKey } = req.body || {};
    if (typeof fileKey !== 'string' || !/^OrderPhotos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/i.test(fileKey)) {
        return res.status(400).json({ message: 'A valid order photo fileKey is required.' });
    }
    try {
        await s3.deleteObject({ Bucket: 'caribbeangoods-content-s3', Key: fileKey }).promise();
        return res.status(200).json({ message: 'Order photo deleted successfully.', fileKey });
    } catch (error) {
        console.error('Error deleting order photo:', error.code || error.message);
        return res.status(500).json({ message: 'The order photo could not be deleted.' });
    }
});


module.exports = router;
