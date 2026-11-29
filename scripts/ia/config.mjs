// Configuración de la IA desde variables de entorno (archivo .env, ignorado por git).
// Las claves nunca llegan al navegador.

import { existsSync, readFileSync } from 'node:fs';

export const MODELO_POR_DEFECTO = 'claude-haiku-5-5';

// Lee un .env simple (CLAVE=valor). No pisa variables que ya existan en el entorno.
export function cargarEnv(ruta, env = process.env) {
  if (!existsSync(ruta)) return;
  readFileSync(ruta, 'utf8').split('\n').forEach((linea) => {
    const limpia = linea.trim();
    if (!limpia || limpia.startsWith('#') || !limpia.includes('=')) return;
    const indice = limpia.indexOf('=');
    const clave = limpia.slice(0, indice).trim();
    const valor = limpia.slice(indice + 1).trim().replace(/^["']|["']$/g, '');
    if (!(clave in env)) env[clave] = valor;
  });
}

export function configIA(env = process.env) {
  const clave = env.ANTHROPIC_API_KEY ?? '';
  const secreto = env.IA_SECRETO_SEUDONIMOS ?? '';
  const modelo = env.IA_MODELO || MODELO_POR_DEFECTO;
  const faltantes = [];
  if (!clave) faltantes.push('ANTHROPIC_API_KEY');
  if (secreto.length < 32) faltantes.push('IA_SECRETO_SEUDONIMOS (de al menos 32 caracteres)');
  return {
    disponible: faltantes.length === 0,
    motivo: faltantes.length ? `Falta configurar en .env: ${faltantes.join('; ')}.` : '',
    clave,
    secreto,
    modelo,
  };
}
