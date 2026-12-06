// awsConfig.js
const AWS = require('aws-sdk');

AWS.config.update({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    region: "eu-west-2",
});

const s3 = new AWS.S3();
const ses = new AWS.SES({ apiVersion: '2010-12-01' });

module.exports = { s3, ses };
