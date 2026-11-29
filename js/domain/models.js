// Modelo de dominio de EduRed Araucanía.
// Cada clase representa una entidad de la BBDD (ver docs/modelo-datos.md).

import { ESTADO_RECOMENDACION } from './estados.js';
import { PERIODO_RESPALDO } from './periodo.js';
export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

const ROLES = ['estudiante', 'apoderado', 'docente', 'directivo'];

class Entidad {
  constructor(datos = {}) {
    this.id = datos.id ?? crypto.randomUUID();
    this.creadoEn = datos.creadoEn ?? new Date().toISOString();
  }

  toJSON() {
    return { ...this };
  }

  static desdeJSON(datos) {
    return new this(datos);
  }
}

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

export class Usuario extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.correo = datos.correo?.toLowerCase();
    this.rol = datos.rol;
    this.establecimientoId = datos.establecimientoId;
    this.cursoIds = datos.cursoIds ?? []; // docentes: cursos que imparten; estudiantes: su curso
    this.estudianteIds = datos.estudianteIds ?? []; // apoderados: estudiantes a cargo
    this.passwordHash = datos.passwordHash;
    this.salt = datos.salt;
    this.activo = datos.activo ?? true;
    // Las cuentas nuevas entran con una contraseña temporal: la persona debe cambiarla al ingresar.
    this.debeCambiarPassword = datos.debeCambiarPassword ?? false;
    this.validar();
  }

  validar() {
    if (!this.nombre) throw new ValidationError('El usuario necesita nombre.');
    if (!this.correo?.includes('@')) throw new ValidationError('Correo inválido.');
    if (!ROLES.includes(this.rol)) throw new ValidationError(`Rol desconocido: ${this.rol}.`);
  }

  toPublico() {
    const { passwordHash, salt, ...publico } = this;
    return publico;
  }
}

export class Curso extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.nivel = datos.nivel; // p. ej. '4° básico'
    this.establecimientoId = datos.establecimientoId;
  }
}

export class Asignatura extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.nivel = datos.nivel;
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
    this.creadoPor = datos.creadoPor;
    this.aprobadoPor = datos.aprobadoPor ?? null;
    this.estado = datos.estado ?? 'pendiente';
    this.tamanoKb = datos.tamanoKb ?? 0; // tamaño comprimido para descarga offline
    this.contenido = datos.contenido ?? ''; // texto de la guía, ejercicio o guion del video
    this.enlace = datos.enlace ?? ''; // enlace externo opcional (solo https)
    this.motivoRechazo = datos.motivoRechazo ?? ''; // obligatorio si el recurso fue rechazado
    this.validar();
  }

  validar() {
    if (!this.titulo) throw new ValidationError('El recurso necesita título.');
    if (!this.contenido && !this.enlace) throw new ValidationError('El recurso necesita contenido o un enlace.');
    if (this.enlace && !/^https:\/\/\S+$/.test(this.enlace)) throw new ValidationError('El enlace debe comenzar con https://.');
    if (this.estado === 'rechazado' && this.motivoRechazo.trim().length < 10) {
      throw new ValidationError('Un recurso rechazado necesita el motivo del rechazo.');
    }
    if (!Recurso.TIPOS.includes(this.tipo)) throw new ValidationError('Tipo de recurso inválido.');
    if (!Recurso.ESTADOS.includes(this.estado)) throw new ValidationError('Estado inválido.');
  }
}

export class Tutoria extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.titulo = datos.titulo;
    this.asignaturaId = datos.asignaturaId;
    this.docenteId = datos.docenteId;
    this.cursoId = datos.cursoId;
    this.inicio = datos.inicio; // ISO
    this.cupos = Number(datos.cupos ?? 20);
    this.establecimientoId = datos.establecimientoId;
    this.validar();
  }

  validar() {
    if (!this.titulo) throw new ValidationError('La tutoría necesita título.');
    if (!this.inicio || Number.isNaN(Date.parse(this.inicio))) throw new ValidationError('Fecha de inicio inválida.');
    if (!(this.cupos > 0)) throw new ValidationError('La tutoría necesita al menos un cupo.');
  }
}

export class Inscripcion extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.tutoriaId = datos.tutoriaId;
    this.estudianteId = datos.estudianteId;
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

export class Resultado extends Entidad {
  static APROBACION = 4.0; // escala chilena 1,0 a 7,0

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.asignaturaId = datos.asignaturaId;
    this.periodo = datos.periodo; // p. ej. '2026-1'
    this.nota = Number(datos.nota);
    this.validar();
  }

  validar() {
    if (!(this.nota >= 1 && this.nota <= 7)) throw new ValidationError('La nota debe estar entre 1,0 y 7,0.');
  }
}

// Plan de mejora semanal. Lo genera la IA como borrador; solo un docente lo aprueba.
export class PlanMejora extends Entidad {
  static ESTADOS = ['borrador', 'aprobado', 'descartado'];

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.periodo = datos.periodo ?? PERIODO_RESPALDO;
    this.origen = datos.origen ?? 'ia';
    this.estado = datos.estado ?? 'borrador';
    this.pasos = datos.pasos ?? [];
    this.revisadoPor = datos.revisadoPor ?? null;
    this.validar();
  }

  validar() {
    if (!PlanMejora.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de plan inválido.');
    if (!this.estudianteId) throw new ValidationError('El plan necesita una estudiante.');
    if (!Array.isArray(this.pasos) || this.pasos.length === 0) throw new ValidationError('El plan necesita al menos un paso.');
  }
}

// Registro de cada corrección de una nota: qué valor había, cuál quedó y por qué.
export class HistorialNota extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.resultadoId = datos.resultadoId;
    this.estudianteId = datos.estudianteId;
    this.asignaturaId = datos.asignaturaId;
    this.periodo = datos.periodo;
    this.notaAnterior = Number(datos.notaAnterior);
    this.notaNueva = Number(datos.notaNueva);
    this.motivo = datos.motivo ?? '';
    this.corregidoPor = datos.corregidoPor;
    this.validar();
  }

  validar() {
    if (!this.motivo.trim()) throw new ValidationError('La corrección necesita un motivo.');
    if (this.notaAnterior === this.notaNueva) throw new ValidationError('La corrección no cambia la nota.');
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

export class Regla extends Entidad {
  constructor(datos = {}) {
    super(datos);
    this.nombre = datos.nombre;
    this.asignaturaId = datos.asignaturaId;
    this.umbral = Number(datos.umbral ?? Resultado.APROBACION); // se recomienda si la nota está por debajo
    this.recursoId = datos.recursoId;
    this.aprobadaPor = datos.aprobadaPor ?? null; // las reglas deben estar aprobadas por un docente
    this.activa = datos.activa ?? true;
    this.validar();
  }

  validar() {
    if (!this.nombre) throw new ValidationError('La regla necesita nombre.');
    if (!(this.umbral >= 1 && this.umbral <= 7)) throw new ValidationError('El umbral debe estar entre 1,0 y 7,0.');
    if (!this.recursoId) throw new ValidationError('La regla necesita un recurso sugerido.');
  }

  estaVigente() {
    return this.activa && Boolean(this.aprobadaPor);
  }
}

export class Recomendacion extends Entidad {
  static ESTADOS = [ESTADO_RECOMENDACION.SUGERIDA, ESTADO_RECOMENDACION.VISTA, ESTADO_RECOMENDACION.DESCARTADA, ESTADO_RECOMENDACION.PENDIENTE];
  static ORIGENES = ['regla', 'ia'];

  constructor(datos = {}) {
    super(datos);
    this.estudianteId = datos.estudianteId;
    this.reglaId = datos.reglaId ?? null;
    this.recursoId = datos.recursoId;
    this.motivo = datos.motivo ?? '';
    this.origen = datos.origen ?? 'regla';
    // ESTADO_RECOMENDACION.PENDIENTE = sugerencia de IA aún no revisada por un docente: no es visible para el estudiante.
    this.estado = datos.estado ?? ESTADO_RECOMENDACION.SUGERIDA;
    this.revisadaPor = datos.revisadaPor ?? null;
    this.validar();
  }

  validar() {
    if (!Recomendacion.ESTADOS.includes(this.estado)) throw new ValidationError('Estado de recomendación inválido.');
    if (!Recomendacion.ORIGENES.includes(this.origen)) throw new ValidationError('Origen de recomendación inválido.');
  }
}

export const COLECCIONES = {
  establecimientos: Establecimiento,
  usuarios: Usuario,
  cursos: Curso,
  asignaturas: Asignatura,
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

export { ROLES };
