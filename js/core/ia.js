// Cliente de la IA. Solo habla con el servidor local (/api, mismo origen): la clave de API nunca
// llega al navegador. Si el servidor no está, la app usa las recomendaciones por reglas.

export async function pedirSugerenciasIA(payload) {
  const respuesta = await fetch('/api/sugerencias-ia', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(35000),
  });
  if (respuesta.status === 404) {
    throw new Error('El servidor local está desactualizado: reinícialo con Ctrl+C y npm start.');
  }
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(datos.error ?? 'La IA no respondió.');
  return datos;
}

export async function estadoIA() {
  try {
    const respuesta = await fetch('/api/estado-ia');
    return await respuesta.json();
  } catch {
    return { disponible: false, motivo: 'No hay servidor local activo (npm start).' };
  }
}

// Planes de mejora: misma regla que las sugerencias (solo el servidor local, sin claves en el navegador).
export async function pedirPlanesIA(payload) {
  const respuesta = await fetch('/api/planes-ia', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(35000),
  });
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw new Error(datos.error ?? 'La IA no respondió.');
  return datos;
}
