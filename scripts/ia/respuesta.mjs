// Interpreta la respuesta del modelo. Acepta JSON aunque venga dentro de un bloque de código
// y descarta todo lo que no tenga el formato esperado.

export function extraerJSON(texto) {
  const inicio = texto.indexOf('{');
  const fin = texto.lastIndexOf('}');
  if (inicio === -1 || fin <= inicio) return null;
  try {
    return JSON.parse(texto.slice(inicio, fin + 1));
  } catch {
    return null;
  }
}

export function interpretarRespuesta(texto, { mapa, recursosIds }) {
  const json = extraerJSON(texto);
  if (!json || !Array.isArray(json.sugerencias)) return { sugerencias: [], formatoValido: false };
  const sugerencias = json.sugerencias
    .map((s) => ({
      estudianteId: mapa.get(s?.estudiante),
      recursoId: s?.recurso,
      motivo: typeof s?.motivo === 'string' ? s.motivo.trim().slice(0, 300) : '',
    }))
    .filter((s) => s.estudianteId && recursosIds.has(s.recursoId) && s.motivo);
  return { sugerencias, formatoValido: true };
}
