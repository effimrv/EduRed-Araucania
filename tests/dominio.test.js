import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MemoryStorage, Repositorio } from '../js/core/repository.js';
import { Almacen, ColaSincronizacion } from '../js/core/sync.js';
import { PERMISOS, puede, estudiantesVisibles, PermisoDenegadoError, MATRIZ_ROLES } from '../js/core/rbac.js';
import { iniciarSesion, CredencialesInvalidasError } from '../js/core/auth.js';
import { Resultado, Recurso, ValidationError, Usuario } from '../js/domain/models.js';
import { Descargas } from '../js/core/descargas.js';
import { esc } from '../js/ui/componentes.js';
import { construirPayloadIA, validarRespuestaIA } from '../js/domain/ia.js';
import { construirPayloadPlanes, validarRespuestaPlanes } from '../js/domain/planes.js';
import { periodoActual, PERIODO_RESPALDO } from '../js/domain/periodo.js';
import * as Acceso from '../js/domain/servicios.js';
import { sesionVencida, MINUTOS_INACTIVIDAD } from '../js/core/sesion.js';
import { evaluarReglas, ultimasNotas } from '../js/domain/rules.js';
import { construirInforme, aCSV, promedio, porcentajeAsistencia, filtrarInforme, resumenInforme } from '../js/domain/reports.js';
import * as S from '../js/domain/servicios.js';
import { construirDatosDemo, cargarDemo } from '../js/data/seed.js';
import { MANUALES } from '../js/domain/manuales.js';
import { VISTAS } from '../js/ui/vistas.js';

async function crearAlmacen(estaEnLinea = () => true) {
  const almacen = Almacen.crear({
    storage: new MemoryStorage(),
    servidorStorage: new MemoryStorage(),
    cola: new ColaSincronizacion(new MemoryStorage()),
    estaEnLinea,
  });
  await cargarDemo(almacen);
  return almacen;
}

const usuarioDe = (almacen, id) => almacen.buscar('usuarios', id);

test('validaciones de entidades', () => {
  assert.throws(() => new Resultado({ nota: 7.5 }), ValidationError);
  assert.throws(() => new Recurso({ titulo: 'x', tipo: 'pdf' }), ValidationError);
  assert.throws(() => new Usuario({ nombre: 'Ana', correo: 'sin-arroba', rol: 'estudiante' }), ValidationError);
  assert.throws(() => new Usuario({ nombre: 'Ana', correo: 'a@b.cl', rol: 'profesor' }), ValidationError);
});

test('RBAC: matriz por rol', () => {
  const estudiante = { rol: 'estudiante', activo: true };
  const docente = { rol: 'docente', activo: true };
  const apoderado = { rol: 'apoderado', activo: true };
  assert.equal(puede(estudiante, PERMISOS.BIBLIOTECA_APROBAR), false);
  assert.equal(puede(docente, PERMISOS.BIBLIOTECA_APROBAR), true);
  assert.equal(puede(apoderado, PERMISOS.TUTORIAS_INSCRIBIRSE), false);
  assert.equal(puede({ rol: 'docente', activo: false }, PERMISOS.BIBLIOTECA_VER), false);
});

test('alcance de datos: cada rol ve solo lo que le corresponde', async () => {
  const almacen = await crearAlmacen();
  const datos = await construirDatosDemo();
  const estudiantes = datos.usuarios.filter((u) => u.rol === 'estudiante');
  const ids = (lista) => lista.map((e) => e.id).sort();
  const nombres = (u) => estudiantesVisibles(u, almacen).map((e) => e.id).sort();
  const urbanos = estudiantes.filter((e) => e.establecimientoId === 'est-urbano');
  const delCurso = (cursos) => estudiantes.filter((e) => e.cursoIds.some((c) => cursos.includes(c)));
  const rurales = estudiantes.filter((e) => e.establecimientoId === 'est-rural');

  assert.deepEqual(nombres(usuarioDe(almacen, 'usr-est-ana')), ['usr-est-ana']);
  assert.deepEqual(nombres(usuarioDe(almacen, 'usr-apoderada-ana')), ['usr-est-ana']);
  assert.deepEqual(nombres(usuarioDe(almacen, 'usr-docente')), ids(delCurso(['cur-4a', 'cur-4b'])));
  assert.deepEqual(nombres(usuarioDe(almacen, 'usr-directiva')), ids(urbanos));
  assert.deepEqual(nombres(usuarioDe(almacen, 'usr-docente-rural')), ids(rurales));
  assert.ok(nombres(usuarioDe(almacen, 'usr-docente')).length > 50, 'un docente tiene muchos estudiantes a cargo');
});

test('autenticación: contraseña correcta, incorrecta y correo desconocido', async () => {
  const almacen = await crearAlmacen();
  const u = await iniciarSesion(almacen, 'DOCENTE@edured.cl', 'demo1234');
  assert.equal(u.id, 'usr-docente');
  await assert.rejects(iniciarSesion(almacen, 'docente@edured.cl', 'mala'), CredencialesInvalidasError);
  await assert.rejects(iniciarSesion(almacen, 'nadie@edured.cl', 'demo1234'), CredencialesInvalidasError);
  assert.equal(u.toPublico().passwordHash, undefined);
});

test('biblioteca: el autor no aprueba su propio recurso', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const propuesto = S.proponerRecurso(docente, almacen, {
    titulo: 'Cuento ilustrado', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len', contenido: 'Texto de prueba.',
  });
  assert.equal(propuesto.estado, 'pendiente');
  assert.throws(() => S.aprobarRecurso(docente, almacen, propuesto.id), PermisoDenegadoError);

  const otro = usuarioDe(almacen, 'usr-docente-rural');
  const aprobado = S.aprobarRecurso(otro, almacen, propuesto.id);
  assert.equal(aprobado.estado, 'aprobado');
  assert.equal(aprobado.aprobadoPor, 'usr-docente-rural');
});

test('tutorías: inscripción con cupos y asistencia solo del docente a cargo', async () => {
  const almacen = await crearAlmacen();
  const camila = usuarioDe(almacen, 'usr-est-camila');
  // Camila es de 4° B; la tutoría tut-1 es de 4° A.
  assert.throws(() => S.inscribirse(camila, almacen, 'tut-1'), PermisoDenegadoError);

  const ana = usuarioDe(almacen, 'usr-est-ana');
  assert.throws(() => S.inscribirse(ana, almacen, 'tut-1'), ValidationError); // ya inscrita

  const docente = usuarioDe(almacen, 'usr-docente');
  assert.equal(S.registrarAsistencia(docente, almacen, 'tut-1', [{ estudianteId: 'usr-est-ana', presente: true }]), 1);
  assert.throws(
    () => S.registrarAsistencia(usuarioDe(almacen, 'usr-docente-rural'), almacen, 'tut-1', []),
    PermisoDenegadoError,
  );
  assert.throws(
    () => S.registrarAsistencia(docente, almacen, 'tut-1', [{ estudianteId: 'usr-est-valentina', presente: true }]),
    ValidationError,
  );
});

test('reglas: solo reglas aprobadas por docente generan recomendaciones', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');

  const generadas = S.generarRecomendaciones(docente, almacen, benjamin.id);
  // Benjamín: lenguaje 4,8 (sobre umbral), matemática 3,4 (bajo) → una recomendación.
  assert.equal(generadas.length, 1);
  assert.equal(generadas[0].reglaId, 'reg-2');
  // Segunda evaluación no duplica.
  assert.equal(S.generarRecomendaciones(docente, almacen, benjamin.id).length, 0);
});

test('motor de reglas: usa la última nota por asignatura y omite reglas no vigentes', () => {
  const resultados = [
    { estudianteId: 'e1', asignaturaId: 'a1', periodo: '2026-1', nota: 3.0 },
    { estudianteId: 'e1', asignaturaId: 'a1', periodo: '2026-2', nota: 5.0 },
  ];
  assert.equal(ultimasNotas(resultados, 'e1').get('a1').nota, 5.0);

  const reglas = [
    { id: 'r1', asignaturaId: 'a1', umbral: 4.0, recursoId: 'x', estaVigente: () => true },
    { id: 'r2', asignaturaId: 'a1', umbral: 6.0, recursoId: 'y', estaVigente: () => false },
  ];
  const nuevas = evaluarReglas({ estudiante: { id: 'e1' }, reglas, resultados });
  assert.equal(nuevas.length, 0);
});

test('informes: cada rol recibe solo sus filas y el CSV escapa comas', async () => {
  const almacen = await crearAlmacen();
  const apoderada = usuarioDe(almacen, 'usr-apoderada-ana');
  const filas = construirInforme(apoderada, almacen);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].estudiante, 'Ana Quilodrán');
  // El promedio se calcula sobre todas las asignaturas de la estudiante.
  const notasAna = almacen.filtrar('resultados', (r) => r.estudianteId === 'usr-est-ana').map((r) => r.nota);
  assert.ok(notasAna.length >= 9, 'Ana tiene notas en todas las asignaturas');
  const esperado = Math.round((notasAna.reduce((a, b) => a + b, 0) / notasAna.length) * 10) / 10;
  assert.equal(filas[0].promedio, esperado);

  const csv = aCSV([{ estudiante: 'Pérez, Ana', curso: '4° A', promedio: 5, asistencia: 100, recomendacionesSugeridas: 0 }]);
  assert.match(csv, /"Pérez, Ana"/);

  assert.equal(promedio([]), null);
  assert.equal(porcentajeAsistencia([{ presente: true }, { presente: false }]), 50);
});

test('offline: las escrituras se encolan y se sincronizan al volver la red', async () => {
  let conectado = false;
  const almacen = await crearAlmacen(() => conectado);
  const docente = usuarioDe(almacen, 'usr-docente');
  S.proponerRecurso(docente, almacen, { titulo: 'Recurso sin red', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len', contenido: 'Texto de prueba.' });

  assert.equal(almacen.cola.cantidad(), 1);
  assert.equal(almacen.servidor.filtrar('recursos', (r) => r.titulo === 'Recurso sin red').length, 0);

  conectado = true;
  assert.equal(almacen.sincronizar(), 1);
  assert.equal(almacen.servidor.filtrar('recursos', (r) => r.titulo === 'Recurso sin red').length, 1);
  assert.equal(almacen.cola.cantidad(), 0);
  // Sincronizar dos veces no duplica.
  almacen.sincronizar();
  assert.equal(almacen.servidor.filtrar('recursos', (r) => r.titulo === 'Recurso sin red').length, 1);
});

test('datos demo: todas las cuentas son válidas y el repositorio persiste', async () => {
  const datos = await construirDatosDemo();
  const estudiantes = datos.usuarios.filter((u) => u.rol === 'estudiante');
  assert.ok(estudiantes.length >= 60, 'hay un curso completo de estudiantes');
  assert.equal(datos.usuarios.filter((u) => u.rol !== "estudiante").length, 5);
  const repo = new Repositorio(new MemoryStorage());
  repo.reemplazarTodo('recursos', datos.recursos);
  assert.equal(repo.todos('recursos').length, datos.recursos.length);
});

test('biblioteca: un docente puede rechazar un recurso ajeno, nunca el propio', async () => {
  const almacen = await crearAlmacen();
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const urbano = usuarioDe(almacen, 'usr-docente');
  // rec-4 fue propuesto por el docente rural y está pendiente.
  assert.throws(() => S.rechazarRecurso(rural, almacen, 'rec-4', 'Motivo suficiente.'), PermisoDenegadoError);
  assert.equal(S.rechazarRecurso(urbano, almacen, 'rec-4', 'Falta fuente bibliográfica.').estado, 'rechazado');
  // Un recurso rechazado ya no se puede aprobar.
  assert.throws(() => S.aprobarRecurso(urbano, almacen, 'rec-4'), ValidationError);
});

test('tutorías: el estudiante cancela su inscripción antes del inicio, no después', async () => {
  const almacen = await crearAlmacen();
  const ana = usuarioDe(almacen, 'usr-est-ana');
  S.cancelarInscripcion(ana, almacen, 'tut-1');
  assert.equal(almacen.filtrar('inscripciones', (i) => i.tutoriaId === 'tut-1' && i.estudianteId === ana.id).length, 0);
  assert.throws(() => S.cancelarInscripcion(ana, almacen, 'tut-1'), ValidationError); // ya no está inscrita

  // Una tutoría que ya comenzó no admite cancelaciones.
  almacen.actualizar('tutorias', 'tut-1', { inicio: new Date(Date.now() - 60_000).toISOString() });
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  assert.throws(() => S.cancelarInscripcion(benjamin, almacen, 'tut-1'), ValidationError);
});

test('tutorías: el docente solo programa para sus cursos', async () => {
  const almacen = await crearAlmacen();
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  assert.throws(
    () => S.crearTutoria(rural, almacen, { titulo: 'Test', asignaturaId: 'asg-mat', cursoId: 'cur-4a', inicio: new Date().toISOString(), cupos: 5 }),
    PermisoDenegadoError,
  );
});

test('reglas: deben sugerir un recurso aprobado, se pueden activar y desactivar', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  assert.throws(
    () => S.guardarRegla(docente, almacen, { nombre: 'Regla', asignaturaId: 'asg-cie', umbral: 4, recursoId: 'rec-4' }),
    ValidationError, // rec-4 sigue pendiente
  );
  assert.throws(
    () => S.guardarRegla(docente, almacen, { nombre: 'Regla', asignaturaId: 'asg-cie', umbral: 0, recursoId: 'rec-1' }),
    ValidationError,
  );

  const regla = S.alternarRegla(docente, almacen, 'reg-1');
  assert.equal(regla.activa, false);
  assert.equal(almacen.buscar('reglas', 'reg-1').estaVigente(), false);
  assert.equal(S.alternarRegla(docente, almacen, 'reg-1').activa, true);
});

test('recomendaciones: solo se generan con permiso de reglas y se gestionan dentro del alcance', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const ana = usuarioDe(almacen, 'usr-est-ana');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');

  assert.throws(() => S.generarRecomendaciones(ana, almacen, ana.id), PermisoDenegadoError);

  const [rec] = S.generarRecomendaciones(docente, almacen, benjamin.id);
  assert.throws(() => S.marcarRecomendacion(rural, almacen, rec.id, 'vista'), PermisoDenegadoError);
  assert.equal(S.marcarRecomendacion(docente, almacen, rec.id, 'vista').estado, 'vista');
  assert.throws(() => S.marcarRecomendacion(ana, almacen, rec.id, 'vista'), PermisoDenegadoError);
});

test('offline: cancelar una inscripción sin red llega al servidor al sincronizar', async () => {
  let conectado = false;
  const almacen = await crearAlmacen(() => conectado);
  S.cancelarInscripcion(usuarioDe(almacen, 'usr-est-ana'), almacen, 'tut-1');
  assert.equal(almacen.servidor.filtrar('inscripciones', (i) => i.id === 'ins-1').length, 1);

  conectado = true;
  almacen.sincronizar();
  assert.equal(almacen.servidor.filtrar('inscripciones', (i) => i.id === 'ins-1').length, 0);
});

test('informes: el CSV tiene la misma cabecera con o sin filas', () => {
  assert.equal(aCSV([]), aCSV([]).split('\n')[0] + '\n');
  const conFilas = aCSV([{ estudiante: 'Ana', curso: '4° A', promedio: null, asistencia: 80, recomendacionesSugeridas: 1 }]);
  assert.equal(conFilas.split('\n')[0], aCSV([]).trim());
  assert.match(conFilas, /Ana,4° A,,80,1/);
});

test('sesión: vence tras el tiempo de inactividad', () => {
  const ahora = Date.now();
  assert.equal(sesionVencida(null, ahora), true);
  assert.equal(sesionVencida(ahora - 1000, ahora), false);
  assert.equal(sesionVencida(ahora - (MINUTOS_INACTIVIDAD * 60_000 + 1), ahora), true);
});

test('recursos: necesitan contenido o enlace https', () => {
  const base = { titulo: 'Guía', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len' };
  assert.throws(() => new Recurso(base), ValidationError);
  assert.throws(() => new Recurso({ ...base, enlace: 'http://ejemplo.cl' }), ValidationError);
  assert.throws(() => new Recurso({ ...base, enlace: 'javascript:alert(1)' }), ValidationError);
  assert.doesNotThrow(() => new Recurso({ ...base, contenido: 'Lee el texto.' }));
  assert.doesNotThrow(() => new Recurso({ ...base, enlace: 'https://ejemplo.cl/guia' }));
});

test('sin conexión: el equipo guarda recursos hasta su límite y permite quitarlos', () => {
  const storage = new MemoryStorage();
  const descargas = new Descargas(storage, 100);
  descargas.agregar({ id: 'r1', titulo: 'A', tipo: 'guia', tamanoKb: 60, contenido: 'x', estado: 'aprobado' });
  descargas.agregar({ id: 'r1', titulo: 'A', tipo: 'guia', tamanoKb: 60, contenido: 'x', estado: 'aprobado' }); // no duplica
  assert.equal(descargas.listar().length, 1);
  assert.throws(
    () => descargas.agregar({ id: 'r2', titulo: 'B', tipo: 'video', tamanoKb: 60, contenido: 'y', estado: 'aprobado' }),
    ValidationError,
  );
  descargas.quitar('r1');
  assert.equal(descargas.kbUsados(), 0);
});

test('correcciones: el docente corrige dentro de su alcance y queda el historial', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const ana = usuarioDe(almacen, 'usr-est-ana');
  const resultado = almacen.filtrar('resultados', (r) => r.estudianteId === ana.id && r.asignaturaId === 'asg-mat')[0];

  assert.throws(() => S.corregirResultado(rural, almacen, { resultadoId: resultado.id, nota: 6, motivo: 'Error' }), PermisoDenegadoError);
  assert.throws(() => S.corregirResultado(docente, almacen, { resultadoId: resultado.id, nota: 5.2, motivo: 'Igual' }), ValidationError);
  assert.throws(() => S.corregirResultado(docente, almacen, { resultadoId: resultado.id, nota: 6, motivo: '  ' }), ValidationError);
  assert.throws(() => S.corregirResultado(docente, almacen, { resultadoId: resultado.id, nota: 9, motivo: 'Fuera de rango' }), ValidationError);
  assert.equal(almacen.buscar('resultados', resultado.id).nota, 5.2); // ninguna de las anteriores cambió la nota

  S.corregirResultado(docente, almacen, { resultadoId: resultado.id, nota: 6.0, motivo: 'Error de digitación' });
  assert.equal(almacen.buscar('resultados', resultado.id).nota, 6.0);
  const historial = S.listarCorrecciones(docente, almacen);
  assert.equal(historial.length, 1);
  assert.equal(historial[0].notaAnterior, 5.2);
  assert.equal(historial[0].notaNueva, 6.0);
  assert.equal(historial[0].motivo, 'Error de digitación');

  assert.throws(() => S.listarCorrecciones(ana, almacen), PermisoDenegadoError);
  assert.equal(S.listarCorrecciones(usuarioDe(almacen, 'usr-directiva'), almacen).length, 1);
});

test('seguridad: el texto del usuario se escapa al mostrarlo en HTML', () => {
  const malicioso = '<img src=x onerror="alert(1)">';
  const html = esc(malicioso);
  assert.equal(html.includes('<img'), false);
  assert.equal(html, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});

test('seguridad: el CSV neutraliza fórmulas al inicio de una celda', () => {
  const csv = aCSV([{ estudiante: '=HYPERLINK("http://x")', curso: '+1', promedio: 5, asistencia: 80, recomendacionesSugeridas: 0 }]);
  const fila = csv.split('\n')[1];
  assert.ok(fila.startsWith('"\'=HYPERLINK'), fila);
  assert.ok(fila.includes(',\'+1,'), fila);
});

test('cuenta: cambiar contraseña exige la actual, longitud mínima y confirmación', async () => {
  const almacen = await crearAlmacen();
  const ana = usuarioDe(almacen, 'usr-est-ana');
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'mal', nueva: 'nueva1234', confirmacion: 'nueva1234' }), ValidationError);
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'corta', confirmacion: 'corta' }), ValidationError);
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'nueva1234', confirmacion: 'otra1234' }), ValidationError);
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'demo1234', confirmacion: 'demo1234' }), ValidationError);

  await S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'nueva1234', confirmacion: 'nueva1234' });
  await assert.rejects(iniciarSesion(almacen, 'ana@edured.cl', 'demo1234'), CredencialesInvalidasError);
  assert.equal((await iniciarSesion(almacen, 'ana@edured.cl', 'nueva1234')).id, 'usr-est-ana');
  // La contraseña nunca queda en claro en el almacenamiento.
  assert.equal(almacen.buscar('usuarios', 'usr-est-ana').passwordHash.includes('nueva1234'), false);
});

test('informes: el resumen y los filtros usan el mismo criterio de riesgo', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const filas = construirInforme(directiva, almacen);
  const r = resumenInforme(filas);
  assert.equal(r.estudiantes, filas.length);
  assert.equal(filtrarInforme(filas, { alerta: 'riesgo' }).length, r.enRiesgo);
  assert.equal(filtrarInforme(filas, { alerta: 'asistencia' }).length, r.asistenciaBaja);
  assert.ok(filtrarInforme(filas, { curso: '4° B' }).every((f) => f.curso === '4° B'));
  assert.equal(filtrarInforme(filas).length, filas.length);
});

// ---------- Sugerencias de IA (cliente falso: no hay red ni tokens en las pruebas) ----------

const clienteQue = (sugerencias) => async () => ({ sugerencias });
const clienteCaido = async () => { throw new Error('El servicio de IA no responde.'); };

test('IA: las sugerencias quedan pendientes y no se ven en el estudiante', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  const res = await S.solicitarSugerenciasIA(docente, almacen, { cursoId: 'cur-4a' },
    clienteQue([{ estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Matemática bajo 4,0: practicar multiplicación.' }]));

  assert.equal(res.estado, 'ok');
  assert.equal(res.creadas, 1);
  const rec = almacen.filtrar('recomendaciones', (r) => r.estudianteId === benjamin.id && r.origen === 'ia')[0];
  assert.equal(rec.estado, 'pendiente_revision');
  // El estudiante no puede tocarla ni verla como aprobada.
  assert.throws(() => S.marcarRecomendacion(benjamin, almacen, rec.id, 'vista'), PermisoDenegadoError);
});

test('IA: un docente aprueba una sugerencia y solo entonces queda visible', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.solicitarSugerenciasIA(docente, almacen, {},
    clienteQue([{ estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Practicar.' }]));
  const rec = almacen.filtrar('recomendaciones', (r) => r.origen === 'ia')[0];

  const aprobada = S.revisarSugerenciaIA(docente, almacen, rec.id, 'aprobar');
  assert.equal(aprobada.estado, 'sugerida');
  assert.equal(aprobada.revisadaPor, 'usr-docente');
  assert.throws(() => S.revisarSugerenciaIA(docente, almacen, rec.id, 'descartar'), ValidationError); // ya revisada
});

test('IA: un docente puede descartar una sugerencia', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.solicitarSugerenciasIA(docente, almacen, {},
    clienteQue([{ estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Practicar.' }]));
  const rec = almacen.filtrar('recomendaciones', (r) => r.origen === 'ia')[0];
  assert.equal(S.revisarSugerenciaIA(docente, almacen, rec.id, 'descartar').estado, 'descartada');
});

test('IA: la IA nunca aprueba nada por sí sola', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.solicitarSugerenciasIA(docente, almacen, {},
    clienteQue([{ estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Practicar.', estado: 'sugerida' }]));
  const recs = almacen.filtrar('recomendaciones', (r) => r.origen === 'ia');
  assert.equal(recs.length, 1);
  assert.equal(recs[0].estado, 'pendiente_revision'); // el campo "estado" de la respuesta se ignora
});

test('IA: el docente no revisa sugerencias de estudiantes fuera de su alcance', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.solicitarSugerenciasIA(docente, almacen, {},
    clienteQue([{ estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Practicar.' }]));
  const rec = almacen.filtrar('recomendaciones', (r) => r.origen === 'ia')[0];
  assert.throws(() => S.revisarSugerenciaIA(rural, almacen, rec.id, 'aprobar'), PermisoDenegadoError);
  // Ni siquiera puede pedir sugerencias para un curso que no es suyo.
  await assert.rejects(S.solicitarSugerenciasIA(rural, almacen, { cursoId: 'cur-4a' }, clienteQue([])), ValidationError);
});

test('IA: si el servicio falla, se usan las reglas aprobadas y el resultado lo dice', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const res = await S.solicitarSugerenciasIA(docente, almacen, { cursoId: 'cur-4a' }, clienteCaido);
  assert.equal(res.estado, 'respaldo');
  assert.match(res.motivo, /no responde/);
  assert.ok(res.reglas >= 1, 'se generan recomendaciones por reglas');
  assert.equal(almacen.filtrar('recomendaciones', (r) => r.origen === 'ia').length, 0);
});

test('IA: recursos o estudiantes inventados por la respuesta se descartan', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  const res = await S.solicitarSugerenciasIA(docente, almacen, {}, clienteQue([
    { estudianteId: benjamin.id, recursoId: 'rec-inventado', motivo: 'Esto no existe.' },
    { estudianteId: 'usr-fantasma', recursoId: 'rec-3', motivo: 'Tampoco.' },
    { estudianteId: benjamin.id, recursoId: 'rec-3', motivo: '' },
    { estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Válida.' },
    { estudianteId: benjamin.id, recursoId: 'rec-3', motivo: 'Duplicada.' },
  ]));
  assert.equal(res.creadas, 1);
  assert.equal(res.descartadas, 4);
});

test('IA: el payload hacia el servicio no contiene nombres ni datos de contacto', async () => {
  const almacen = await crearAlmacen();
  const datos = construirPayloadIA({
    estudiantes: almacen.todos('usuarios').filter((u) => u.rol === 'estudiante'),
    resultados: almacen.todos('resultados'),
    recursos: almacen.todos('recursos'),
  });
  const texto = JSON.stringify(datos);
  assert.equal(texto.includes('Benjamín'), false);
  assert.equal(texto.includes('@edured.cl'), false);
  assert.equal(texto.includes('4° A'), false);
  assert.ok(datos.estudiantes.every((e) => Object.keys(e).join() === 'id,notas'), 'solo id y notas');
  assert.ok(datos.recursos.every((r) => Object.keys(r).join() === 'id,asignaturaId,tipo'), 'solo campos necesarios');
});

test('IA: validarRespuestaIA acepta solo lo que cumple las reglas', () => {
  const r = validarRespuestaIA({ sugerencias: [{ estudianteId: 'a', recursoId: 'x', motivo: 'ok' }] },
    { estudiantesPermitidos: new Set(['a']), recursosPermitidos: new Set(['x']) });
  assert.equal(r.validas.length, 1);
  assert.deepEqual(validarRespuestaIA(null, { estudiantesPermitidos: new Set(), recursosPermitidos: new Set() }).validas, []);
});

// ---------- Planes de mejora con IA (cliente falso) ----------

const planFalso = (estudianteId, extra = {}) => ({
  estudianteId,
  pasos: [{ asignaturaId: 'asg-mat', titulo: 'Repasar multiplicación', descripcion: 'Practica la tabla del 3 y del 4.', recursoId: 'rec-3', ...extra }],
});
const clientePlanes = (planes) => async () => ({ planes });

test('planes: la IA crea borradores que la estudiante no ve', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  const res = await S.generarPlanesIA(docente, almacen, { cursoId: 'cur-4a' }, clientePlanes([planFalso(benjamin.id)]));
  assert.equal(res.estado, 'ok');
  assert.equal(res.creados, 1);
  const plan = almacen.todos('planes')[0];
  assert.equal(plan.estado, 'borrador');
  assert.equal(S.planesDeEstudiante(benjamin, almacen).length, 0, 'un borrador no llega a la estudiante');
});

test('planes: solo un docente aprueba; al aprobar, la estudiante lo ve', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.generarPlanesIA(docente, almacen, {}, clientePlanes([planFalso(benjamin.id)]));
  const plan = almacen.todos('planes')[0];

  assert.throws(() => S.revisarPlan(usuarioDe(almacen, 'usr-est-ana'), almacen, plan.id, 'aprobar'), PermisoDenegadoError);
  const aprobado = S.revisarPlan(docente, almacen, plan.id, 'aprobar');
  assert.equal(aprobado.estado, 'aprobado');
  assert.equal(S.planesDeEstudiante(benjamin, almacen).length, 1);
  assert.throws(() => S.revisarPlan(docente, almacen, plan.id, 'descartar'), ValidationError); // ya revisado
});

test('planes: un docente puede descartar un borrador y la estudiante no lo ve', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.generarPlanesIA(docente, almacen, {}, clientePlanes([planFalso(benjamin.id)]));
  const plan = almacen.todos('planes')[0];
  assert.equal(S.revisarPlan(docente, almacen, plan.id, 'descartar').estado, 'descartado');
  assert.equal(S.planesDeEstudiante(benjamin, almacen).length, 0);
});

test('planes: la IA no aprueba nada por sí sola ni elige estados', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.generarPlanesIA(docente, almacen, {}, clientePlanes([{ ...planFalso(benjamin.id), estado: 'aprobado', aprobadoPor: 'ia' }]));
  assert.equal(almacen.todos('planes')[0].estado, 'borrador');
});

test('planes: pasos inventados, de asignaturas sin apoyo o con recurso inexistente se descartan', () => {
  const validos = validarRespuestaPlanes({ planes: [
    { estudianteId: 'e1', pasos: [
      { asignaturaId: 'asg-mat', titulo: 'Bien', descripcion: 'Un paso correcto.', recursoId: 'rec-3' },
      { asignaturaId: 'asg-his', titulo: 'Sin apoyo', descripcion: 'Asignatura sin nota baja.', recursoId: null },
      { asignaturaId: 'asg-mat', titulo: 'Recurso raro', descripcion: 'Recurso que no existe.', recursoId: 'rec-x' },
      { asignaturaId: 'asg-mat', titulo: 'Vacío', descripcion: '', recursoId: null },
    ] },
    { estudianteId: 'otra', pasos: [{ asignaturaId: 'asg-mat', titulo: 'Ajena', descripcion: 'De otra estudiante.', recursoId: null }] },
  ] }, {
    estudiantesPermitidos: new Set(['e1']),
    asignaturasPermitidas: new Map([['e1', new Set(['asg-mat'])]]),
    recursosPermitidos: new Set(['rec-3']),
  });
  assert.equal(validos.planes.length, 1);
  assert.equal(validos.planes[0].pasos.length, 1);
  assert.equal(validos.planes[0].pasos[0].titulo, 'Bien');
  assert.equal(validos.descartados, 1);
});

test('planes: como máximo un plan nuevo por estudiante cada siete días', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await S.generarPlanesIA(docente, almacen, {}, clientePlanes([planFalso(benjamin.id)]));
  const segunda = await S.generarPlanesIA(docente, almacen, {}, clientePlanes([planFalso(benjamin.id)]));
  assert.equal(segunda.omitidos >= 1, true);
  assert.equal(almacen.todos('planes').filter((p) => p.estudianteId === benjamin.id).length, 1);
});

test('planes: si la IA no responde, no hay borradores y se avisa', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const res = await S.generarPlanesIA(docente, almacen, {}, async () => { throw new Error('sin respuesta'); });
  assert.equal(res.estado, 'respaldo');
  assert.equal(almacen.todos('planes').length, 0);
});

test('planes: el docente solo genera y revisa dentro de su alcance; la apoderada no ve planes', async () => {
  const almacen = await crearAlmacen();
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const docente = usuarioDe(almacen, 'usr-docente');
  const benjamin = usuarioDe(almacen, 'usr-est-benjamin');
  await assert.rejects(S.generarPlanesIA(rural, almacen, { cursoId: 'cur-4a' }, clientePlanes([])), ValidationError);
  await S.generarPlanesIA(docente, almacen, {}, clientePlanes([planFalso(benjamin.id)]));
  const plan = almacen.todos('planes')[0];
  assert.throws(() => S.revisarPlan(rural, almacen, plan.id, 'aprobar'), PermisoDenegadoError);
  S.revisarPlan(docente, almacen, plan.id, 'aprobar');
  assert.equal(S.planesDeEstudiante(usuarioDe(almacen, 'usr-apoderada-ana'), almacen).length, 0);
});

test('planes: el payload hacia la IA no contiene nombres y solo las asignaturas bajo 4,0', async () => {
  const almacen = await crearAlmacen();
  const datos = construirPayloadPlanes({
    estudiantes: almacen.todos('usuarios').filter((u) => u.rol === 'estudiante'),
    resultados: almacen.todos('resultados'),
    recursos: almacen.todos('recursos'),
  });
  const texto = JSON.stringify(datos);
  assert.equal(texto.includes('Benjamín'), false);
  assert.equal(texto.includes('@edured.cl'), false);
  assert.ok(datos.estudiantes.every((e) => e.notas.every((n) => n.nota < 4)), 'solo notas bajo 4,0');
});

test('reglas: una recomendación descartada no impide proponerla de nuevo', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const ana = usuarioDe(almacen, 'usr-est-ana');
  const [primera] = S.generarRecomendaciones(docente, almacen, ana.id);
  assert.equal(S.generarRecomendaciones(docente, almacen, ana.id).length, 0, 'mientras esté vigente, no se repite');
  S.marcarRecomendacion(ana, almacen, primera.id, 'descartada');
  const nueva = S.generarRecomendaciones(docente, almacen, ana.id);
  assert.equal(nueva.length, 1, 'tras descartarla, el docente puede proponerla otra vez');
});

test('rechazo: exige un motivo y lo deja registrado para quien propuso el recurso', async () => {
  const almacen = await crearAlmacen();
  const rural = usuarioDe(almacen, 'usr-docente-rural');
  const urbano = usuarioDe(almacen, 'usr-docente');
  // rec-4 fue propuesto por la docente rural: ella no puede rechazarlo.
  assert.throws(() => S.rechazarRecurso(rural, almacen, 'rec-4', 'Motivo suficiente.'), PermisoDenegadoError);
  assert.throws(() => S.rechazarRecurso(urbano, almacen, 'rec-4', ''), ValidationError);
  assert.throws(() => S.rechazarRecurso(urbano, almacen, 'rec-4', 'corto'), ValidationError);
  assert.equal(almacen.buscar('recursos', 'rec-4').estado, 'pendiente', 'sin motivo nada cambia');

  const rechazado = S.rechazarRecurso(urbano, almacen, 'rec-4', '  El contenido no indica fuentes.  ');
  assert.equal(rechazado.estado, 'rechazado');
  assert.equal(rechazado.motivoRechazo, 'El contenido no indica fuentes.');
  assert.equal(rechazado.aprobadoPor, 'usr-docente');
});

test('rechazo: un recurso rechazado sin motivo no se puede guardar', () => {
  assert.throws(() => new Recurso({
    titulo: 'Guía', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len',
    contenido: 'Texto', estado: 'rechazado', motivoRechazo: '',
  }), ValidationError);
});

test('planes: los estudiantes se envían por lotes para que cada respuesta quepa en el límite', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const alcance = estudiantesVisibles(docente, almacen).filter((e) => e.cursoIds.includes('cur-4a'));
  const elegibles = construirPayloadPlanes({
    estudiantes: alcance, resultados: almacen.todos('resultados'), recursos: almacen.todos('recursos'),
  }).estudiantes.length;
  assert.ok(elegibles > 5, 'el curso tiene más de un lote de estudiantes con apoyo');

  const tamanos = [];
  const cliente = async ({ estudiantes }) => { tamanos.push(estudiantes.length); return { planes: [] }; };
  const res = await S.generarPlanesIA(docente, almacen, { cursoId: 'cur-4a' }, cliente);
  assert.equal(res.estado, 'ok');
  assert.ok(tamanos.every((n) => n <= 5), 'ningún lote supera 5 estudiantes');
  assert.equal(tamanos.reduce((a, b) => a + b, 0), elegibles, 'cada estudiante elegible entra en un lote');
  assert.equal(tamanos.length, Math.ceil(elegibles / 5));
});

test('periodo: el periodo activo sale de las notas y los planes anteriores siguen visibles', async () => {
  assert.equal(periodoActual([{ periodo: '2026-1' }, { periodo: '2026-2' }, { periodo: '2025-2' }]), '2026-2');
  assert.equal(periodoActual([]), PERIODO_RESPALDO);

  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const ana = usuarioDe(almacen, 'usr-est-ana');
  // Un plan aprobado de un periodo anterior no debe desaparecer cuando cambia el periodo activo.
  almacen.insertar('planes', {
    estudianteId: ana.id, periodo: '2025-2', origen: 'ia', estado: 'aprobado',
    pasos: [{ asignaturaId: 'asg-len', titulo: 'Repasa', descripcion: 'Lee cada día.', recursoId: null }],
  });
  almacen.insertar('resultados', { estudianteId: ana.id, asignaturaId: 'asg-len', periodo: '2027-1', nota: 5 });
  assert.equal(periodoActual(almacen.todos('resultados')), '2027-1');
  assert.equal(S.planesDeEstudiante(ana, almacen).length, 1);
  assert.equal(S.planesDeEstudiante(ana, almacen)[0].periodo, '2025-2');
});

test('reglas: una regla sin aprobación no se puede activar ni desactivar', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  // reg-3 (Ciencias) nunca fue aprobada.
  assert.throws(() => S.alternarRegla(docente, almacen, 'reg-3'), ValidationError);
  assert.equal(almacen.buscar('reglas', 'reg-3').activa, true, 'sin cambios');
  // Una regla aprobada sí se puede desactivar.
  assert.equal(S.alternarRegla(docente, almacen, 'reg-1').activa, false);
});

// ---------- Administración de usuarios (tarea 3.6.2) ----------

const datosEstudiante = (extra = {}) => ({
  nombre: 'Lucía Pérez', correo: 'lucia.perez@edured.cl', rol: 'estudiante', cursoIds: ['cur-4a'], ...extra,
});

test('usuarios: el directivo crea una cuenta con contraseña temporal que debe cambiar al ingresar', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const { usuario, passwordTemporal } = await S.crearUsuario(directiva, almacen, datosEstudiante());
  assert.equal(usuario.establecimientoId, 'est-urbano');
  assert.equal(usuario.debeCambiarPassword, true);
  assert.equal(usuario.activo, true);
  assert.equal(passwordTemporal.length, 10);
  assert.match(passwordTemporal, /[a-z]/);
  assert.match(passwordTemporal, /\d/);
  // La contraseña temporal sirve para ingresar una vez; la guardada nunca es la temporal en claro.
  assert.equal((await iniciarSesion(almacen, 'lucia.perez@edured.cl', passwordTemporal)).id, usuario.id);
  assert.notEqual(usuario.passwordHash, passwordTemporal);
});

test('usuarios: docentes y estudiantes no pueden crear cuentas', async () => {
  const almacen = await crearAlmacen();
  await assert.rejects(S.crearUsuario(usuarioDe(almacen, 'usr-docente'), almacen, datosEstudiante()), PermisoDenegadoError);
  await assert.rejects(S.crearUsuario(usuarioDe(almacen, 'usr-est-ana'), almacen, datosEstudiante()), PermisoDenegadoError);
  assert.equal(almacen.filtrar('usuarios', (u) => u.correo === 'lucia.perez@edured.cl').length, 0);
});

test('usuarios: correo único (sin importar mayúsculas), correo válido y rol válido en el servicio', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ correo: 'ANA@edured.cl' })), ValidationError);
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ correo: 'sin-arroba' })), ValidationError);
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ rol: 'profesor' })), ValidationError);
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ nombre: '   ' })), ValidationError);
});

test('usuarios: un estudiante solo se vincula a un curso de su propio establecimiento', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  // cur-4r es de la escuela rural: la directiva urbana no puede matricular ahí.
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ cursoIds: ['cur-4r'] })), ValidationError);
  await assert.rejects(S.crearUsuario(directiva, almacen, datosEstudiante({ cursoIds: [] })), ValidationError);
});

test('usuarios: un apoderado puede tener varios apoderados y solo se vincula con estudiantes de su establecimiento', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const padre = await S.crearUsuario(directiva, almacen, {
    nombre: 'Jorge Quilodrán', correo: 'jorge.quilodran@edured.cl', rol: 'apoderado', estudianteIds: ['usr-est-ana'],
  });
  const apoderados = almacen.filtrar('usuarios', (u) => u.rol === 'apoderado' && u.estudianteIds.includes('usr-est-ana'));
  assert.equal(apoderados.length, 2, 'madre y padre vinculados a la misma estudiante');
  assert.deepEqual(estudiantesVisibles(padre.usuario, almacen).map((e) => e.id), ['usr-est-ana']);
  await assert.rejects(
    S.crearUsuario(directiva, almacen, { nombre: 'X', correo: 'x@edured.cl', rol: 'apoderado', estudianteIds: ['usr-est-valentina'] }),
    ValidationError,
  );
});

test('usuarios: el docente edita nombre y correo solo de estudiantes de sus cursos', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const editada = S.editarUsuario(docente, almacen, 'usr-est-ana', { nombre: 'Ana María Quilodrán' });
  assert.equal(editada.nombre, 'Ana María Quilodrán');
  // Valentina es de la escuela rural: fuera del alcance del docente urbano.
  assert.throws(() => S.editarUsuario(docente, almacen, 'usr-est-valentina', { nombre: 'X' }), PermisoDenegadoError);
  // El docente no edita a otros docentes ni a apoderados.
  assert.throws(() => S.editarUsuario(docente, almacen, 'usr-docente-rural', { nombre: 'X' }), PermisoDenegadoError);
  assert.throws(() => S.editarUsuario(docente, almacen, 'usr-apoderada-ana', { nombre: 'X' }), PermisoDenegadoError);
});

test('usuarios: el docente no cambia cursos, roles ni vínculos; solo el directivo', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  assert.throws(() => S.editarUsuario(docente, almacen, 'usr-est-ana', { cursoIds: ['cur-4b'] }), PermisoDenegadoError);
  assert.throws(() => S.editarUsuario(docente, almacen, 'usr-est-ana', { rol: 'docente' }), PermisoDenegadoError);
  assert.equal(almacen.buscar('usuarios', 'usr-est-ana').cursoIds[0], 'cur-4a', 'sin cambios');
  // El directivo sí puede cambiar el curso.
  const directiva = usuarioDe(almacen, 'usr-directiva');
  assert.deepEqual(S.editarUsuario(directiva, almacen, 'usr-est-ana', { cursoIds: ['cur-4b'] }).cursoIds, ['cur-4b']);
});

test('usuarios: editar valida correo único y nombre no vacío', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  assert.throws(() => S.editarUsuario(directiva, almacen, 'usr-est-ana', { correo: 'benjamin@edured.cl' }), ValidationError);
  assert.throws(() => S.editarUsuario(directiva, almacen, 'usr-est-ana', { nombre: '  ' }), ValidationError);
  // Mantener su propio correo no es un duplicado.
  assert.equal(S.editarUsuario(directiva, almacen, 'usr-est-ana', { correo: 'ana@edured.cl' }).correo, 'ana@edured.cl');
});

test('usuarios: el directivo da de baja solo de su establecimiento; la cuenta no entra y sus datos se conservan', async () => {
  const almacen = await crearAlmacen();
  const docente = usuarioDe(almacen, 'usr-docente');
  const directiva = usuarioDe(almacen, 'usr-directiva');
  assert.throws(() => S.darDeBajaUsuario(docente, almacen, 'usr-est-ana'), PermisoDenegadoError);
  assert.throws(() => S.darDeBajaUsuario(directiva, almacen, 'usr-docente-rural'), PermisoDenegadoError);
  assert.throws(() => S.darDeBajaUsuario(directiva, almacen, 'usr-directiva'), ValidationError, 'no a sí misma');

  const notasAntes = almacen.filtrar('resultados', (r) => r.estudianteId === 'usr-est-ana').length;
  assert.equal(S.darDeBajaUsuario(directiva, almacen, 'usr-est-ana').activo, false);
  await assert.rejects(iniciarSesion(almacen, 'ana@edured.cl', 'demo1234'), CredencialesInvalidasError);
  assert.equal(almacen.filtrar('resultados', (r) => r.estudianteId === 'usr-est-ana').length, notasAntes, 'las notas se conservan');
  assert.throws(() => S.darDeBajaUsuario(directiva, almacen, 'usr-est-ana'), ValidationError, 'no se da de baja dos veces');
});

test('usuarios: la contraseña temporal se cambia y el cambio obligatorio se cierra', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const { usuario, passwordTemporal } = await S.crearUsuario(directiva, almacen, datosEstudiante());
  const cuenta = almacen.buscar('usuarios', usuario.id);
  await S.cambiarPassword(cuenta, almacen, { actual: passwordTemporal, nueva: 'nueva2026', confirmacion: 'nueva2026' });
  const despues = almacen.buscar('usuarios', usuario.id);
  assert.equal(despues.debeCambiarPassword, false);
  assert.equal((await iniciarSesion(almacen, 'lucia.perez@edured.cl', 'nueva2026')).id, usuario.id);
});

test('usuarios: la contraseña nueva debe ser fuerte y no contener la parte inicial del correo', async () => {
  const almacen = await crearAlmacen();
  const ana = usuarioDe(almacen, 'usr-est-ana');
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'solodeletras', confirmacion: 'solodeletras' }), ValidationError);
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'corta1', confirmacion: 'corta1' }), ValidationError);
  await assert.rejects(S.cambiarPassword(ana, almacen, { actual: 'demo1234', nueva: 'ana202601', confirmacion: 'ana202601' }), ValidationError);
});

// ---------- Recuperación de contraseña (tarea 3.6.1) ----------

test('recuperación: solo el directivo genera el código, de una cuenta de su establecimiento', async () => {
  const almacen = await crearAlmacen();
  await assert.rejects(S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-docente'), almacen, 'usr-est-ana'), PermisoDenegadoError);
  await assert.rejects(S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-est-ana'), almacen, 'usr-est-ana'), PermisoDenegadoError);
  await assert.rejects(S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-directiva'), almacen, 'usr-est-valentina'), PermisoDenegadoError);

  const { codigo, expiraEn } = await S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-directiva'), almacen, 'usr-est-ana');
  assert.match(codigo, /^\d{6}$/);
  assert.ok(Date.parse(expiraEn) - Date.now() > 14 * 60 * 1000 && Date.parse(expiraEn) - Date.now() <= 15 * 60 * 1000);
  // El código no se guarda en claro.
  assert.equal(JSON.stringify(almacen.todos('codigosRecuperacion')).includes(codigo), false);
});

test('recuperación: con el código correcto la contraseña cambia y el código queda usado', async () => {
  const almacen = await crearAlmacen();
  const { codigo } = await S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-directiva'), almacen, 'usr-est-ana');
  await S.restablecerPassword(almacen, { correo: 'ANA@edured.cl', codigo, nueva: 'nuevaClave2026', confirmacion: 'nuevaClave2026' });
  assert.equal((await iniciarSesion(almacen, 'ana@edured.cl', 'nuevaClave2026')).id, 'usr-est-ana');
  await assert.rejects(iniciarSesion(almacen, 'ana@edured.cl', 'demo1234'), CredencialesInvalidasError);
  // Un código usado no sirve otra vez.
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo, nueva: 'otraClave2026', confirmacion: 'otraClave2026' }),
    ValidationError,
  );
});

test('recuperación: un código vencido no sirve', async () => {
  const almacen = await crearAlmacen();
  const hace16 = Date.now() - 16 * 60 * 1000;
  const { codigo } = await S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-directiva'), almacen, 'usr-est-ana', { ahora: hace16 });
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo, nueva: 'nuevaClave2026', confirmacion: 'nuevaClave2026' }),
    /venció/,
  );
  assert.equal((await iniciarSesion(almacen, 'ana@edured.cl', 'demo1234')).id, 'usr-est-ana', 'la contraseña no cambió');
});

test('recuperación: una contraseña débil se rechaza y no gasta el código', async () => {
  const almacen = await crearAlmacen();
  const { codigo } = await S.generarCodigoRecuperacion(usuarioDe(almacen, 'usr-directiva'), almacen, 'usr-est-ana');
  const intento = (nueva) => S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo, nueva, confirmacion: nueva });
  await assert.rejects(intento('solodeletras'), ValidationError);
  await assert.rejects(intento('corta1'), ValidationError);
  await assert.rejects(intento('ana202601'), ValidationError, 'no puede contener la parte inicial del correo');
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo, nueva: 'buena2026', confirmacion: 'otra2026' }),
    ValidationError,
  );
  // Después de los intentos débiles, el código sigue sirviendo con una contraseña buena.
  await S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo, nueva: 'buena2026', confirmacion: 'buena2026' });
  assert.equal((await iniciarSesion(almacen, 'ana@edured.cl', 'buena2026')).id, 'usr-est-ana');
});

test('recuperación: un código nuevo invalida el anterior; cinco intentos fallidos bloquean el código', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const primero = (await S.generarCodigoRecuperacion(directiva, almacen, 'usr-est-ana')).codigo;
  const segundo = (await S.generarCodigoRecuperacion(directiva, almacen, 'usr-est-ana')).codigo;
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo: primero, nueva: 'nuevaClave2026', confirmacion: 'nuevaClave2026' }),
    ValidationError,
  );
  const erroneo = segundo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(
      S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo: erroneo, nueva: 'nuevaClave2026', confirmacion: 'nuevaClave2026' }),
      ValidationError,
    );
  }
  // Tras cinco intentos fallidos, ni siquiera el código correcto sirve.
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo: segundo, nueva: 'nuevaClave2026', confirmacion: 'nuevaClave2026' }),
    ValidationError,
  );
});

test('recuperación: el mensaje es el mismo si el correo no existe, y una cuenta de baja no se recupera', async () => {
  const almacen = await crearAlmacen();
  const directiva = usuarioDe(almacen, 'usr-directiva');
  const sinCuenta = await S.restablecerPassword(almacen, { correo: 'nadie@edured.cl', codigo: '123456', nueva: 'nuevaClave1', confirmacion: 'nuevaClave1' }).catch((e) => e.message);
  const codigoMalo = await S.restablecerPassword(almacen, { correo: 'ana@edured.cl', codigo: '123456', nueva: 'nuevaClave1', confirmacion: 'nuevaClave1' }).catch((e) => e.message);
  assert.equal(sinCuenta, codigoMalo, 'no revela si el correo existe');

  const { codigo } = await S.generarCodigoRecuperacion(directiva, almacen, 'usr-est-benjamin');
  S.darDeBajaUsuario(directiva, almacen, 'usr-est-benjamin');
  await assert.rejects(
    S.restablecerPassword(almacen, { correo: 'benjamin@edured.cl', codigo, nueva: 'nuevaClave1', confirmacion: 'nuevaClave1' }),
    ValidationError,
  );
});

// ---------- Límite de intentos en el ingreso ----------

const MIN = 60 * 1000;

test('ingreso: cinco fallos seguidos bloquean la cuenta; la clave correcta tampoco entra hasta que pase el tiempo', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA; i += 1) {
    await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }), CredencialesInvalidasError);
  }
  await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora: ahora + MIN }), Acceso.BloqueoLoginError);
  await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora: ahora + 14 * MIN }), Acceso.BloqueoLoginError);
});

test('ingreso: la cuenta se desbloquea al vencer el tiempo', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA; i += 1) {
    await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }), CredencialesInvalidasError);
  }
  const usuario = await Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora: ahora + Acceso.BLOQUEO_CUENTA_MINUTOS * MIN + 1 });
  assert.equal(usuario.id, 'usr-est-ana');
});

test('ingreso: un ingreso correcto reinicia el contador de fallos', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA - 1; i += 1) {
    await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }), CredencialesInvalidasError);
  }
  await Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora });
  // Cuatro fallos más no bloquean: el contador empezó de cero.
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA - 1; i += 1) {
    await assert.rejects(Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }), CredencialesInvalidasError);
  }
  assert.equal((await Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora })).id, 'usr-est-ana');
});

test('ingreso: veinte fallos en quince minutos bloquean el equipo para cualquier cuenta', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_EQUIPO; i += 1) {
    // Una cuenta distinta en cada intento: ninguna llega a su propio límite.
    await assert.rejects(Acceso.ingresar(almacen, `intruso${i}@edured.cl`, 'clave-mala', { ahora }), CredencialesInvalidasError);
  }
  await assert.rejects(Acceso.ingresar(almacen, 'benjamin@edured.cl', 'demo1234', { ahora }), Acceso.BloqueoLoginError);
  await assert.rejects(Acceso.ingresar(almacen, 'docente@edured.cl', 'demo1234', { ahora: ahora + 14 * MIN }), Acceso.BloqueoLoginError);
  assert.equal((await Acceso.ingresar(almacen, 'docente@edured.cl', 'demo1234', { ahora: ahora + Acceso.BLOQUEO_EQUIPO_MINUTOS * MIN + 1 })).id, 'usr-docente');
});

test('ingreso: los fallos que pasan de la ventana de quince minutos no cuentan para el equipo', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_EQUIPO - 1; i += 1) {
    await assert.rejects(Acceso.ingresar(almacen, `intruso${i}@edured.cl`, 'clave-mala', { ahora }), CredencialesInvalidasError);
  }
  // Un fallo más, dieciséis minutos después: los anteriores ya no cuentan.
  await assert.rejects(Acceso.ingresar(almacen, 'intruso-final@edured.cl', 'clave-mala', { ahora: ahora + 16 * MIN }), CredencialesInvalidasError);
  assert.equal((await Acceso.ingresar(almacen, 'ana@edured.cl', 'demo1234', { ahora: ahora + 16 * MIN })).id, 'usr-est-ana');
});

test('ingreso: la cuenta inexistente y la contraseña incorrecta reciben el mismo mensaje y no revelan intentos restantes', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  const inexistente = await Acceso.ingresar(almacen, 'nadie@edured.cl', 'x', { ahora }).catch((e) => e.message);
  const incorrecta = await Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }).catch((e) => e.message);
  assert.equal(inexistente, incorrecta);
  assert.equal(incorrecta, 'Correo o contraseña incorrectos.');
  await Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }).catch(() => {});
  const tercera = await Acceso.ingresar(almacen, 'ana@edured.cl', 'mala-clave', { ahora }).catch((e) => e.message);
  assert.equal(tercera, incorrecta, 'no dice cuántos intentos quedan');
});

test('ingreso: el bloqueo de cuenta inexistente tiene el mismo mensaje que el de una cuenta real', async () => {
  const almacen = await crearAlmacen();
  const ahora = Date.now();
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA; i += 1) {
    await Acceso.ingresar(almacen, 'nadie@edured.cl', 'x', { ahora }).catch(() => {});
  }
  const bloqueoInexistente = await Acceso.ingresar(almacen, 'nadie@edured.cl', 'x', { ahora }).catch((e) => e.message);
  for (let i = 0; i < Acceso.MAX_INTENTOS_CUENTA; i += 1) {
    await Acceso.ingresar(almacen, 'ana@edured.cl', 'x', { ahora }).catch(() => {});
  }
  const bloqueoReal = await Acceso.ingresar(almacen, 'ana@edured.cl', 'x', { ahora }).catch((e) => e.message);
  assert.equal(bloqueoInexistente, Acceso.MENSAJE_BLOQUEO_LOGIN);
  assert.equal(bloqueoReal, Acceso.MENSAJE_BLOQUEO_LOGIN);
});

test('ingreso: los límites están en constantes exportadas', () => {
  assert.equal(Acceso.MAX_INTENTOS_CUENTA, 5);
  assert.equal(Acceso.BLOQUEO_CUENTA_MINUTOS, 15);
  assert.equal(Acceso.MAX_INTENTOS_EQUIPO, 20);
  assert.equal(Acceso.VENTANA_EQUIPO_MINUTOS, 15);
  assert.equal(Acceso.BLOQUEO_EQUIPO_MINUTOS, 15);
});

// ---------- Manuales por rol (línea base 5.1) ----------

test('manuales: cada rol tiene su manual y solo nombra pantallas que ese rol puede abrir', () => {
  const roles = ['estudiante', 'apoderado', 'docente', 'directivo'];
  roles.forEach((rol) => {
    const manual = MANUALES[rol];
    assert.ok(manual, `hay manual para ${rol}`);
    const permisosRol = MATRIZ_ROLES[rol];
    manual.pantallas.forEach((clave) => {
      const vista = VISTAS[clave];
      assert.ok(vista, `la pantalla ${clave} existe`);
      assert.ok(vista.permisos.length === 0 || vista.permisos.some((p) => permisosRol.includes(p)), `${rol} puede abrir ${clave}`);
    });
    manual.acciones.forEach((accion) => {
      assert.ok(manual.pantallas.includes(accion.pantalla), `${rol}: la acción usa una pantalla del manual`);
      accion.permisos.forEach((permiso) => {
        assert.ok(permisosRol.includes(permiso), `${rol} no tiene el permiso ${permiso} que su manual describe`);
      });
    });
  });
});

test('manuales: el manual del estudiante no describe acciones de docentes ni del directivo', () => {
  const texto = MANUALES.estudiante.acciones.map((a) => a.texto).join(' ');
  ['Proponer', 'Aprobar', 'Programar', 'Registrar una nota', 'Generar', 'Descargar en CSV del establecimiento', 'Usuarios']
    .forEach((palabra) => assert.equal(texto.includes(palabra), false, `no aparece "${palabra}"`));
});

test('manuales: ningún manual de apoderado menciona recomendaciones ni tutorías, que su rol no tiene en el menú', () => {
  const texto = MANUALES.apoderado.acciones.map((a) => a.texto).join(' ');
  assert.equal(MANUALES.apoderado.pantallas.includes('recomendaciones'), false);
  assert.equal(MANUALES.apoderado.pantallas.includes('tutorias'), false);
  assert.equal(/inscrib|tutoría|recomendaci/i.test(texto), false);
});
