// Motor de recomendaciones por reglas.
// Una regla aprobada por un docente se activa cuando la última nota de un estudiante
// en la asignatura de la regla queda por debajo del umbral.

import { ESTADO_RECOMENDACION } from './estados.js';
import { Recomendacion } from './models.js';
import { PERIODO_RESPALDO } from './periodo.js';

// El periodo no está en la nota: viene de la asignación en la que se registró.
export function conPeriodo(resultados, asignaciones) {
  const periodos = new Map(asignaciones.map((a) => [a.id, a.periodoCodigo]));
  return resultados.map((r) => ({ ...r, periodo: periodos.get(r.asignacionId) ?? PERIODO_RESPALDO }));
}

// Resultados de un repositorio (Almacen) con su periodo ya calculado.
export function resultadosConPeriodo(repo) {
  return conPeriodo(repo.todos('resultados'), repo.todos('asignaciones'));
}

// Devuelve la última nota (por periodo) de cada asignatura del estudiante.
export function ultimasNotas(resultados, estudianteId) {
  const mapa = new Map();
  resultados
    .filter((r) => r.estudianteId === estudianteId)
    .forEach((r) => {
      const actual = mapa.get(r.asignaturaId);
      if (!actual || r.periodo > actual.periodo) mapa.set(r.asignaturaId, r);
    });
  return mapa;
}

// Calcula las recomendaciones nuevas para un estudiante. No guarda nada: quien llama decide.
// `resultados` debe venir con periodo (ver conPeriodo).
export function evaluarReglas({ estudiante, reglas, resultados, recomendaciones = [] }) {
  const notas = ultimasNotas(resultados, estudiante.id);
  const nuevas = [];

  reglas.filter((regla) => regla.estaVigente()).forEach((regla) => {
    const resultado = notas.get(regla.asignaturaId);
    if (!resultado || resultado.nota >= regla.umbral) return;

    // Una recomendación descartada no bloquea otra: el docente puede volver a proponerla.
    const yaExiste = recomendaciones.some(
      (rec) => rec.estudianteId === estudiante.id && rec.reglaId === regla.id && rec.estado !== ESTADO_RECOMENDACION.DESCARTADA,
    );
    if (yaExiste) return;

    nuevas.push(
      new Recomendacion({
        estudianteId: estudiante.id,
        reglaId: regla.id,
        recursoId: regla.recursoId,
        motivo: `Última nota ${resultado.nota.toFixed(1).replace('.', ',')} (periodo ${resultado.periodo}) bajo el umbral ${regla.umbral.toFixed(1).replace('.', ',')}.`,
      }),
    );
  });

  return nuevas;
}
