'use strict';

require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const path = require('path');

const authRoutes = require('./routes/authRoutes');
const servicioRoutes = require('./routes/servicioRoutes');
const horarioRoutes = require('./routes/horarioRoutes');
const citaRoutes = require('./routes/citaRoutes');
const notificacionRoutes = require('./routes/notificacionRoutes');
const metricasRoutes = require('./routes/metricasRoutes');
const usuarioRoutes = require('./routes/usuarioRoutes');
const { notFound, errorHandler } = require('./middlewares/errorHandler');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // detrás de Nginx

const esProduccion = process.env.NODE_ENV === 'production';
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    // En desarrollo (http://localhost) 'upgrade-insecure-requests' haría que el navegador
    // intente cargar CSS/JS por https y fallen. En producción (HTTPS) se mantiene.
    directives: { 'upgrade-insecure-requests': esProduccion ? [] : null },
  },
}));
app.use(cors({
  origin: (process.env.CORS_ORIGIN || 'http://localhost:5500').split(','),
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (req, res) => {
  res.json({ estado: 'ok', servicio: 'Chronostur API', version: '1.0.0' });
});

app.use('/api/auth', authRoutes);
app.use('/api/servicios', servicioRoutes);
app.use('/api/horarios', horarioRoutes);
app.use('/api/citas', citaRoutes);
app.use('/api/notificaciones', notificacionRoutes);
app.use('/api/metricas', metricasRoutes);
app.use('/api/usuarios', usuarioRoutes);

// Frontend estático (misma origen que la API: sin CORS ni configuración extra)
app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
