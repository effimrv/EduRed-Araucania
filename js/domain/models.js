// Modelo de dominio de EduRed Araucanía.
// Fuente de verdad: el diagrama E-R "Modelo de datos EduRed Araucanía". Cada clase es una tabla
// y cada campo lleva el nombre del diagrama (en camelCase: establecimiento_id → establecimientoId).

import { ESTADO_RECOMENDACION } from './estados.js';
import { PERIODO_RESPALDO } from './periodo.js';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

export const ROLES = ['estudiante', 'apoderado', 'docente', 'directivo'];

class Entidad {
  constructor(datos = {}) {
    this.id = datos.id ?? crypto.randomUUID();
    this.creadoEn = datos.creadoEn ?? new Date().toISOString(); // metadatos técnicos, no es un campo del diagrama
  }

  toJSON() {
    return { ...this };
  }

  static desdeJSON(datos) {
    return new this(datos);
  }
}

const esCorreo = (correo) => typeof correo === 'string' && correo.includes('@');

export class Establecimiento extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.zona = datos.zona; // 'urbana' | 'rural'
    this.comuna = datos.comuna ?? 'Temuco';
    this.validar();
  }

  validar() {
    if (!this.nombre) throw new ValidationError('El establecimiento necesita nombre.');
    if (!['urbana', 'rural'].includes(this.zona)) throw new ValidationError('Zona inválida.');
  }
}

// Base de las cuentas con acceso (UK correo, password_hash, salt, activo).
class Cuenta extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.correo = datos.correo?.toLowerCase();
    this.passwordHash = datos.passwordHash;
    this.salt = datos.salt;
    this.activo = datos.activo ?? true;
    // Las cuentas nuevas entran con una contraseña temporal: la persona debe cambiarla al ingresar.
    this.debeCambiarPassword = datos.debeCambiarPassword ?? false;
    this.validarCuenta();
  }

  // El rol lo define la tabla a la que pertenece la cuenta; no se guarda como campo.
  get rol() {
    return this.constructor.ROL;
  }

  validarCuenta() {
    if (!this.nombre) throw new ValidationError('El usuario necesita nombre.');
    if (!esCorreo(this.correo)) throw new ValidationError('Correo inválido.');
  }

  toPublico() {
    const { passwordHash, salt, ...publico } = this;
    return publico;
  }
}

export class Estudiante extends Cuenta {
  static ROL = 'estudiante';

  constructor(datos = {}) {
    super(datos);
    this.establecimientoId = datos.establecimientoId;
    this.cursoId = datos.cursoId;
    if (!this.establecimientoId) throw new ValidationError('La estudiante necesita establecimiento.');
  }
}

export class Apoderado extends Cuenta {
  static ROL = 'apoderado';

  constructor(datos = {}) {
    super(datos);
    this.estudianteIds = datos.estudianteIds ?? []; // relación "es apoderado de" (N a N)
  }
}

export class Docente extends Cuenta {
  static ROL = 'docente';

  constructor(datos = {}) {
    super(datos);
    this.establecimientoId = datos.establecimientoId;
    if (!this.establecimientoId) throw new ValidationError('El docente necesita establecimiento.');
  }
}

export class Directivo extends Cuenta {
  static ROL = 'directivo';

  constructor(datos = {}) {
    super(datos);
    this.establecimientoId = datos.establecimientoId;
    if (!this.establecimientoId) throw new ValidationError('El directivo necesita establecimiento.');
  }
}

export class Curso extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.establecimientoId = datos.establecimientoId;
    this.nombre = datos.nombre;
    this.nivel = datos.nivel; // p. ej. '4° básico'
    this.anioAcademico = Number(datos.anioAcademico ?? 2026);
  }
}

export class Asignatura extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.nivel = datos.nivel;
  }
}

// Qué docente dicta qué asignatura a qué curso en un periodo.
export class Asignacion extends Entidad {
  static ESTADOS = ['activa', 'finalizada', 'cancelada'];

  constructor(datos = {}) {
    super(datos);
    this.docenteId = datos.docenteId;
    this.cursoId = datos.cursoId;
    this.asignaturaId = datos.asignaturaId;
    this.periodoCodigo = datos.periodoCodigo ?? PERIODO_RESPALDO;
    this.estado = datos.estado ?? 'activa';
    this.validar();
  }

  validar() {
    if (!Asignacion.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de asignación inválido.');
    if (!this.docenteId || !this.cursoId || !this.asignaturaId) throw new ValidationError('La asignación necesita docente, curso y asignatura.');
  }
}

export class Recurso extends Entidad {
  static TIPOS = ['guia', 'video', 'ejercicio'];
  static ESTADOS = ['pendiente', 'aprobado', 'rechazado'];

  constructor(datos = {}) {
    super(datos);
    this.titulo = datos.titulo;
    this.tipo = datos.tipo;
    this.nivel = datos.nivel;
    this.asignaturaId = datos.asignaturaId;
    this.creadoPorDocenteId = datos.creadoPorDocenteId;
    this.aprobadoPorDocenteId = datos.aprobadoPorDocenteId ?? null;
    this.estado = datos.estado ?? 'pendiente';
    this.contenido = datos.contenido ?? ''; // texto de la guía, ejercicio o guion del video
    this.enlace = datos.enlace ?? ''; // enlace externo opcional (solo https)
    this.validar();
  }

  validar() {
    if (!this.titulo) throw new ValidationError('El recurso necesita título.');
    if (!this.contenido && !this.enlace) throw new ValidationError('El recurso necesita contenido o un enlace.');
    if (this.enlace && !/^https:\/\/\S+$/.test(this.enlace)) throw new ValidationError('El enlace debe comenzar con https://.');
    if (!Recurso.TIPOS.includes(this.tipo)) throw new ValidationError('Tipo de recurso inválido.');
    if (!Recurso.ESTADOS.includes(this.estado)) throw new ValidationError('Estado inválido.');
  }
}

// Tamaño aproximado (KB) de un recurso para descargarlo sin conexión. Se calcula desde su contenido.
export function tamanoKbDe(recurso) {
  const bytes = new TextEncoder().encode(`${recurso.contenido ?? ''}${recurso.enlace ?? ''}`).length;
  return Math.max(1, Math.ceil(bytes / 1024));
}

export class Tutoria extends Entidad {
  static ESTADOS = ['programada', 'realizada', 'cancelada'];

  constructor(datos = {}) {
    super(datos);
    this.titulo = datos.titulo;
    this.asignaturaId = datos.asignaturaId;
    this.docenteId = datos.docenteId;
    this.cursoId = datos.cursoId;
    this.inicio = datos.inicio; // ISO
    this.cupos = Number(datos.cupos ?? 20);
    this.estado = datos.estado ?? 'programada';
    this.validar();
  }

  validar() {
    if (!this.titulo) throw new ValidationError('La tutoría necesita título.');
    if (!this.inicio || Number.isNaN(Date.parse(this.inicio))) throw new ValidationError('Fecha de inicio inválida.');
    if (!(this.cupos > 0)) throw new ValidationError('La tutoría necesita al menos un cupo.');
    if (!Tutoria.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de tutoría inválido.');
  }
}

// Contador de intentos de ingreso. Vive solo en este equipo: no se sincroniza.
export class IntentoLogin extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.id = datos.id;
    this.fallosSeguidos = datos.fallosSeguidos ?? 0;
    this.fallosEquipo = datos.fallosEquipo ?? [];
    this.bloqueadoHasta = datos.bloqueadoHasta ?? null;
    if (!this.id) throw new ValidationError('El registro de intentos necesita identificador.');
  }
}

// Código de recuperación de contraseña. Se guarda solo su hash, nunca el código.
export class CodigoRecuperacion extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.usuarioId = datos.usuarioId;
    this.hashCodigo = datos.hashCodigo;
    this.salt = datos.salt;
    this.expiraEn = datos.expiraEn;
    this.usado = datos.usado ?? false;
    this.intentos = datos.intentos ?? 0;
    this.creadoPor = datos.creadoPor ?? null;
    this.validar();
  }

  validar() {
    if (!this.usuarioId || !this.hashCodigo || !this.salt) throw new ValidationError('Código de recuperación incompleto.');
    if (!this.expiraEn || Number.isNaN(Date.parse(this.expiraEn))) throw new ValidationError('Fecha de vencimiento inválida.');
  }
}

// Clave compuesta (tutoria_id, estudiante_id): el id se deriva de ambos para que sea único.
export class Inscripcion extends Entidad {
  static ESTADOS = ['inscrita', 'cancelada'];

  constructor(datos = {}) {
    super(datos);
    this.tutoriaId = datos.tutoriaId;
    this.estudianteId = datos.estudianteId;
    this.id = datos.id ?? `${this.tutoriaId}|${this.estudianteId}`;
    this.estado = datos.estado ?? 'inscrita';
    if (!Inscripcion.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de inscripción inválido.');
  }
}

export class Asistencia extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.tutoriaId = datos.tutoriaId;
    this.estudianteId = datos.estudianteId;
    this.presente = Boolean(datos.presente);
    this.fecha = datos.fecha ?? new Date().toISOString();
  }
}

// Nota de una evaluación de un estudiante en una asignación. Única por (estudiante, asignación, evaluación).
export class Resultado extends Entidad {
  static APROBACION = 4.0; // escala chilena 1,0 a 7,0

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.asignacionId = datos.asignacionId;
    this.asignaturaId = datos.asignaturaId;
    this.nombreEvaluacion = datos.nombreEvaluacion ?? 'Evaluación semestral';
    this.nota = Number(datos.nota);
    this.validar();
  }

  validar() {
    if (!(this.nota >= 1 && this.nota <= 7)) throw new ValidationError('La nota debe estar entre 1,0 y 7,0.');
  }
}

// Registro de cada corrección de una nota: qué valor había, cuál quedó y por qué.
export class HistorialNota extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.resultadoId = datos.resultadoId;
    this.corregidoPorDocenteId = datos.corregidoPorDocenteId;
    this.notaAnterior = Number(datos.notaAnterior);
    this.notaNueva = Number(datos.notaNueva);
    this.motivo = datos.motivo ?? '';
    this.fecha = datos.fecha ?? new Date().toISOString();
    this.validar();
  }

  validar() {
    if (!String(this.motivo).trim()) throw new ValidationError('La corrección necesita un motivo.');
    if (this.notaAnterior === this.notaNueva) throw new ValidationError('La corrección no cambia la nota.');
  }
}

// Plan de mejora semanal. Lo genera la IA como borrador; solo un docente lo aprueba.
export class PlanMejora extends Entidad {
  static ESTADOS = ['borrador', 'aprobado', 'descartado'];

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.periodoCodigo = datos.periodoCodigo ?? PERIODO_RESPALDO;
    this.origen = datos.origen ?? 'ia';
    this.estado = datos.estado ?? 'borrador';
    this.pasos = datos.pasos ?? [];
    this.revisadoPorDocenteId = datos.revisadoPorDocenteId ?? null;
    this.validar();
  }

  validar() {
    if (!PlanMejora.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de plan inválido.');
    if (!this.estudianteId) throw new ValidationError('El plan necesita una estudiante.');
    if (!Array.isArray(this.pasos) || this.pasos.length === 0) throw new ValidationError('El plan necesita al menos un paso.');
  }
}

export class Regla extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.asignaturaId = datos.asignaturaId;
    this.recursoId = datos.recursoId;
    this.creadaPorDocenteId = datos.creadaPorDocenteId;
    this.aprobadaPorDocenteId = datos.aprobadaPorDocenteId ?? null; // las reglas deben estar aprobadas por un docente
    this.umbral = Number(datos.umbral ?? Resultado.APROBACION); // se recomienda si la nota está por debajo
    this.activa = datos.activa ?? true;
    this.validar();
  }

  validar() {
    if (!(this.umbral >= 1 && this.umbral <= 7)) throw new ValidationError('El umbral debe estar entre 1,0 y 7,0.');
    if (!this.recursoId) throw new ValidationError('La regla necesita un recurso sugerido.');
    if (!this.asignaturaId) throw new ValidationError('La regla necesita una asignatura.');
  }

  estaVigente() {
    return this.activa && Boolean(this.aprobadaPorDocenteId);
  }
}

export class Recomendacion extends Entidad {
  static ESTADOS = [ESTADO_RECOMENDACION.SUGERIDA, ESTADO_RECOMENDACION.VISTA, ESTADO_RECOMENDACION.DESCARTADA, ESTADO_RECOMENDACION.PENDIENTE];
  static ORIGENES = ['regla', 'ia'];

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.reglaId = datos.reglaId ?? null; // null cuando la sugiere la IA
    this.recursoId = datos.recursoId;
    this.revisadaPorDocenteId = datos.revisadaPorDocenteId ?? null;
    this.origen = datos.origen ?? 'regla';
    this.motivo = datos.motivo ?? '';
    // ESTADO_RECOMENDACION.PENDIENTE = sugerencia de IA aún no revisada por un docente: no es visible para el estudiante.
    this.estado = datos.estado ?? ESTADO_RECOMENDACION.SUGERIDA;
    this.validar();
  }

  validar() {
    if (!Recomendacion.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de recomendación inválido.');
    if (!Recomendacion.ORIGENES.includes(this.origen)) throw new ValidationError('Origen de recomendación inválido.');
  }
}

// Cada colección del repositorio. Las cuentas van separadas por tabla, como en el diagrama.
export const COLECCIONES = {
  establecimientos: Establecimiento,
  cursos: Curso,
  asignaturas: Asignatura,
  asignaciones: Asignacion,
  estudiantes: Estudiante,
  apoderados: Apoderado,
  docentes: Docente,
  directivos: Directivo,
  recursos: Recurso,
  tutorias: Tutoria,
  inscripciones: Inscripcion,
  asistencias: Asistencia,
  resultados: Resultado,
  historialNotas: HistorialNota,
  planes: PlanMejora,
  codigosRecuperacion: CodigoRecuperacion,
  intentosLogin: IntentoLogin,
  reglas: Regla,
  recomendaciones: Recomendacion,
};
