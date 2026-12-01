// Casos de uso de la plataforma. Cada función verifica el permiso (y el alcance) antes de tocar datos.

import { ESTADO_RECOMENDACION } from './estados.js';
import { exigir, estudiantesVisibles, PERMISOS, PermisoDenegadoError, puede } from '../core/rbac.js';
import {
  iniciarSesion, CredencialesInvalidasError, derivarHash, generarSalt, errorFortaleza,
  generarPasswordTemporal, generarCodigo, LARGO_MINIMO_PASSWORD,
} from '../core/auth.js';
import {
  cursosDe, cuentaPorCorreo, establecimientoDe, localizarUsuario, buscarUsuario, todosLosUsuarios,
} from '../core/usuarios.js';
import { ValidationError } from './models.js';
import { periodoActual } from './periodo.js';
import { evaluarReglas, resultadosConPeriodo } from './rules.js';
import {
  construirPayloadIA, validarRespuestaIA, ESTADO_PENDIENTE, ORIGEN_IA,
} from './ia.js';
import {
  construirPayloadPlanes, validarRespuestaPlanes, DIAS_ENTRE_PLANES, ESTUDIANTES_POR_LOTE,
  ESTADO_BORRADOR, ESTADO_APROBADO, ESTADO_DESCARTADO,
} from './planes.js';

// ---------- Cuenta ----------

export { LARGO_MINIMO_PASSWORD };

// Cualquier usuario activo cambia su propia contraseña; nunca se guarda en claro.
export async function cambiarPassword(usuario, almacen, { actual, nueva, confirmacion }) {
  const cuenta = localizarUsuario(almacen, usuario.id);
  if (!cuenta) throw new ValidationError('Usuario no encontrado.');
  if ((await derivarHash(actual, cuenta.usuario.salt)) !== cuenta.usuario.passwordHash) {
    throw new ValidationError('La contraseña actual no es correcta.');
  }
  if (nueva !== confirmacion) throw new ValidationError('La nueva contraseña no coincide con la confirmación.');
  const motivo = errorFortaleza(nueva, cuenta.usuario.correo);
  if (motivo) throw new ValidationError(motivo);
  if (nueva === actual) throw new ValidationError('La nueva contraseña debe ser distinta de la actual.');
  const salt = await generarSalt();
  const passwordHash = await derivarHash(nueva, salt);
  // Cambiar la contraseña también cierra el cambio obligatorio de primer ingreso.
  return almacen.actualizar(cuenta.coleccion, usuario.id, { salt, passwordHash, debeCambiarPassword: false });
}

// ---------- Administración de usuarios ----------
// Altas y bajas: solo el directivo. Docentes editan a sus estudiantes (nombre y correo).
// Todas las validaciones viven aquí, no solo en la interfaz.

const ROLES_VALIDOS = ['estudiante', 'apoderado', 'docente', 'directivo'];
const TABLA_DE_ROL = { estudiante: 'estudiantes', apoderado: 'apoderados', docente: 'docentes', directivo: 'directivos' };

const periodoEnCurso = (almacen) => periodoActual(almacen.todos('asignaciones').map((a) => ({ periodo: a.periodoCodigo })));

function validarCorreo(almacen, correo, ignorarId = null) {
  const normal = String(correo ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(normal)) throw new ValidationError('Correo inválido.');
  if (todosLosUsuarios(almacen).some((u) => u.correo === normal && u.id !== ignorarId)) {
    throw new ValidationError('Ya existe un usuario con ese correo.');
  }
  return normal;
}

// Comprueba que rol, cursos y apoderados sean coherentes con el establecimiento.
function validarVinculos(almacen, establecimientoId, { rol, cursoIds = [], estudianteIds = [] }) {
  if (!ROLES_VALIDOS.includes(rol)) throw new ValidationError(`Rol no válido: ${rol}.`);
  const cursos = almacen.filtrar('cursos', (c) => c.establecimientoId === establecimientoId).map((c) => c.id);
  if (rol === 'estudiante' && (cursoIds.length !== 1 || !cursos.includes(cursoIds[0]))) {
    throw new ValidationError('Un estudiante necesita un curso de su establecimiento.');
  }
  if (rol === 'docente' && (cursoIds.length === 0 || cursoIds.some((id) => !cursos.includes(id)))) {
    throw new ValidationError('Un docente necesita cursos de su establecimiento.');
  }
  if (rol === 'apoderado') {
    const estudiantes = almacen.filtrar('estudiantes', (e) => e.establecimientoId === establecimientoId).map((e) => e.id);
    if (estudianteIds.some((id) => !estudiantes.includes(id))) {
      throw new ValidationError('Un apoderado solo puede vincularse con estudiantes de su establecimiento.');
    }
  }
}

function usuarioDelEstablecimiento(usuario, almacen, id) {
  const objetivo = buscarUsuario(almacen, id);
  if (!objetivo) throw new ValidationError('Usuario no encontrado.');
  if (establecimientoDe(almacen, objetivo) !== usuario.establecimientoId) {
    throw new PermisoDenegadoError('Ese usuario pertenece a otro establecimiento.');
  }
  return objetivo;
}

// Asignaturas que dicta un docente: las de sus asignaciones activas o, si no tiene, todas.
function asignaturasDeDocente(almacen, docenteId) {
  const actuales = [...new Set(almacen.filtrar('asignaciones', (a) => a.docenteId === docenteId && a.estado === 'activa')
    .map((a) => a.asignaturaId))];
  return actuales.length ? actuales : almacen.todos('asignaturas').map((a) => a.id);
}

// Deja al docente con exactamente esos cursos: una asignación por (curso, asignatura).
function asignarDocente(almacen, docenteId, cursoIds, asignaturaIds) {
  const existentes = almacen.filtrar('asignaciones', (a) => a.docenteId === docenteId);
  existentes.forEach((a) => {
    if (a.estado === 'activa' && !(cursoIds.includes(a.cursoId) && asignaturaIds.includes(a.asignaturaId))) {
      almacen.actualizar('asignaciones', a.id, { estado: 'cancelada' });
    }
  });
  cursoIds.forEach((cursoId) => asignaturaIds.forEach((asignaturaId) => {
    const previa = existentes.find((a) => a.cursoId === cursoId && a.asignaturaId === asignaturaId);
    if (!previa) {
      almacen.insertar('asignaciones', { docenteId, cursoId, asignaturaId, periodoCodigo: periodoEnCurso(almacen), estado: 'activa' });
    } else if (previa.estado !== 'activa') {
      almacen.actualizar('asignaciones', previa.id, { estado: 'activa' });
    }
  }));
}

// Crea una cuenta con contraseña temporal. La devuelve una sola vez para entregarla en persona.
export async function crearUsuario(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.USUARIOS_GESTIONAR);
  const correo = validarCorreo(almacen, datos.correo);
  const nombre = String(datos.nombre ?? '').trim();
  if (!nombre) throw new ValidationError('El usuario necesita nombre.');
  const cursoIds = [...(datos.cursoIds ?? [])];
  const estudianteIds = [...(datos.estudianteIds ?? [])];
  validarVinculos(almacen, usuario.establecimientoId, { rol: datos.rol, cursoIds, estudianteIds });

  const temporal = generarPasswordTemporal();
  const salt = await generarSalt();
  const passwordHash = await derivarHash(temporal, salt);
  const base = { nombre, correo, salt, passwordHash, activo: true, debeCambiarPassword: true };
  let nuevo;
  if (datos.rol === 'estudiante') {
    nuevo = almacen.insertar('estudiantes', { ...base, establecimientoId: usuario.establecimientoId, cursoId: cursoIds[0] });
  } else if (datos.rol === 'apoderado') {
    nuevo = almacen.insertar('apoderados', { ...base, estudianteIds });
  } else if (datos.rol === 'docente') {
    nuevo = almacen.insertar('docentes', { ...base, establecimientoId: usuario.establecimientoId });
    asignarDocente(almacen, nuevo.id, cursoIds, almacen.todos('asignaturas').map((a) => a.id));
  } else {
    nuevo = almacen.insertar('directivos', { ...base, establecimientoId: usuario.establecimientoId });
  }
  return { usuario: nuevo, passwordTemporal: temporal };
}

// Edita datos de una cuenta. El docente solo cambia nombre y correo de sus estudiantes.
export function editarUsuario(usuario, almacen, id, cambios) {
  const objetivo = usuarioDelEstablecimiento(usuario, almacen, id);
  const esDirectivo = puede(usuario, PERMISOS.USUARIOS_GESTIONAR);
  const actualizaciones = {};

  if (!esDirectivo) {
    exigir(usuario, PERMISOS.USUARIOS_EDITAR_ESTUDIANTES);
    if (objetivo.rol !== 'estudiante' || !estudiantesVisibles(usuario, almacen).some((e) => e.id === objetivo.id)) {
      throw new PermisoDenegadoError('Solo puedes editar a los estudiantes de tus cursos.');
    }
    if (['rol', 'cursoIds', 'estudianteIds'].some((campo) => cambios[campo] !== undefined)) {
      throw new PermisoDenegadoError('Solo el directivo cambia cursos, roles o vínculos.');
    }
  }

  if (cambios.nombre !== undefined) {
    const nombre = String(cambios.nombre).trim();
    if (!nombre) throw new ValidationError('El nombre no puede quedar vacío.');
    actualizaciones.nombre = nombre;
  }
  if (cambios.correo !== undefined) actualizaciones.correo = validarCorreo(almacen, cambios.correo, objetivo.id);

  if (esDirectivo) {
    if (cambios.rol !== undefined && cambios.rol !== objetivo.rol) {
      throw new ValidationError('El rol no se cambia después de crear el usuario.');
    }
    if (cambios.cursoIds !== undefined || cambios.estudianteIds !== undefined) {
      const vinculos = {
        rol: objetivo.rol,
        cursoIds: cambios.cursoIds ?? cursosDe(almacen, objetivo),
        estudianteIds: cambios.estudianteIds ?? objetivo.estudianteIds ?? [],
      };
      validarVinculos(almacen, usuario.establecimientoId, vinculos);
      if (objetivo.rol === 'estudiante' && cambios.cursoIds !== undefined) actualizaciones.cursoId = vinculos.cursoIds[0];
      if (objetivo.rol === 'docente' && cambios.cursoIds !== undefined) {
        asignarDocente(almacen, objetivo.id, vinculos.cursoIds, asignaturasDeDocente(almacen, objetivo.id));
      }
      if (objetivo.rol === 'apoderado' && cambios.estudianteIds !== undefined) {
        actualizaciones.estudianteIds = [...cambios.estudianteIds];
      }
    }
  }

  if (Object.keys(actualizaciones).length === 0) return objetivo;
  return almacen.actualizar(TABLA_DE_ROL[objetivo.rol], id, actualizaciones);
}

// Baja lógica: la cuenta deja de poder entrar, pero notas, asistencia y planes se conservan.
export function darDeBajaUsuario(usuario, almacen, id) {
  exigir(usuario, PERMISOS.USUARIOS_GESTIONAR);
  const objetivo = usuarioDelEstablecimiento(usuario, almacen, id);
  if (objetivo.id === usuario.id) throw new ValidationError('No puedes dar de baja tu propia cuenta.');
  if (!objetivo.activo) throw new ValidationError('El usuario ya está dado de baja.');
  return almacen.actualizar(TABLA_DE_ROL[objetivo.rol], id, { activo: false });
}

// ---------- Biblioteca de recursos ----------

export function proponerRecurso(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.BIBLIOTECA_PROPONER);
  return almacen.insertar('recursos', { ...datos, creadoPorDocenteId: usuario.id, estado: 'pendiente' });
}

// Aprueba o rechaza un recurso pendiente. Nadie revisa un recurso propio.
function revisarRecurso(usuario, almacen, recursoId, nuevoEstado) {
  exigir(usuario, PERMISOS.BIBLIOTECA_APROBAR);
  const recurso = almacen.buscar('recursos', recursoId);
  if (!recurso) throw new ValidationError('Recurso no encontrado.');
  if (recurso.estado !== 'pendiente') throw new ValidationError('Solo se revisan recursos pendientes.');
  if (recurso.creadoPorDocenteId === usuario.id) throw new PermisoDenegadoError('Nadie revisa su propio recurso.');
  return almacen.actualizar('recursos', recursoId, { estado: nuevoEstado, aprobadoPorDocenteId: usuario.id });
}

export const aprobarRecurso = (usuario, almacen, recursoId) => revisarRecurso(usuario, almacen, recursoId, 'aprobado');

export const rechazarRecurso = (usuario, almacen, recursoId) => revisarRecurso(usuario, almacen, recursoId, 'rechazado');

// ---------- Tutorías y asistencia ----------

// Asignaturas que el docente dicta activamente, en los cursos indicados (o en todos los suyos).
export function asignacionesDelDocente(usuario, almacen, cursoId = null) {
  return almacen.filtrar('asignaciones', (a) => a.docenteId === usuario.id
    && a.estado === 'activa' && (!cursoId || a.cursoId === cursoId));
}

export function crearTutoria(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.TUTORIAS_GESTIONAR);
  if (!cursosDe(almacen, usuario).includes(datos.cursoId)) {
    throw new PermisoDenegadoError('Solo puedes programar tutorías para tus cursos.');
  }
  const dicta = asignacionesDelDocente(usuario, almacen, datos.cursoId).some((a) => a.asignaturaId === datos.asignaturaId);
  if (!dicta) throw new PermisoDenegadoError('No dictas esa asignatura en ese curso.');
  return almacen.insertar('tutorias', { ...datos, docenteId: usuario.id, estado: 'programada' });
}

export function inscribirse(usuario, almacen, tutoriaId) {
  exigir(usuario, PERMISOS.TUTORIAS_INSCRIBIRSE);
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (!tutoria) throw new ValidationError('Tutoría no encontrada.');
  if (!cursosDe(almacen, usuario).includes(tutoria.cursoId)) {
    throw new PermisoDenegadoError('La tutoría es para otro curso.');
  }
  const id = `${tutoriaId}|${usuario.id}`;
  const previa = almacen.buscar('inscripciones', id);
  if (previa?.estado === 'inscrita') throw new ValidationError('Ya estás inscrito.');
  const activas = almacen.filtrar('inscripciones', (i) => i.tutoriaId === tutoriaId && i.estado === 'inscrita');
  if (activas.length >= tutoria.cupos) throw new ValidationError('No quedan cupos.');
  // Si ya se había inscrito y canceló, se reactiva la misma fila en vez de crear otra.
  if (previa) return almacen.actualizar('inscripciones', id, { estado: 'inscrita' });
  return almacen.insertar('inscripciones', { tutoriaId, estudianteId: usuario.id, estado: 'inscrita' });
}

export function cancelarInscripcion(usuario, almacen, tutoriaId) {
  exigir(usuario, PERMISOS.TUTORIAS_INSCRIBIRSE);
  const id = `${tutoriaId}|${usuario.id}`;
  const inscripcion = almacen.buscar('inscripciones', id);
  if (!inscripcion || inscripcion.estado !== 'inscrita') throw new ValidationError('No estás inscrito en esta tutoría.');
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (tutoria && Date.parse(tutoria.inicio) <= Date.now()) {
    throw new ValidationError('La tutoría ya comenzó: ya no se puede cancelar la inscripción.');
  }
  return almacen.actualizar('inscripciones', id, { estado: 'cancelada' });
}

export function registrarAsistencia(usuario, almacen, tutoriaId, marcas) {
  exigir(usuario, PERMISOS.ASISTENCIA_REGISTRAR);
  const tutoria = almacen.buscar('tutorias', tutoriaId);
  if (!tutoria) throw new ValidationError('Tutoría no encontrada.');
  if (tutoria.docenteId !== usuario.id) throw new PermisoDenegadoError('Solo el docente de la tutoría registra asistencia.');

  const inscritos = new Set(
    almacen.filtrar('inscripciones', (i) => i.tutoriaId === tutoriaId && i.estado === 'inscrita').map((i) => i.estudianteId),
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

// Registra la nota de una estudiante en una asignatura que el docente dicta en el curso de ella.
export function registrarResultado(usuario, almacen, { estudianteId, asignaturaId, nombreEvaluacion = 'Evaluación semestral', nota }) {
  exigir(usuario, PERMISOS.SEGUIMIENTO_CURSO);
  const estudiante = almacen.buscar('estudiantes', estudianteId);
  if (!estudiante) throw new ValidationError('Estudiante no encontrada.');
  const visibles = estudiantesVisibles(usuario, almacen).map((e) => e.id);
  if (!visibles.includes(estudianteId)) throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');
  const asignacion = asignacionesDelDocente(usuario, almacen, estudiante.cursoId)
    .find((a) => a.asignaturaId === asignaturaId);
  if (!asignacion) throw new PermisoDenegadoError('No dictas esa asignatura en el curso de la estudiante.');
  const repetida = almacen.filtrar('resultados', (r) => r.estudianteId === estudianteId
    && r.asignacionId === asignacion.id && r.nombreEvaluacion === nombreEvaluacion).length > 0;
  if (repetida) throw new ValidationError('Ya hay una nota con ese nombre de evaluación. Corrígela desde la sección de correcciones.');
  return almacen.insertar('resultados', {
    estudianteId, asignacionId: asignacion.id, asignaturaId, nombreEvaluacion, nota: Number(nota),
  });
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
  if (notaNueva === resultado.nota) throw new ValidationError('La corrección no cambia la nota.');
  const actualizado = almacen.actualizar('resultados', resultadoId, { nota: notaNueva });
  almacen.insertar('historialNotas', {
    resultadoId,
    corregidoPorDocenteId: usuario.id,
    notaAnterior: resultado.nota,
    notaNueva: actualizado.nota,
    motivo: String(motivo).trim(),
  });
  return actualizado;
}

// Historial de correcciones de las estudiantes que el rol puede ver (con estudiante, asignatura y periodo).
export function listarCorrecciones(usuario, almacen) {
  if (!puede(usuario, PERMISOS.SEGUIMIENTO_CURSO) && !puede(usuario, PERMISOS.SEGUIMIENTO_ESTABLECIMIENTO)) {
    throw new PermisoDenegadoError('Tu rol no consulta correcciones de notas.');
  }
  const visibles = new Set(estudiantesVisibles(usuario, almacen).map((e) => e.id));
  const resultados = new Map(resultadosConPeriodo(almacen).map((r) => [r.id, r]));
  return almacen.todos('historialNotas')
    .map((h) => {
      const r = resultados.get(h.resultadoId);
      return r ? { ...h, estudianteId: r.estudianteId, asignaturaId: r.asignaturaId, periodo: r.periodo } : null;
    })
    .filter((h) => h && visibles.has(h.estudianteId))
    .sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
}

// ---------- Reglas y recomendaciones ----------

export function guardarRegla(usuario, almacen, datos) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const recurso = almacen.buscar('recursos', datos.recursoId);
  if (!recurso || recurso.estado !== 'aprobado') {
    throw new ValidationError('La regla debe sugerir un recurso aprobado.');
  }
  return almacen.insertar('reglas', {
    asignaturaId: datos.asignaturaId,
    recursoId: datos.recursoId,
    umbral: datos.umbral,
    creadaPorDocenteId: usuario.id,
    aprobadaPorDocenteId: usuario.id,
    activa: true,
  });
}

export function alternarRegla(usuario, almacen, reglaId) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const regla = almacen.buscar('reglas', reglaId);
  if (!regla) throw new ValidationError('Regla no encontrada.');
  // Una regla sin aprobación de un docente no puede activarse ni desactivarse: nunca genera recomendaciones.
  if (!regla.aprobadaPorDocenteId) throw new ValidationError('Esta regla aún no fue aprobada por un docente.');
  return almacen.actualizar('reglas', reglaId, { activa: !regla.activa });
}

export function generarRecomendaciones(usuario, almacen, estudianteId) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const estudiante = almacen.buscar('estudiantes', estudianteId);
  if (!estudiante) throw new ValidationError('Estudiante no encontrado.');
  const visibles = estudiantesVisibles(usuario, almacen).map((e) => e.id);
  if (!visibles.includes(estudianteId)) throw new PermisoDenegadoError('Estudiante fuera de tu alcance.');

  const nuevas = evaluarReglas({
    estudiante,
    reglas: almacen.todos('reglas'),
    resultados: resultadosConPeriodo(almacen),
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
  return estudiantesVisibles(usuario, almacen).filter((e) => !cursoId || e.cursoId === cursoId);
}

// clienteIA({ usuarioId, estudiantes, recursos }) → { sugerencias: [{ estudianteId, recursoId, motivo }] }
export async function solicitarSugerenciasIA(usuario, almacen, { cursoId = '' } = {}, clienteIA) {
  exigir(usuario, PERMISOS.REGLAS_GESTIONAR);
  const alcance = alcanceDelDocente(usuario, almacen, cursoId);
  if (alcance.length === 0) throw new ValidationError('No hay estudiantes en ese curso dentro de tu alcance.');

  const payload = construirPayloadIA({
    estudiantes: alcance,
    resultados: resultadosConPeriodo(almacen),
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
  return almacen.actualizar('recomendaciones', recomendacionId, { estado, revisadaPorDocenteId: usuario.id });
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

  const resultados = resultadosConPeriodo(almacen);
  const payload = construirPayloadPlanes({
    estudiantes: elegibles,
    resultados,
    recursos: almacen.todos('recursos'),
  });
  if (payload.estudiantes.length === 0) return { estado: 'sin_necesidad', creados: 0, omitidos, descartados: 0 };

  // Se envían por lotes: una sola respuesta con muchos planes se corta por el límite de tokens.
  const lotes = [];
  for (let i = 0; i < payload.estudiantes.length; i += ESTUDIANTES_POR_LOTE) {
    lotes.push(payload.estudiantes.slice(i, i + ESTUDIANTES_POR_LOTE));
  }
  const periodo = periodoActual(resultados);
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
        estudianteId: plan.estudianteId, periodoCodigo: periodo, origen: 'ia', estado: ESTADO_BORRADOR, pasos: plan.pasos,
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
  return almacen.actualizar('planes', planId, { estado, revisadoPorDocenteId: usuario.id });
}

// Solo la estudiante ve sus planes, y solo los aprobados. Apoderado y docentes no acceden por esta vía.
export function planesDeEstudiante(usuario, almacen) {
  if (usuario.rol !== 'estudiante') return [];
  return almacen.filtrar('planes', (p) => p.estudianteId === usuario.id && p.estado === ESTADO_APROBADO);
}

// ---------- Recuperación de contraseña ----------
// Sin correos reales: el directivo genera el código y lo entrega en persona.
// El código vence, sirve una sola vez y se bloquea tras varios intentos fallidos.

export const MINUTOS_CODIGO_RECUPERACION = 15;
export const MAX_INTENTOS_CODIGO = 5;

// Solo el directivo genera el código, para una cuenta de su establecimiento.
export async function generarCodigoRecuperacion(usuario, almacen, usuarioId, { ahora = Date.now() } = {}) {
  exigir(usuario, PERMISOS.RECUPERACION_GENERAR);
  const objetivo = usuarioDelEstablecimiento(usuario, almacen, usuarioId);
  if (!objetivo.activo) throw new ValidationError('La cuenta está dada de baja.');
  // Un código nuevo invalida los anteriores que todavía sirvieran.
  almacen.filtrar('codigosRecuperacion', (c) => c.usuarioId === usuarioId && !c.usado)
    .forEach((c) => almacen.actualizar('codigosRecuperacion', c.id, { usado: true }));

  const codigo = generarCodigo();
  const salt = await generarSalt();
  const hashCodigo = await derivarHash(codigo, salt);
  const expiraEn = new Date(ahora + MINUTOS_CODIGO_RECUPERACION * 60 * 1000).toISOString();
  almacen.insertar('codigosRecuperacion', { usuarioId, hashCodigo, salt, expiraEn, usado: false, creadoPor: usuario.id });
  return { codigo, expiraEn };
}

// Cambia la contraseña con un código válido. El mensaje no revela si el correo existe.
export async function restablecerPassword(almacen, { correo, codigo, nueva, confirmacion }, { ahora = Date.now() } = {}) {
  const normal = String(correo ?? '').trim().toLowerCase();
  const encontrada = cuentaPorCorreo(almacen, normal);
  const invalido = () => new ValidationError('Código inválido, vencido o ya usado.');
  if (!encontrada || !encontrada.usuario.activo) throw invalido();
  const cuenta = encontrada.usuario;

  const vigentes = almacen.filtrar('codigosRecuperacion', (c) => c.usuarioId === cuenta.id);
  let coincidente = null;
  for (const c of vigentes) {
    if ((await derivarHash(String(codigo ?? '').trim(), c.salt)) === c.hashCodigo) coincidente = c;
  }
  if (!coincidente) {
    // Cada intento fallido cuenta contra los códigos activos; al llegar al máximo, se invalidan.
    const activos = vigentes.filter((c) => !c.usado);
    activos.forEach((c) => {
      const intentos = c.intentos + 1;
      almacen.actualizar('codigosRecuperacion', c.id, intentos >= MAX_INTENTOS_CODIGO
        ? { intentos, usado: true }
        : { intentos });
    });
    throw invalido();
  }
  if (coincidente.usado) throw new ValidationError('Este código ya fue usado. Pide a la directiva uno nuevo.');
  if (Date.parse(coincidente.expiraEn) <= ahora) {
    throw new ValidationError('El código venció. Pide a la directiva uno nuevo.');
  }
  if (nueva !== confirmacion) throw new ValidationError('La nueva contraseña no coincide con la confirmación.');
  const motivo = errorFortaleza(nueva, cuenta.correo);
  if (motivo) throw new ValidationError(motivo);

  // Solo cuando todo es válido, el código queda consumido y la contraseña cambia.
  almacen.actualizar('codigosRecuperacion', coincidente.id, { usado: true });
  const salt = await generarSalt();
  const passwordHash = await derivarHash(nueva, salt);
  return almacen.actualizar(encontrada.coleccion, cuenta.id, { salt, passwordHash, debeCambiarPassword: false });
}

// ---------- Límite de intentos en el ingreso ----------
// Por cuenta: 5 fallos seguidos bloquean esa cuenta 15 minutos. Un ingreso correcto reinicia el contador.
// Por equipo: 20 fallos en 15 minutos (sea cual sea la cuenta) bloquean el ingreso desde este equipo 15 minutos.
// El mensaje es el mismo exista o no la cuenta, y no dice cuántos intentos quedan.

export const MAX_INTENTOS_CUENTA = 5;
export const BLOQUEO_CUENTA_MINUTOS = 15;
export const MAX_INTENTOS_EQUIPO = 20;
export const VENTANA_EQUIPO_MINUTOS = 15;
export const BLOQUEO_EQUIPO_MINUTOS = 15;
export const MENSAJE_BLOQUEO_LOGIN = 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.';

const MINUTO_MS = 60 * 1000;
const CLAVE_EQUIPO = 'equipo';

export class BloqueoLoginError extends Error {
  constructor() {
    super(MENSAJE_BLOQUEO_LOGIN);
    this.name = 'BloqueoLoginError';
  }
}

function leerIntento(almacen, id) {
  return almacen.cache.buscar('intentosLogin', id);
}

function guardarIntento(almacen, id, cambios) {
  if (leerIntento(almacen, id)) almacen.cache.actualizar('intentosLogin', id, cambios);
  else almacen.cache.insertar('intentosLogin', { id, ...cambios });
}

function bloqueadoHasta(registro, ahora) {
  return Boolean(registro?.bloqueadoHasta) && Date.parse(registro.bloqueadoHasta) > ahora;
}

function registrarFalloLogin(almacen, correo, ahora) {
  const cuentaId = `cuenta:${correo}`;
  const cuenta = leerIntento(almacen, cuentaId);
  const fallos = (cuenta?.fallosSeguidos ?? 0) + 1;
  if (fallos >= MAX_INTENTOS_CUENTA) {
    guardarIntento(almacen, cuentaId, {
      fallosSeguidos: 0,
      bloqueadoHasta: new Date(ahora + BLOQUEO_CUENTA_MINUTOS * MINUTO_MS).toISOString(),
    });
  } else {
    guardarIntento(almacen, cuentaId, { fallosSeguidos: fallos, bloqueadoHasta: null });
  }

  const equipo = leerIntento(almacen, CLAVE_EQUIPO);
  const desde = ahora - VENTANA_EQUIPO_MINUTOS * MINUTO_MS;
  const recientes = (equipo?.fallosEquipo ?? []).filter((f) => Date.parse(f) > desde);
  recientes.push(new Date(ahora).toISOString());
  if (recientes.length >= MAX_INTENTOS_EQUIPO) {
    guardarIntento(almacen, CLAVE_EQUIPO, {
      fallosEquipo: [],
      bloqueadoHasta: new Date(ahora + BLOQUEO_EQUIPO_MINUTOS * MINUTO_MS).toISOString(),
    });
  } else {
    guardarIntento(almacen, CLAVE_EQUIPO, { fallosEquipo: recientes, bloqueadoHasta: equipo?.bloqueadoHasta ?? null });
  }
}

// Único punto de entrada al ingreso desde la interfaz: aplica los límites y luego verifica la contraseña.
export async function ingresar(almacen, correo, password, { ahora = Date.now() } = {}) {
  const normal = String(correo ?? '').trim().toLowerCase();
  if (bloqueadoHasta(leerIntento(almacen, CLAVE_EQUIPO), ahora)) throw new BloqueoLoginError();
  const cuentaId = `cuenta:${normal}`;
  if (bloqueadoHasta(leerIntento(almacen, cuentaId), ahora)) throw new BloqueoLoginError();

  try {
    const usuario = await iniciarSesion(almacen, normal, password);
    guardarIntento(almacen, cuentaId, { fallosSeguidos: 0, bloqueadoHasta: null });
    return usuario;
  } catch (error) {
    if (!(error instanceof CredencialesInvalidasError)) throw error;
    registrarFalloLogin(almacen, normal, ahora);
    throw new CredencialesInvalidasError();
  }
}
