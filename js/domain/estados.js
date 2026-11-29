// Estados de las recomendaciones, en un solo lugar.
// Los valores se guardan en los datos: no cambiarlos sin migrar los registros existentes.

export const ESTADO_RECOMENDACION = Object.freeze({
  // Visible para la estudiante: recomendación por reglas, o sugerencia de IA aprobada por un docente.
  SUGERIDA: 'sugerida',
  // La estudiante la marcó como vista.
  VISTA: 'vista',
  // Descartada por la estudiante o por un docente. No bloquea que se vuelva a proponer.
  DESCARTADA: 'descartada',
  // Sugerencia de IA sin revisar. Solo la ve el docente; la estudiante nunca la ve.
  PENDIENTE: 'pendiente_revision',
});

export const ESTADOS_RECOMENDACION = Object.freeze(Object.values(ESTADO_RECOMENDACION));

export const ETIQUETA_ESTADO_RECOMENDACION = Object.freeze({
  sugerida: 'Sugerida',
  vista: 'Vista',
  descartada: 'Descartada',
  pendiente_revision: 'Por revisar',
});
