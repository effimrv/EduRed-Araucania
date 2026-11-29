// Casos de uso de la plataforma. Cada función verifica el permiso (y el alcance) antes de tocar datos.

import { ESTADO_RECOMENDACION } from './estados.js';
import { exigir, estudiantesVisibles, PERMISOS, PermisoDenegadoError, puede } from '../core/rbac.js';
import { derivarHash, generarSalt } from '../core/auth.js';
import { ValidationError } from './models.js';
import { periodoActual } from './periodo.js';
import { evaluarReglas } from './rules.js';
import {
  construirPayloadIA, validarRespuestaIA, ESTADO_PENDIENTE, ORIGEN_IA,
} from './ia.js';
import {
  construirPayloadPlanes, validarRespuestaPlanes, DIAS_ENTRE_PLANES, ESTUDIANTES_POR_LOTE,
  ESTADO_BORRADOR, ESTADO_APROBADO, ESTADO_DESCARTADO,
} from './planes.js';

// ---------- Cuenta ----------

export const LARGO_MINIMO_PASSWORD = 8;

// Cualquier usuario activo cambia su propia contraseña; nunca se guarda en claro.
export async function cambiarPassword(usuario, almacen, { actual, nueva, confirmacion }) {
  const cuenta = almacen.buscar('usuarios', usuario.id);
  if (!cuenta) throw new ValidationError('Usuario no encontrado.');
  if ((await derivarHash(actual, cuenta.salt)) !== cuenta.passwordHash) {
    throw new ValidationError('La contraseña actual no es correcta.');
  }
  if (nueva !== confirmacion) throw new ValidationError('La nueva contraseña no coincide con la confirmación.');
  if (nueva.length < LARGO_MINIMO_PASSWORD) {
    throw new ValidationError(`La nueva contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`);
  }
  if (nueva === actual) throw new ValidationError('La nueva contraseña debe ser distinta de la actual.');
  const salt = await generarSalt();
  const passwordHash = await derivarHash(nueva, salt);
  return almacen.actualizar('usuarios', usuario.id, { salt, passwordHash });
}

// ---------- Biblioteca de recursos ----------

export function proponerRecurso(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.BIBLIOTECA_PROPONER);
  return almacen.insertar('recursos', { ...datos, creadoPor: usuario.id, estado: 'pendiente' });
}

// Aprueba o rechaza un recurso pendiente. Nadie revisa un recurso propio.
function revisarRecurso(usuario, almacen, recursoId, nuevoEstado) {
  exigir(usuario, PERMISOS.BIBLIOTECA_APROBAR);
  const recurso = almacen.buscar('recursos', recursoId);
  if (!recurso) throw new ValidationError('Recurso no encontrado.');
  if (recurso.estado !== 'pendiente') throw new ValidationError('Solo se revisan recursos pendientes.');
  if (recurso.creadoPor === usuario.id) throw new PermisoDenegadoError('Nadie revisa su propio recurso.');
  return almacen.actualizar('recursos', recursoId, { estado: nuevoEstado, aprobadoPor: usuario.id });
}

export const aprobarRecurso = (usuario, almacen, recursoId) => revisarRecurso(usuario, almacen, recursoId, 'aprobado');

export const LARGO_MINIMO_MOTIVO_RECHAZO = 10;

// El rechazo exige un motivo: quien propuso el recurso debe saber por qué.
export function rechazarRecurso(usuario, almacen, recursoId, motivo) {
  exigir(usuario, PERMISOS.BIBLIOTECA_APROBAR);
  const texto = String(motivo ?? '').trim();
  if (texto.length < LARGO_MINIMO_MOTIVO_RECHAZO) {
    throw new ValidationError(`Escribe el motivo del rechazo (al menos ${LARGO_MINIMO_MOTIVO_RECHAZO} caracteres).`);
  }
  const recurso = almacen.buscar('recursos', recursoId);
  if (!recurso) throw new ValidationError('Recurso no encontrado.');
  if (recurso.estado !== 'pendiente') throw new ValidationError('Solo se revisan recursos pendientes.');
  if (recurso.creadoPor === usuario.id) throw new PermisoDenegadoError('Nadie revisa su propio recurso.');
  return almacen.actualizar('recursos', recursoId, { estado: 'rechazado', aprobadoPor: usuario.id, motivoRechazo: texto });
}

// ---------- Tutorías y asistencia ----------

export function crearTutoria(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.TUTORIAS_GESTIONAR);
  if (!usuario.cursoIds.includes(datos.cursoId)) {
    throw new PermisoDenegadoError('Solo puedes programar tutorías para tus cursos.');
  }
  return almacen.insertar('tutorias', {
    ...datos,
    docenteId: usuario.id,
    establecimientoId: usuario.establecimientoId,
  });
}

export function inscribirse(usuario, almacen, tutoriaId) {
  exigir(usuario, PERMISOS.TUTORIAS_INSCRIBIRSE);
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (!tutoria) throw new ValidationError('Tutoría no encontrada.');
  if (!usuario.cursoIds.includes(tutoria.cursoId)) {
    throw new PermisoDenegadoError('La tutoría es para otro curso.');
  }
  const inscritos = almacen.filtrar('inscripciones', (i) => i.tutoriaId === tutoriaId);
  if (inscritos.some((i) => i.estudianteId === usuario.id)) throw new ValidationError('Ya estás inscrito.');
  if (inscritos.length >= tutoria.cupos) throw new ValidationError('No quedan cupos.');
  return almacen.insertar('inscripciones', { tutoriaId, estudianteId: usuario.id });
}

export function cancelarInscripcion(usuario, almacen, tutoriaId) {
  exigir(usuario, PERMISOS.TUTORIAS_INSCRIBIRSE);
  const inscripcion = almacen.filtrar(
    'inscripciones',
    (i) => i.tutoriaId === tutoriaId && i.estudianteId === usuario.id,
  )[0];
  if (!inscripcion) throw new ValidationError('No estás inscrito en esta tutoría.');
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (tutoria && Date.parse(tutoria.inicio) <= Date.now()) {
    throw new ValidationError('La tutoría ya comenzó: ya no se puede cancelar la inscripción.');
  }
  almacen.eliminar('inscripciones', inscripcion.id);
  return inscripcion;
}

export function registrarAsistencia(usuario, almacen, tutoriaId, marcas) {
  exigir(usuario, PERMISOS.ASISTENCIA_REGISTRAR);
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (!tutoria) throw new ValidationError('Tutoría no encontrada.');
  if (tutoria.docenteId !== usuario.id) throw new PermisoDenegadoError('Solo el docente de la tutoría registra asistencia.');

  const inscritos = new Set(
    almacen.filtrar('inscripciones', (i) => i.tutoriaId === tutoriaId).map((i) => i.estudianteId),
  );
  marcas.forEach(({ estudianteId, presente }) => {
    if (!inscritos.has(estudianteId)) throw new ValidationError('Hay un estudiante que no está inscrito.');
    const previa = almacen.filtrar(
      'asistencias',
      (a) => a.tutoriaId === tutoriaId && a.estudianteId === estudianteId,
    )[0];
    if (previa) {
      almacen.actualizar('asistencias', previa.id, { presente: Boolean(presente) });
    } else {
      almacen.insertar('asistencias', { tutoriaId, estudianteId, presente: Boolean(presente) });
    }
  });
  return marcas.length;
}

// ---------- Seguimiento académico ----------

export function registrarResultado(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.SEGUIMIENTO_CURSO);
  const visibles = estudiantesVisibles(usuario, almacen).map((e) => e.id);
  if (!visibles.includes(datos.estudianteId)) throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');
  return almacen.insertar('resultados', datos);
}

// Corrige una nota existente. Cada corrección queda en el historial con su motivo.
export function corregirResultado(usuario, almacen, { resultadoId, nota, motivo }) {
  exigir(usuario, PERMISOS.SEGUIMIENTO_CURSO);
  const resultado = almacen.buscar('resultados', resultadoId);
  if (!resultado) throw new ValidationError('Nota no encontrada.');
  const visibles = estudiantesVisibles(usuario, almacen).map((e) => e.id);
  if (!visibles.includes(resultado.estudianteId)) throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');
  if (!String(motivo ?? '').trim()) throw new ValidationError('Indica el motivo de la corrección.');

  const notaNueva = Number(nota);
  const actualizado = almacen.actualizar('resultados', resultadoId, { nota: notaNueva });
  almacen.insertar('historialNotas', {
    resultadoId,
    estudianteId: resultado.estudianteId,
    asignaturaId: resultado.asignaturaId,
    periodo: resultado.periodo,
    notaAnterior: resultado.nota,
    notaNueva: actualizado.nota,
    motivo: String(motivo).trim(),
    corregidoPor: usuario.id,
  });
  return actualizado;
}

// Historial de correcciones de los estudiantes que el rol puede ver.
export function listarCorrecciones(usuario, almacen) {
  if (!puede(usuario, PERMISOS.SEGUIMIENTO_CURSO) && !puede(usuario, PERMISOS.SEGUIMIENTO_ESTABLECIMIENTO)) {
    throw new PermisoDenegadoError('Tu rol no consulta correcciones de notas.');
  }
  const visibles = new Set(estudiantesVisibles(usuario, almacen).map((e) => e.id));
  return almacen.filtrar('historialNotas', (h) => visibles.has(h.estudianteId))
    .sort((a, b) => (a.creadoEn < b.creadoEn ? 1 : -1));
}

// ---------- Reglas y recomendaciones ----------

export function guardarRegla(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const recurso = almacen.buscar('recursos', datos.recursoId);
  if (!recurso || recurso.estado !== 'aprobado') {
    throw new ValidationError('La regla debe sugerir un recurso aprobado.');
  }
  return almacen.insertar('reglas', { ...datos, aprobadaPor: usuario.id, activa: true });
}

export function alternarRegla(usuario, almacen, reglaId) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const regla = almacen.buscar('reglas', reglaId);
  if (!regla) throw new ValidationError('Regla no encontrada.');
  // Una regla sin aprobación de un docente no puede activarse ni desactivarse: nunca genera recomendaciones.
  if (!regla.aprobadaPor) throw new ValidationError('Esta regla aún no fue aprobada por un docente.');
  return almacen.actualizar('reglas', reglaId, { activa: !regla.activa });
}

export function generarRecomendaciones(usuario, almacen, estudianteId) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const estudiante = almacen.buscar('usuarios', estudianteId);
  if (!estudiante) throw new ValidationError('Estudiante no encontrado.');
  const visibles = estudiantesVisibles(usuario, almacen).map((e) => e.id);
  if (!visibles.includes(estudianteId)) throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');

  const nuevas = evaluarReglas({
    estudiante,
    reglas: almacen.todos('reglas'),
    resultados: almacen.todos('resultados'),
    recomendaciones: almacen.todos('recomendaciones'),
  });
  nuevas.forEach((rec) => almacen.insertar('recomendaciones', rec.toJSON()));
  return nuevas;
}

export function marcarRecomendacion(usuario, almacen, recomendacionId, estado) {
  const rec = almacen.buscar('recomendaciones', recomendacionId);
  if (!rec) throw new ValidationError('Recomendación no encontrada.');
  if (rec.estado === ESTADO_PENDIENTE) throw new PermisoDenegadoError('Esta sugerencia aún no fue aprobada por un docente.');
  // El estudiante gestiona las suyas; el docente, las de sus estudiantes a cargo.
  const esPropia = rec.estudianteId === usuario.id;
  const esDeSuAlcance = puede(usuario, PERMISOS.SEGUIMIENTO_CURSO)
    && estudiantesVisibles(usuario, almacen).some((e) => e.id === rec.estudianteId);
  if (!esPropia && !esDeSuAlcance) {
    throw new PermisoDenegadoError('No puedes modificar esta recomendación.');
  }
  if (![ESTADO_RECOMENDACION.SUGERIDA, ESTADO_RECOMENDACION.VISTA, ESTADO_RECOMENDACION.DESCARTADA].includes(estado)) throw new ValidationError('Estado inválido.');
  return almacen.actualizar('recomendaciones', recomendacionId, { estado });
}

// ---------- Sugerencias de IA ----------
// La IA solo propone. Cada sugerencia queda "pendiente_revision" hasta que un docente de su alcance la aprueba o la descarta.
// Si el servicio de IA falla o no hay conexión, se usan las reglas aprobadas como respaldo.

function alcanceDelDocente(usuario, almacen, cursoId) {
  return estudiantesVisibles(usuario, almacen).filter((e) => !cursoId || e.cursoIds.includes(cursoId));
}

// clienteIA({ usuarioId, estudiantes, recursos }) → { sugerencias: [{ estudianteId, recursoId, motivo }] }
export async function solicitarSugerenciasIA(usuario, almacen, { cursoId = '' } = {}, clienteIA) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const alcance = alcanceDelDocente(usuario, almacen, cursoId);
  if (alcance.length === 0) throw new ValidationError('No hay estudiantes en ese curso dentro de tu alcance.');

  const payload = construirPayloadIA({
    estudiantes: alcance,
    resultados: almacen.todos('resultados'),
    recursos: almacen.todos('recursos'),
  });
  if (payload.estudiantes.length === 0) return { estado: 'sin_necesidad', creadas: 0, descartadas: 0 };

  let respuesta;
  try {
    respuesta = await clienteIA({ usuarioId: usuario.id, ...payload });
  } catch (error) {
    // Respaldo: las reglas aprobadas siguen funcionando sin la IA.
    const reglas = alcance.reduce((n, e) => n + generarRecomendaciones(usuario, almacen, e.id).length, 0);
    return { estado: 'respaldo', motivo: error.message, reglas, creadas: 0, descartadas: 0 };
  }

  const { validas, descartadas } = validarRespuestaIA(respuesta, {
    estudiantesPermitidos: new Set(payload.estudiantes.map((e) => e.id)),
    recursosPermitidos: new Set(payload.recursos.map((r) => r.id)),
  });

  const existentes = almacen.todos('recomendaciones');
  let creadas = 0;
  validas.forEach((s) => {
    const yaExiste = existentes.some((r) => r.estudianteId === s.estudianteId && r.recursoId === s.recursoId && r.estado !== ESTADO_RECOMENDACION.DESCARTADA);
    if (yaExiste) return;
    almacen.insertar('recomendaciones', {
      estudianteId: s.estudianteId, recursoId: s.recursoId, motivo: s.motivo,
      origen: ORIGEN_IA, estado: ESTADO_PENDIENTE,
    });
    creadas += 1;
  });
  return { estado: 'ok', creadas, descartadas: descartadas + (validas.length - creadas) };
}

// Un docente aprueba (pasa a "sugerida", visible para el estudiante) o descarta una sugerencia de IA.
export function revisarSugerenciaIA(usuario, almacen, recomendacionId, decision) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const rec = almacen.buscar('recomendaciones', recomendacionId);
  if (!rec || rec.origen !== ORIGEN_IA) throw new ValidationError('Sugerencia no encontrada.');
  if (rec.estado !== ESTADO_PENDIENTE) throw new ValidationError('La sugerencia ya fue revisada.');
  if (!alcanceDelDocente(usuario, almacen).some((e) => e.id === rec.estudianteId)) {
    throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');
  }
  if (!['aprobar', 'descartar'].includes(decision)) throw new ValidationError('Decisión inválida.');
  const estado = decision === 'aprobar' ? ESTADO_RECOMENDACION.SUGERIDA : ESTADO_RECOMENDACION.DESCARTADA;
  return almacen.actualizar('recomendaciones', recomendacionId, { estado, revisadaPor: usuario.id });
}

// ---------- Planes de mejora con IA ----------
// Un plan nace como borrador. Solo un docente de su alcance lo aprueba: recién entonces la estudiante lo ve.

// clienteIA({ usuarioId, estudiantes, recursos }) → { planes: [{ estudianteId, pasos: [...] }] }
export async function generarPlanesIA(usuario, almacen, { cursoId = '' } = {}, clienteIA) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const alcance = alcanceDelDocente(usuario, almacen, cursoId);
  if (alcance.length === 0) throw new ValidationError('No hay estudiantes en ese curso dentro de tu alcance.');

  // Frecuencia: como máximo un plan nuevo por estudiante cada DIAS_ENTRE_PLANES días.
  const ahora = Date.now();
  const limite = DIAS_ENTRE_PLANES * 24 * 60 * 60 * 1000;
  const recientes = new Set(almacen.todos('planes')
    .filter((p) => ahora - Date.parse(p.creadoEn) < limite)
    .map((p) => p.estudianteId));
  const elegibles = alcance.filter((e) => !recientes.has(e.id));
  const omitidos = alcance.length - elegibles.length;

  const payload = construirPayloadPlanes({
    estudiantes: elegibles,
    resultados: almacen.todos('resultados'),
    recursos: almacen.todos('recursos'),
  });
  if (payload.estudiantes.length === 0) return { estado: 'sin_necesidad', creados: 0, omitidos, descartados: 0 };

  // Se envían por lotes: una sola respuesta con muchos planes se corta por el límite de tokens.
  const lotes = [];
  for (let i = 0; i < payload.estudiantes.length; i += ESTUDIANTES_POR_LOTE) {
    lotes.push(payload.estudiantes.slice(i, i + ESTUDIANTES_POR_LOTE));
  }
  let creados = 0;
  let descartados = 0;
  let fallidos = 0;
  let motivo = '';
  for (const lote of lotes) {
    let respuesta;
    try {
      respuesta = await clienteIA({ usuarioId: usuario.id, estudiantes: lote, recursos: payload.recursos });
    } catch (error) {
      fallidos += 1;
      motivo = error.message;
      continue;
    }
    const resultado = validarRespuestaPlanes(respuesta, {
      estudiantesPermitidos: new Set(lote.map((e) => e.id)),
      asignaturasPermitidas: new Map(lote.map((e) => [e.id, new Set(e.notas.map((n) => n.asignaturaId))])),
      recursosPermitidos: new Set(payload.recursos.map((r) => r.id)),
    });
    descartados += resultado.descartados;
    resultado.planes.forEach((plan) => {
      almacen.insertar('planes', {
        estudianteId: plan.estudianteId, periodo: periodoActual(almacen.todos('resultados')), origen: 'ia', estado: ESTADO_BORRADOR, pasos: plan.pasos,
      });
      creados += 1;
    });
  }
  // Si ningún lote respondió, no hay borradores: las recomendaciones por reglas siguen disponibles.
  if (fallidos === lotes.length) return { estado: 'respaldo', motivo, creados: 0, omitidos, descartados: 0 };
  return { estado: 'ok', creados, omitidos, descartados, fallidos };
}

export function revisarPlan(usuario, almacen, planId, decision) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const plan = almacen.buscar('planes', planId);
  if (!plan) throw new ValidationError('Plan no encontrado.');
  if (plan.estado !== ESTADO_BORRADOR) throw new ValidationError('El plan ya fue revisado.');
  if (!alcanceDelDocente(usuario, almacen).some((e) => e.id === plan.estudianteId)) {
    throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');
  }
  if (!['aprobar', 'descartar'].includes(decision)) throw new ValidationError('Decisión inválida.');
  const estado = decision === 'aprobar' ? ESTADO_APROBADO : ESTADO_DESCARTADO;
  return almacen.actualizar('planes', planId, { estado, revisadoPor: usuario.id });
}

// Solo la estudiante ve sus planes, y solo los aprobados. Apoderado y docentes no acceden por esta vía.
export function planesDeEstudiante(usuario, almacen) {
  if (usuario.rol !== 'estudiante') return [];
  return almacen.filtrar('planes', (p) => p.estudianteId === usuario.id && p.estado === ESTADO_APROBADO);
}
