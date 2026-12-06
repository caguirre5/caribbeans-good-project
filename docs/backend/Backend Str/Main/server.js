const https = require('https');  // Importa el módulo https
const fs = require('fs');        // Módulo para leer los archivos del certificado
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
require('dotenv').config();

// Importa las rutas para Firebase y AWS S3
const userRoutes = require('./routes/firebaseUserRoutes');  // Rutas de Firebase
const awsRoutes = require('./routes/awsRoutes');  // Rutas de AWS S3
const docxRoutes = require('./routes/docxProcessor'); // Ruta para generar docx desde plantilla
const s3Routes = require('./routes/s3Routes');
const emailRoutes = require('./routes/emailRoutes');
const orderRoutes = require('./routes/orderRoutes');
const statsRoutes = require('./routes/statsRoutes');
const orderStatsRoutes = require('./routes/orderStatsRoutes');

const app = express();
const port = 443;  // Cambia el puerto a 443 para HTTPS

const corsOptions = {
  origin: [
	'http://localhost:5173',
	'https://carbnodes.info',
	'https://caribbeangoods.co.uk',
	'https://www.caribbeangoods.co.uk'
  ],
  methods: 'GET,POST,PATCH,PUT,DELETE',
  allowedHeaders: 'Content-Type,Authorization',
  credentials: true
};

// Middleware
app.use(cors(corsOptions));
app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));



// Usar las rutas de Firebase bajo el prefijo /api
app.use('/api', userRoutes);  

// Usar las rutas de AWS S3 bajo el prefijo /resourcelibrary
app.use('/resourcelibray', awsRoutes);  

app.use('/docx', docxRoutes);

app.use('/s3',s3Routes);

app.use('/email',emailRoutes);

app.use('/orders', orderRoutes);

app.use('/stats', statsRoutes);

app.use('/orderStats',orderStatsRoutes);

// Cargar los certificados SSL generados por Let's Encrypt
const options = {
  key: fs.readFileSync('/etc/letsencrypt/live/carbnodes.info/privkey.pem'),  // Cambia a la ruta correcta de tu certificado
  cert: fs.readFileSync('/etc/letsencrypt/live/carbnodes.info/fullchain.pem')  // Cambia a la ruta correcta de tu certificado
};

// Crear un servidor HTTPS
https.createServer(options, app).listen(port, () => {
  console.log(`Server running securely at https://carbnodesvr.info:${port}`);
});
