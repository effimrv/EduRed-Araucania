// Informes por rol. Cada rol recibe solo las filas que su alcance le permite ver.

import { ESTADO_RECOMENDACION } from './estados.js';
import { estudiantesVisibles, exigir, PERMISOS } from '../core/rbac.js';
import { Resultado } from './models.js';

export const UMBRAL_ASISTENCIA = 85; // por debajo, la asistencia se marca como baja

export function porcentajeAsistencia(asistencias) {
  if (asistencias.length === 0) return null;
  const presentes = asistencias.filter((a) => a.presente).length;
  return Math.round((presentes / asistencias.length) * 100);
}

export function promedio(resultados) {
  if (resultados.length === 0) return null;
  const suma = resultados.reduce((acc, r) => acc + r.nota, 0);
  return Math.round((suma / resultados.length) * 10) / 10;
}

export function construirInforme(usuario, almacen) {
  exigir(usuario, PERMISOS.INFORMES_GENERAR);

  const cursos = new Map(almacen.todos('cursos').map((c) => [c.id, c]));
  const asistencias = almacen.todos('asistencias');
  const resultados = almacen.todos('resultados');
  const recomendaciones = almacen.todos('recomendaciones');

  return estudiantesVisibles(usuario, almacen).map((estudiante) => {
    const mias = (lista) => lista.filter((x) => x.estudianteId === estudiante.id);
    const curso = estudiante.cursoIds.map((id) => cursos.get(id)?.nombre).filter(Boolean)[0] ?? '—';
    return {
      estudiante: estudiante.nombre,
      curso,
      promedio: promedio(mias(resultados)),
      asistencia: porcentajeAsistencia(mias(asistencias)),
      recomendacionesSugeridas: mias(recomendaciones).filter((r) => r.estado === ESTADO_RECOMENDACION.SUGERIDA).length,
    };
  });
}

const COLUMNAS_CSV = ['estudiante', 'curso', 'promedio', 'asistencia', 'recomendacionesSugeridas'];
const CABECERA_CSV = 'estudiante,curso,promedio,asistencia_pct,recomendaciones_sugeridas';

// Una celda que empieza con = + - @ se lee como fórmula en Excel: se neutraliza con una comilla.
function celdaCSV(valor) {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

const media = (valores) => {
  if (valores.length === 0) return null;
  return Math.round((valores.reduce((a, b) => a + b, 0) / valores.length) * 10) / 10;
};

// Resumen de la vista (no cambia el CSV).
export function resumenInforme(filas) {
  return {
    estudiantes: filas.length,
    promedioGeneral: media(filas.filter((f) => f.promedio !== null).map((f) => f.promedio)),
    asistenciaGeneral: media(filas.filter((f) => f.asistencia !== null).map((f) => f.asistencia)),
    enRiesgo: filas.filter((f) => f.promedio !== null && f.promedio < Resultado.APROBACION).length,
    asistenciaBaja: filas.filter((f) => f.asistencia !== null && f.asistencia < UMBRAL_ASISTENCIA).length,
  };
}

// Filtros de la vista: curso ('' = todos) y alerta ('riesgo' | 'asistencia' | '').
export function filtrarInforme(filas, { curso = '', alerta = '' } = {}) {
  return filas.filter((f) => {
    if (curso && f.curso !== curso) return false;
    if (alerta === 'riesgo') return f.promedio !== null && f.promedio < Resultado.APROBACION;
    if (alerta === 'asistencia') return f.asistencia !== null && f.asistencia < UMBRAL_ASISTENCIA;
    return true;
  });
}

export function aCSV(filas) {
  const cuerpo = filas.map((f) => COLUMNAS_CSV.map((c) => celdaCSV(f[c])).join(','));
  return [CABECERA_CSV, ...cuerpo].join('\n') + '\n';
}
