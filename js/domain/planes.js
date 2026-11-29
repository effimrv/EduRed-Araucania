// Planes de mejora generados con IA. Puro: sin red ni DOM.
// Un plan nace como "borrador", lo revisa un docente y solo un plan aprobado llega a la estudiante.

import { Resultado } from './models.js';
import { ultimasNotas } from './rules.js';

export const ESTADO_BORRADOR = 'borrador';
export const ESTADO_APROBADO = 'aprobado';
export const ESTADO_DESCARTADO = 'descartado';
export const ORIGEN_IA = 'ia';
export const DIAS_ENTRE_PLANES = 7;   // como máximo un plan nuevo por estudiante en ese lapso
export const MAX_PASOS = 3;           // pasos por plan
export const LARGO_DESCRIPCION = 200;
export const ESTUDIANTES_POR_LOTE = 5; // una respuesta con más planes se corta por el límite de tokens

// Solo se envían las asignaturas bajo 4,0 y los recursos aprobados. Sin nombres ni otros datos personales.
export function construirPayloadPlanes({ estudiantes, resultados, recursos }) {
  const conApoyo = estudiantes
    .map((e) => ({
      id: e.id,
      notas: [...ultimasNotas(resultados, e.id).values()]
        .filter((r) => r.nota < Resultado.APROBACION)
        .map((r) => ({ asignaturaId: r.asignaturaId, nota: r.nota, periodo: r.periodo })),
    }))
    .filter((e) => e.notas.length > 0);
  return {
    estudiantes: conApoyo,
    recursos: recursos
      .filter((r) => r.estado === 'aprobado')
      .map((r) => ({ id: r.id, asignaturaId: r.asignaturaId, tipo: r.tipo })),
  };
}

// Revisa cada plan y cada paso. Descarta lo que no cumple y nunca aprueba nada.
export function validarRespuestaPlanes(respuesta, { estudiantesPermitidos, asignaturasPermitidas, recursosPermitidos }) {
  const lista = Array.isArray(respuesta?.planes) ? respuesta.planes : [];
  const planes = [];
  let descartados = 0;

  lista.forEach((plan) => {
    const pasosValidos = (Array.isArray(plan?.pasos) ? plan.pasos : [])
      .filter((p) => asignaturasPermitidas.get(plan?.estudianteId)?.has(p?.asignaturaId)
        && (p?.recursoId === null || p?.recursoId === undefined || recursosPermitidos.has(p.recursoId))
        && typeof p?.titulo === 'string' && p.titulo.trim().length > 0 && p.titulo.trim().length <= 80
        && typeof p?.descripcion === 'string' && p.descripcion.trim().length > 0
        && p.descripcion.trim().length <= LARGO_DESCRIPCION)
      .slice(0, MAX_PASOS)
      .map((p) => ({
        asignaturaId: p.asignaturaId,
        titulo: p.titulo.trim(),
        descripcion: p.descripcion.trim(),
        recursoId: p.recursoId ?? null,
      }));

    if (estudiantesPermitidos.has(plan?.estudianteId) && pasosValidos.length > 0) {
      planes.push({ estudianteId: plan.estudianteId, pasos: pasosValidos });
    } else {
      descartados += 1;
    }
  });

  return { planes, descartados };
}
