// Vencimiento de sesión por inactividad. La sesión se cierra si pasan MINUTOS_INACTIVIDAD
// sin clics, teclas ni envíos de formularios.

export const MINUTOS_INACTIVIDAD = 30;

export function sesionVencida(ultimaActividad, ahora = Date.now(), minutos = MINUTOS_INACTIVIDAD) {
  if (!ultimaActividad) return true;
  return ahora - Number(ultimaActividad) > minutos * 60_000;
}
