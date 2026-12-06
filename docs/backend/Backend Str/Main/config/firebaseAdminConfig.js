// firebaseAdmin.js
const admin = require('firebase-admin');

// Carga tu clave de cuenta de servicio desde el archivo JSON descargado de Firebase
const serviceAccount = require('../caribbean-goods-db-firebase-adminsdk-y7ubu-801a051e85.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: "https://<caribbean-goods-db>.firebaseio.com"
});

const db = admin.firestore();

module.exports = { admin, db };
