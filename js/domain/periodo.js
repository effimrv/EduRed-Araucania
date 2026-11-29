// Periodo académico activo: el más reciente de las notas registradas.
// Así el texto de los informes sigue al dato real y no hace falta cambiarlo a mano cada semestre.

export const PERIODO_RESPALDO = '2026-1';

export function periodoActual(resultados) {
  const periodos = resultados.map((r) => r.periodo).filter(Boolean).sort();
  return periodos.length ? periodos[periodos.length - 1] : PERIODO_RESPALDO;
}
