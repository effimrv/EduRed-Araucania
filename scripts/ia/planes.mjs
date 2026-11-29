// Interpreta la respuesta de la IA para planes de mejora. Mismo criterio que respuesta.mjs:
// acepta JSON aunque venga en un bloque de código y descarta lo que no tiene el formato esperado.
import { extraerJSON } from './respuesta.mjs';

export const LARGO_PASO = { titulo: 80, descripcion: 200 };

export function interpretarPlanes(texto, { mapa, recursosIds, asignaturasPorEstudiante }) {
  const json = extraerJSON(texto);
  if (!json || !Array.isArray(json.planes)) return { planes: [], formatoValido: false };
  const recorte = (valor, largo) => (typeof valor === 'string' ? valor.trim().slice(0, largo) : '');
  const planes = json.planes
    .map((p) => {
      const estudianteId = mapa.get(p?.estudiante);
      const permitidas = asignaturasPorEstudiante.get(estudianteId) ?? new Set();
      const pasos = (Array.isArray(p?.pasos) ? p.pasos : [])
        .map((s) => ({
          asignaturaId: s?.asignatura,
          titulo: recorte(s?.titulo, LARGO_PASO.titulo),
          descripcion: recorte(s?.descripcion, LARGO_PASO.descripcion),
          recursoId: s?.recurso ?? null,
        }))
        .filter((s) => permitidas.has(s.asignaturaId) && s.titulo && s.descripcion
          && (s.recursoId === null || recursosIds.has(s.recursoId)))
        .slice(0, 3);
      return { estudianteId, pasos };
    })
    .filter((p) => p.estudianteId && p.pasos.length > 0)
    .map(({ estudianteId, pasos }) => ({ estudianteId, pasos }));
  return { planes, formatoValido: true };
}
