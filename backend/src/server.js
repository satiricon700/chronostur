'use strict';

require('dotenv').config();

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('[Config] JWT_SECRET es obligatorio y debe tener al menos 32 caracteres.');
  process.exit(1);
}

const app = require('./app');
const PostgreSQLConnectionManager = require('./config/PostgreSQLConnectionManager');
const notificacionService = require('./services/notificacionService');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const db = PostgreSQLConnectionManager.getInstance();

async function iniciar() {
  try {
    const ahora = await db.healthCheck();
    console.log(`[DB] Conexión PostgreSQL OK (${ahora.toISOString()})`);
  } catch (error) {
    console.error('[DB] No fue posible conectar a PostgreSQL:', error.message);
    process.exit(1);
  }

  const servidor = app.listen(PORT, () => {
    console.log(`[Chronostur] API escuchando en http://localhost:${PORT}`);
  });

  // Recordatorios automáticos (citas en las próximas 24 h)
  const minutos = parseInt(process.env.RECORDATORIOS_INTERVALO_MIN, 10) || 60;
  const temporizador = setInterval(async () => {
    try {
      const n = await notificacionService.generarRecordatorios();
      if (n) console.log(`[Recordatorios] ${n} generados.`);
    } catch (error) {
      console.error('[Recordatorios] Error:', error.message);
    }
  }, minutos * 60 * 1000);
  temporizador.unref();

  const apagar = async (senal) => {
    clearInterval(temporizador);
    console.log(`[Chronostur] ${senal} recibido. Cerrando...`);
    servidor.close(async () => {
      await db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => apagar('SIGINT'));
  process.on('SIGTERM', () => apagar('SIGTERM'));
}

iniciar();
