// Proxy de IA para el prototipo en localhost. Recibe datos sin nombres, los seudonimiza, llama al
// modelo y devuelve sugerencias ya validadas. SOLO PARA DESARROLLO: no desplegar así (cualquiera
// con acceso a la red consumiría la cuota).

import { anonimizarPayload } from './anonimizar.mjs';
import { registrarAuditoria } from './auditoria.mjs';
import { interpretarRespuesta } from './respuesta.mjs';
import { interpretarPlanes } from './planes.mjs';

const URL_API = 'https://api.anthropic.com/v1/messages';
const LIMITE_CUERPO = 256 * 1024;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export const INSTRUCCION_PLANES = `Eres un asistente pedagógico de escuelas públicas en Chile.
Recibes datos anonimizados: estudiantes de 4° básico (código y notas bajo 4,0 con su asignatura) y recursos educativos aprobados (id, asignatura, tipo).
Para cada estudiante, redacta un plan de mejora de 2 o 3 pasos, solo en las asignaturas que aparecen con nota baja.
Escribe en un lenguaje cercano y alentador, hablando a la estudiante de "tú". Cada paso tiene un título corto, una descripción de máximo 200 caracteres y, si corresponde, el id de un recurso de la lista de la misma asignatura (si no hay ninguno adecuado, usa null).
No menciones nombres, ni datos personales, ni cifras distintas de las recibidas. No inventes estudiantes, asignaturas ni recursos.
Responde solo con JSON compacto (sin texto antes ni después), con este formato exacto:
{"planes":[{"estudiante":"<código>","pasos":[{"asignatura":"<id de asignatura>","titulo":"<texto>","descripcion":"<texto>","recurso":"<id o null>"}]}]}`;

export const INSTRUCCION_SISTEMA = `Eres un asistente pedagógico de escuelas públicas en Chile.
Recibes datos anonimizados: estudiantes (código, asignatura, nota de 1,0 a 7,0 y periodo) y recursos educativos aprobados (id, asignatura, tipo).
Para cada estudiante con alguna nota bajo 4,0, sugiere como máximo un recurso de la misma asignatura.
No inventes recursos ni estudiantes.
Responde solo con JSON compacto (sin texto antes ni después, sin saltos de línea dentro del JSON), con este formato exacto:
{"sugerencias":[{"estudiante":"<código>","recurso":"<id>","motivo":"<texto breve en español, máximo 200 caracteres, sin nombres>"}]}`;

function leerCuerpo(req) {
  return new Promise((resolver, rechazar) => {
    let total = 0;
    const partes = [];
    req.on('data', (parte) => {
      total += parte.length;
      if (total > LIMITE_CUERPO) {
        rechazar(new Error('Solicitud demasiado grande.'));
        req.destroy();
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => resolver(Buffer.concat(partes).toString('utf8')));
    req.on('error', rechazar);
  });
}

function enviar(res, codigo, cuerpo) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(cuerpo));
}

// Valida la forma de la petición antes de tocar nada.
function peticionValida(datos) {
  const esId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
  return datos && esId(datos.usuarioId)
    && Array.isArray(datos.estudiantes) && datos.estudiantes.length <= 200
    && datos.estudiantes.every((e) => esId(e.id) && Array.isArray(e.notas) && e.notas.length <= 50)
    && Array.isArray(datos.recursos) && datos.recursos.length <= 500
    && datos.recursos.every((r) => esId(r.id) && esId(r.asignaturaId) && typeof r.tipo === 'string');
}

export function crearManejadorIA({ config, rutaAuditoria, fetchFn = fetch }) {
  // Planes de mejora: mismo proceso (seudónimos, validación, auditoría), otro prompt y otra forma de respuesta.
  async function manejarPlanes(req, res) {
    let datos;
    try {
      datos = JSON.parse(await leerCuerpo(req));
    } catch {
      return enviar(res, 400, { error: 'Solicitud inválida.' });
    }
    if (!peticionValida(datos)) return enviar(res, 400, { error: 'Solicitud inválida.' });

    const base = { usuarioId: datos.usuarioId, estudiantes: datos.estudiantes.length, recursos: datos.recursos.length, modelo: config.modelo, tipo: 'planes' };
    if (!config.disponible) {
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'no_disponible' });
      return enviar(res, 503, { error: config.motivo });
    }
    const inicio = Date.now();
    try {
      const { externo, mapa } = anonimizarPayload(datos, config.secreto);
      const respuesta = await llamarModelo({ config, fetchFn, sistema: INSTRUCCION_PLANES, contenido: externo });
      const { planes, formatoValido } = interpretarPlanes(respuesta.texto, {
        mapa,
        recursosIds: new Set(datos.recursos.map((r) => r.id)),
        asignaturasPorEstudiante: new Map(datos.estudiantes.map((e) => [e.id, new Set(e.notas.map((n) => n.asignaturaId))])),
      });
      const diagnostico = { ...respuesta.diagnostico, duracionMs: Date.now() - inicio };
      if (!formatoValido) {
        registrarAuditoria(rutaAuditoria, { ...base, estado: 'formato_invalido', ...diagnostico });
        return enviar(res, 502, { error: 'La IA devolvió una respuesta no válida. Se usarán las reglas aprobadas.' });
      }
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'ok', planes: planes.length, ...diagnostico });
      return enviar(res, 200, { planes });
    } catch (error) {
      const codigo = error.name === 'TimeoutError' || error.name === 'AbortError' ? 'tiempo_agotado' : (error.message || 'error');
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'error', codigo, duracionMs: Date.now() - inicio });
      return enviar(res, 502, { error: 'La IA no respondió. Se usarán las reglas aprobadas.' });
    }
  }

  return async function manejar(req, res, ruta) {
    if (!LOOPBACK.has(req.socket.remoteAddress)) {
      return enviar(res, 403, { error: 'Solo disponible en este equipo.' });
    }

    if (req.method === 'GET' && ruta === '/api/estado-ia') {
      return enviar(res, 200, { disponible: config.disponible, motivo: config.motivo });
    }
    if (req.method === 'POST' && ruta === '/api/planes-ia') {
      return manejarPlanes(req, res);
    }
    if (!(req.method === 'POST' && ruta === '/api/sugerencias-ia')) {
      return enviar(res, 404, { error: 'No encontrado.' });
    }

    let datos;
    try {
      datos = JSON.parse(await leerCuerpo(req));
    } catch {
      return enviar(res, 400, { error: 'Solicitud inválida.' });
    }
    if (!peticionValida(datos)) return enviar(res, 400, { error: 'Solicitud inválida.' });

    const base = { usuarioId: datos.usuarioId, estudiantes: datos.estudiantes.length, recursos: datos.recursos.length, modelo: config.modelo };
    if (!config.disponible) {
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'no_disponible' });
      return enviar(res, 503, { error: config.motivo });
    }

    const inicio = Date.now();
    try {
      const { externo, mapa } = anonimizarPayload(datos, config.secreto);
      const respuesta = await fetchFn(URL_API, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.clave,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.modelo,
          max_tokens: 4000,
          system: INSTRUCCION_SISTEMA,
          messages: [{ role: 'user', content: JSON.stringify(externo) }],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!respuesta.ok) throw new Error(`api_${respuesta.status}`);

      const data = await respuesta.json();
      const texto = data.content?.find((c) => c.type === 'text')?.text ?? '';
      const { sugerencias, formatoValido } = interpretarRespuesta(texto, {
        mapa,
        recursosIds: new Set(datos.recursos.map((r) => r.id)),
      });
      const diagnostico = {
        tokensEntrada: data.usage?.input_tokens ?? null,
        tokensSalida: data.usage?.output_tokens ?? null,
        motivoParada: data.stop_reason ?? null, // p. ej. "max_tokens" si la respuesta se cortó
        duracionMs: Date.now() - inicio,
      };
      if (!formatoValido) {
        registrarAuditoria(rutaAuditoria, { ...base, estado: 'formato_invalido', ...diagnostico });
        return enviar(res, 502, { error: 'La IA devolvió una respuesta no válida. Se usarán las reglas aprobadas.' });
      }
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'ok', sugerencias: sugerencias.length, ...diagnostico });
      return enviar(res, 200, { sugerencias: sugerencias.map(({ estudianteId, recursoId, motivo }) => ({ estudianteId, recursoId, motivo })) });
    } catch (error) {
      const codigo = error.name === 'TimeoutError' || error.name === 'AbortError' ? 'tiempo_agotado' : (error.message || 'error');
      registrarAuditoria(rutaAuditoria, { ...base, estado: 'error', codigo, duracionMs: Date.now() - inicio });
      return enviar(res, 502, { error: 'La IA no respondió. Se usarán las reglas aprobadas.' });
    }
  };
}

// Llamada al modelo: el único punto que sale a internet. Devuelve el texto y el diagnóstico (sin contenido).
async function llamarModelo({ config, fetchFn, sistema, contenido }) {
  const respuesta = await fetchFn(URL_API, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.clave,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.modelo,
      max_tokens: 4000,
      system: sistema,
      messages: [{ role: 'user', content: JSON.stringify(contenido) }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!respuesta.ok) throw new Error(`api_${respuesta.status}`);
  const data = await respuesta.json();
  return {
    texto: data.content?.find((c) => c.type === 'text')?.text ?? '',
    diagnostico: {
      tokensEntrada: data.usage?.input_tokens ?? null,
      tokensSalida: data.usage?.output_tokens ?? null,
      motivoParada: data.stop_reason ?? null,
    },
  };
}
