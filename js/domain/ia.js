// Sugerencias de IA: preparación de datos y validación de la respuesta.
// Este módulo es puro: no hace red ni toca el DOM. La llamada al modelo llega desde fuera.

import { ESTADO_RECOMENDACION } from './estados.js';
import { Resultado } from './models.js';
import { ultimasNotas } from './rules.js';

export const ESTADO_PENDIENTE = ESTADO_RECOMENDACION.PENDIENTE;
export const ORIGEN_IA = 'ia';
export const LARGO_MAXIMO_MOTIVO = 300;

// Datos que salen hacia el servicio de IA. Nunca incluye nombres, correos, cursos ni establecimientos.
// El servidor local reemplaza cada id de estudiante por un seudónimo antes de enviarlo al modelo.
export function construirPayloadIA({ estudiantes, resultados, recursos }) {
  const conNecesidad = estudiantes
    .map((e) => ({
      id: e.id,
      notas: [...ultimasNotas(resultados, e.id).values()]
        .map((r) => ({ asignaturaId: r.asignaturaId, nota: r.nota, periodo: r.periodo })),
    }))
    .filter((e) => e.notas.some((n) => n.nota < Resultado.APROBACION));

  return {
    estudiantes: conNecesidad,
    recursos: recursos
      .filter((r) => r.estado === 'aprobado')
      .map((r) => ({ id: r.id, asignaturaId: r.asignaturaId, tipo: r.tipo })),
  };
}

// Revisa cada sugerencia antes de guardarla. Descarta lo que no cumple y no cambia nada más.
export function validarRespuestaIA(respuesta, { estudiantesPermitidos, recursosPermitidos }) {
  const lista = Array.isArray(respuesta?.sugerencias) ? respuesta.sugerencias : [];
  const vistos = new Set();
  const validas = [];
  let descartadas = 0;

  lista.forEach((s) => {
    const motivo = typeof s?.motivo === 'string' ? s.motivo.trim() : '';
    const clave = `${s?.estudianteId}|${s?.recursoId}`;
    const ok = estudiantesPermitidos.has(s?.estudianteId)
      && recursosPermitidos.has(s?.recursoId)
      && motivo.length > 0
      && motivo.length <= LARGO_MAXIMO_MOTIVO
      && !vistos.has(clave);
    if (!ok) {
      descartadas += 1;
      return;
    }
    vistos.add(clave);
    validas.push({ estudianteId: s.estudianteId, recursoId: s.recursoId, motivo });
  });

  return { validas, descartadas };
}
