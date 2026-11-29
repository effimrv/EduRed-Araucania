// Servidor local para probar la PWA: npm start → http://localhost:8080
// Sirve los archivos estáticos y, para el prototipo, el proxy de IA en /api/.
// Escucha solo en 127.0.0.1: nadie de la red puede usar la clave de API.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarEnv, configIA } from './ia/config.mjs';
import { crearManejadorIA } from './ia/proxy.mjs';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const tipos = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
};
const puerto = Number(process.env.PORT ?? 8080);

// EDURED_SIN_IA=1 desactiva la IA aunque exista un .env (lo usan las pruebas automáticas).
const sinIA = process.env.EDURED_SIN_IA === '1';
if (!sinIA) cargarEnv(join(raiz, '.env'));
const config = sinIA
  ? { disponible: false, motivo: 'IA desactivada para pruebas.' }
  : configIA();
const manejarIA = crearManejadorIA({ config, rutaAuditoria: join(raiz, 'logs', 'ia-auditoria.jsonl') });

if (!config.disponible) {
  console.log(`IA desactivada. ${config.motivo} Las recomendaciones seguirán funcionando con reglas.`);
}

createServer(async (req, res) => {
  const ruta = new URL(req.url, 'http://x').pathname;
  if (ruta.startsWith('/api/')) {
    await manejarIA(req, res, ruta);
    return;
  }
  const archivo = normalize(join(raiz, ruta === '/' ? 'index.html' : ruta));
  if (!archivo.startsWith(raiz)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const cuerpo = await readFile(archivo);
    res.writeHead(200, { 'Content-Type': tipos[extname(archivo)] ?? 'application/octet-stream' }).end(cuerpo);
  } catch {
    res.writeHead(404).end('No encontrado');
  }
}).listen(puerto, '127.0.0.1', () => console.log(`EduRed en http://localhost:${puerto}`));
