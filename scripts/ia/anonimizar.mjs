// Seudonimización: cada estudiante sale hacia el modelo con un código que solo el servidor puede
// relacionar con su id. El secreto vive en .env; sin él no se puede volver a identificar.

import { createHmac } from 'node:crypto';

export function seudonimo(secreto, estudianteId) {
  return `e-${createHmac('sha256', secreto).update(estudianteId).digest('hex').slice(0, 16)}`;
}

// Devuelve lo que sale hacia el modelo y un mapa seudónimo → id, que existe solo en memoria
// para esta petición y nunca se envía fuera del servidor.
export function anonimizarPayload(payload, secreto) {
  const mapa = new Map();
  const estudiantes = payload.estudiantes.map((e) => {
    const codigo = seudonimo(secreto, e.id);
    if (mapa.has(codigo)) throw new Error('Colisión de seudónimos: revisa IA_SECRETO_SEUDONIMOS.');
    mapa.set(codigo, e.id);
    return {
      estudiante: codigo,
      notas: e.notas.map((n) => ({ asignatura: n.asignaturaId, nota: n.nota, periodo: n.periodo })),
    };
  });
  const recursos = payload.recursos.map((r) => ({ id: r.id, asignatura: r.asignaturaId, tipo: r.tipo }));
  return { externo: { estudiantes, recursos }, mapa };
}
