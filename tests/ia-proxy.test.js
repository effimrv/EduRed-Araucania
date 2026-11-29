import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { seudonimo, anonimizarPayload } from '../scripts/ia/anonimizar.mjs';
import { interpretarRespuesta } from '../scripts/ia/respuesta.mjs';
import { configIA, cargarEnv } from '../scripts/ia/config.mjs';
import { crearManejadorIA } from '../scripts/ia/proxy.mjs';

const SECRETO = 'x'.repeat(40);
const ENV_OK = { ANTHROPIC_API_KEY: 'sk-test', IA_SECRETO_SEUDONIMOS: SECRETO };

const payloadDemo = {
  estudiantes: [{ id: 'usr-est-benjamin', notas: [{ asignaturaId: 'asg-mat', nota: 3.4, periodo: '2026-1' }] }],
  recursos: [{ id: 'rec-3', asignaturaId: 'asg-mat', tipo: 'ejercicio' }],
};

function peticion(cuerpo, { metodo = 'POST', ip = '127.0.0.1' } = {}) {
  const req = Readable.from(cuerpo ? [Buffer.from(cuerpo)] : []);
  req.method = metodo;
  req.socket = { remoteAddress: ip };
  return req;
}

function respuestaFalsa() {
  return {
    codigo: null, cuerpo: null,
    writeHead(c) { this.codigo = c; return this; },
    end(texto) { this.cuerpo = JSON.parse(texto); return this; },
  };
}

test('IA: el seudónimo es estable y no revela el id', () => {
  const a = seudonimo(SECRETO, 'usr-est-benjamin');
  assert.equal(a, seudonimo(SECRETO, 'usr-est-benjamin'));
  assert.notEqual(a, seudonimo(SECRETO, 'usr-est-ana'));
  assert.equal(a.includes('benjamin'), false);
  assert.notEqual(seudonimo('otro-secreto-de-prueba-largo-xxxxxxxxxx', 'usr-est-benjamin'), a);
});

test('IA: lo que sale hacia el modelo no contiene ids ni nombres de estudiantes', () => {
  const { externo, mapa } = anonimizarPayload(payloadDemo, SECRETO);
  const texto = JSON.stringify(externo);
  assert.equal(texto.includes('usr-est'), false);
  assert.equal(texto.includes('Benjamín'), false);
  assert.equal(mapa.get(externo.estudiantes[0].estudiante), 'usr-est-benjamin');
});

test('IA: la respuesta se interpreta aunque venga en bloque de código y descarta lo inventado', () => {
  const { mapa } = anonimizarPayload(payloadDemo, SECRETO);
  const codigo = mapa.keys().next().value;
  const texto = '```json\n' + JSON.stringify({ sugerencias: [
    { estudiante: codigo, recurso: 'rec-3', motivo: 'Practicar multiplicación.' },
    { estudiante: codigo, recurso: 'rec-inventado', motivo: 'No existe.' },
    { estudiante: 'e-desconocido', recurso: 'rec-3', motivo: 'Tampoco.' },
  ] }) + '\n```';
  const r = interpretarRespuesta(texto, { mapa, recursosIds: new Set(['rec-3']) });
  assert.equal(r.formatoValido, true);
  assert.deepEqual(r.sugerencias, [{ estudianteId: 'usr-est-benjamin', recursoId: 'rec-3', motivo: 'Practicar multiplicación.' }]);
  assert.equal(interpretarRespuesta('texto libre sin json', { mapa, recursosIds: new Set() }).formatoValido, false);
});

test('IA: sin clave o sin secreto, el proxy responde 503 y no llama al modelo', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-'));
  const ruta = join(dir, 'auditoria.jsonl');
  let llamadas = 0;
  const manejar = crearManejadorIA({ config: configIA({}), rutaAuditoria: ruta, fetchFn: async () => { llamadas += 1; } });
  const res = respuestaFalsa();
  await manejar(peticion(JSON.stringify({ usuarioId: 'usr-docente', ...payloadDemo })), res, '/api/sugerencias-ia');
  assert.equal(res.codigo, 503);
  assert.match(res.cuerpo.error, /ANTHROPIC_API_KEY/);
  assert.equal(llamadas, 0);
});

test('IA: con configuración, el modelo recibe solo seudónimos y la auditoría no guarda texto', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-'));
  const ruta = join(dir, 'auditoria.jsonl');
  let enviado = null;
  const fetchFalso = async (url, opciones) => {
    enviado = opciones.body;
    const codigo = JSON.parse(opciones.body).messages[0].content.match(/"estudiante":"([^"]+)"/)[1];
    return { ok: true, json: async () => ({
      content: [{ type: 'text', text: JSON.stringify({ sugerencias: [{ estudiante: codigo, recurso: 'rec-3', motivo: 'Practicar multiplicación.' }] }) }],
      usage: { input_tokens: 120, output_tokens: 40 },
    }) };
  };
  const manejar = crearManejadorIA({ config: configIA(ENV_OK), rutaAuditoria: ruta, fetchFn: fetchFalso });
  const res = respuestaFalsa();
  await manejar(peticion(JSON.stringify({ usuarioId: 'usr-docente', ...payloadDemo })), res, '/api/sugerencias-ia');

  assert.equal(res.codigo, 200);
  assert.deepEqual(res.cuerpo.sugerencias, [{ estudianteId: 'usr-est-benjamin', recursoId: 'rec-3', motivo: 'Practicar multiplicación.' }]);
  assert.equal(enviado.includes('usr-est'), false, 'el id interno no sale del servidor');
  const auditoria = readFileSync(ruta, 'utf8');
  assert.match(auditoria, /"estado":"ok"/);
  assert.match(auditoria, /"tokensEntrada":120/);
  assert.equal(auditoria.includes('Practicar'), false, 'no guarda el texto de la sugerencia');
  assert.equal(auditoria.includes('usr-est'), false, 'no guarda ids de estudiantes');
});

test('IA: si el modelo falla, el proxy responde 502 con mensaje de respaldo y audita el error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-'));
  const ruta = join(dir, 'auditoria.jsonl');
  const manejar = crearManejadorIA({ config: configIA(ENV_OK), rutaAuditoria: ruta, fetchFn: async () => ({ ok: false, status: 529 }) });
  const res = respuestaFalsa();
  await manejar(peticion(JSON.stringify({ usuarioId: 'usr-docente', ...payloadDemo })), res, '/api/sugerencias-ia');
  assert.equal(res.codigo, 502);
  assert.match(res.cuerpo.error, /reglas aprobadas/);
  assert.match(readFileSync(ruta, 'utf8'), /api_529/);
});

test('IA: el proxy rechaza peticiones que no vienen de este equipo', async () => {
  const manejar = crearManejadorIA({ config: configIA(ENV_OK), rutaAuditoria: '/dev/null', fetchFn: async () => { throw new Error('no debería llamarse'); } });
  const res = respuestaFalsa();
  await manejar(peticion('{}', { ip: '192.168.1.20' }), res, '/api/sugerencias-ia');
  assert.equal(res.codigo, 403);
});

test('IA: el archivo .env se lee sin pisar variables existentes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'env-'));
  const ruta = join(dir, '.env');
  writeFileSync(ruta, '# comentario\nANTHROPIC_API_KEY="desde-archivo"\nOTRA=1\n');
  const env = { ANTHROPIC_API_KEY: 'desde-entorno' };
  cargarEnv(ruta, env);
  assert.equal(env.ANTHROPIC_API_KEY, 'desde-entorno');
  assert.equal(env.OTRA, '1');
  assert.equal(existsSync(ruta), true);
});

test('IA: una respuesta cortada o sin formato devuelve error (respaldo) y registra el motivo de parada', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-'));
  const ruta = join(dir, 'auditoria.jsonl');
  const cuerpoCortado = {
    content: [{ type: 'text', text: '{"sugerencias":[{"estudiante":"e-' }],
    usage: { input_tokens: 1700, output_tokens: 4000 },
    stop_reason: 'max_tokens',
  };
  const fetchCortado = async () => ({ ok: true, json: async () => cuerpoCortado });
  const manejar = crearManejadorIA({ config: configIA(ENV_OK), rutaAuditoria: ruta, fetchFn: fetchCortado });
  const res = respuestaFalsa();
  await manejar(peticion(JSON.stringify({ usuarioId: 'usr-docente', ...payloadDemo })), res, '/api/sugerencias-ia');
  assert.equal(res.codigo, 502);
  const auditoria = readFileSync(ruta, 'utf8');
  assert.match(auditoria, /"estado":"formato_invalido"/);
  assert.match(auditoria, /"motivoParada":"max_tokens"/);
});

test('planes: el modelo recibe solo seudónimos; la respuesta se valida y la auditoría no guarda texto', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ia-'));
  const ruta = join(dir, 'auditoria.jsonl');
  let enviado = null;
  const fetchPlanes = async (url, opciones) => {
    enviado = opciones.body;
    const codigo = JSON.parse(opciones.body).messages[0].content.match(/"estudiante":"([^"]+)"/)[1];
    const cuerpo = { content: [{ type: 'text', text: JSON.stringify({ planes: [{ estudiante: codigo, pasos: [
      { asignatura: 'asg-mat', titulo: 'Repasa las tablas', descripcion: 'Practica la tabla del 3 cada día.', recurso: 'rec-3' },
      { asignatura: 'asg-his', titulo: 'Sin nota baja', descripcion: 'Paso que no corresponde.', recurso: null },
    ] }] }) }], usage: { input_tokens: 300, output_tokens: 120 }, stop_reason: 'end_turn' };
    return { ok: true, json: async () => cuerpo };
  };
  const manejar = crearManejadorIA({ config: configIA(ENV_OK), rutaAuditoria: ruta, fetchFn: fetchPlanes });
  const res = respuestaFalsa();
  await manejar(peticion(JSON.stringify({ usuarioId: 'usr-docente', ...payloadDemo })), res, '/api/planes-ia');

  assert.equal(res.codigo, 200);
  assert.equal(res.cuerpo.planes.length, 1);
  assert.equal(res.cuerpo.planes[0].estudianteId, 'usr-est-benjamin');
  assert.deepEqual(res.cuerpo.planes[0].pasos.map((p) => p.asignaturaId), ['asg-mat'], 'el paso de otra asignatura se descarta');
  assert.equal(enviado.includes('usr-est'), false, 'el id interno no sale del servidor');
  const auditoria = readFileSync(ruta, 'utf8');
  assert.match(auditoria, /"tipo":"planes"/);
  assert.equal(auditoria.includes('tablas'), false, 'no guarda el texto del plan');
});
