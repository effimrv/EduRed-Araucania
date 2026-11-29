// Registro de cada llamada a la IA. Guarda fecha, quién la pidió, cantidades, modelo, estado y tokens.
// Nunca guarda nombres, notas ni el texto de las sugerencias.

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function registrarAuditoria(ruta, evento) {
  mkdirSync(dirname(ruta), { recursive: true });
  const linea = { fecha: new Date().toISOString(), ...evento };
  appendFileSync(ruta, `${JSON.stringify(linea)}\n`);
}
