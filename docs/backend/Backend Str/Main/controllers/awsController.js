const s3 = require('../config/awsConfig');

const uploadToS3 = (req, res) => {
  const { fileName, fileContent } = req.body;

  const params = {
    Bucket: 'caribbeangoods-content-s3',
    Key: fileName,
    Body: fileContent,
    ContentType: 'application/json',
  };

  s3.putObject(params, (err, data) => {
    if (err) {
      console.error('hubo un error',err);
      res.status(500).send('Error uploading file');
    } else {
      res.status(200).send('File uploaded successfully');
    }
  });
};

module.exports = { uploadToS3 };
