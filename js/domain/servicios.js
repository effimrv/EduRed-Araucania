// Casos de uso de la plataforma. Cada función verifica el permiso (y el alcance) antes de tocar datos.

import { exigir, estudiantesVisibles, PERMISOS, PermisoDenegadoError, puede } from '../core/rbac.js';
import { derivarHash, generarSalt } from '../core/auth.js';
import { ValidationError } from './models.js';
import { evaluarReglas } from './rules.js';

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
export const rechazarRecurso = (usuario, almacen, recursoId) => revisarRecurso(usuario, almacen, recursoId, 'rechazado');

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
  // El estudiante gestiona las suyas; el docente, las de sus estudiantes a cargo.
  const esPropia = rec.estudianteId === usuario.id;
  const esDeSuAlcance = puede(usuario, PERMISOS.SEGUIMIENTO_CURSO)
    && estudiantesVisibles(usuario, almacen).some((e) => e.id === rec.estudianteId);
  if (!esPropia && !esDeSuAlcance) {
    throw new PermisoDenegadoError('No puedes modificar esta recomendación.');
  }
  if (!['sugerida', 'vista', 'descartada'].includes(estado)) throw new ValidationError('Estado inválido.');
  return almacen.actualizar('recomendaciones', recomendacionId, { estado });
}
