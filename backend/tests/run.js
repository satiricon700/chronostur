'use strict';

/**
 * Ejecutor de pruebas (compatible con Node 18, 20 y 22).
 * Uso: node tests/run.js unit            -> pruebas unitarias (sin BD ni red)
 *      node tests/run.js integration     -> pruebas contra un servidor en ejecución (BASE_URL)
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const carpeta = process.argv[2] || 'unit';
const dir = path.join(__dirname, carpeta);
if (!fs.existsSync(dir)) {
  console.error(`No existe la carpeta de pruebas: ${dir}`);
  process.exit(1);
}
const archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join(dir, f));
if (!archivos.length) {
  console.error(`No hay archivos *.test.js en ${dir}`);
  process.exit(1);
}
// Reporte legible ("spec") disponible desde Node 20
const mayor = parseInt(process.versions.node.split('.')[0], 10);
const reporte = mayor >= 20 ? ['--test-reporter=spec'] : [];
const r = spawnSync(process.execPath, ['--test', ...reporte, ...archivos], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
