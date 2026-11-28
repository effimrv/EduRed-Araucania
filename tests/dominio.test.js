import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MemoryStorage, Repositorio } from '../js/core/repository.js';
import { Almacen, ColaSincronizacion } from '../js/core/sync.js';
import { PERMISOS, puede, estudiantesVisibles, PermisoDenegadoError } from '../js/core/rbac.js';
import { iniciarSesion, CredencialesInvalidasError } from '../js/core/auth.js';
import { Resultado, Recurso, ValidationError, Usuario } from '../js/domain/models.js';
import { Descargas } from '../js/core/descargas.js';
import { esc } from '../js/ui/componentes.js';
import { sesionVencida, MINUTOS_INACTIVIDAD } from '../js/core/sesion.js';
import { evaluarReglas, ultimasNotas } from '../js/domain/rules.js';
import { construirInforme, aCSV, promedio, porcentajeAsistencia, filtrarInforme, resumenInforme } from '../js/domain/reports.js';
import * as S from '../js/domain/servicios.js';
import { construirDatosDemo, cargarDemo } from '../js/data/seed.js';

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
  assert.equal(filas[0].promedio, 4.4);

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
  assert.throws(() => S.rechazarRecurso(rural, almacen, 'rec-4'), PermisoDenegadoError);
  assert.equal(S.rechazarRecurso(urbano, almacen, 'rec-4').estado, 'rechazado');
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
