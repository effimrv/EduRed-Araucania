// Búsqueda de cuentas. Cada rol vive en su propia tabla (estudiantes, apoderados, docentes, directivos).
// Quien llama solo necesita un repositorio con todos/buscar/filtrar (Almacen o Repositorio).

export const TABLAS_USUARIO = ['estudiantes', 'apoderados', 'docentes', 'directivos'];

// Devuelve { coleccion, usuario } de la cuenta con ese id, o null.
export function localizarUsuario(repo, id) {
  for (const coleccion of TABLAS_USUARIO) {
    const usuario = repo.buscar(coleccion, id);
    if (usuario) return { coleccion, usuario };
  }
  return null;
}

export function buscarUsuario(repo, id) {
  return localizarUsuario(repo, id)?.usuario ?? null;
}

export function cuentaPorCorreo(repo, correo) {
  const buscado = String(correo ?? '').trim().toLowerCase();
  for (const coleccion of TABLAS_USUARIO) {
    const usuario = repo.filtrar(coleccion, (u) => u.correo === buscado)[0];
    if (usuario) return { coleccion, usuario };
  }
  return null;
}

// Cursos que un usuario tiene a su cargo (docente) o al que pertenece (estudiante).
export function cursosDe(repo, usuario) {
  if (!usuario) return [];
  if (usuario.rol === 'estudiante') return usuario.cursoId ? [usuario.cursoId] : [];
  if (usuario.rol === 'docente') {
    const ids = repo.filtrar('asignaciones', (a) => a.docenteId === usuario.id && a.estado === 'activa').map((a) => a.cursoId);
    return [...new Set(ids)];
  }
  return [];
}

// Establecimiento de una cuenta. La apoderada no tiene uno propio: se toma del de su hijo o hija.
export function establecimientoDe(repo, usuario) {
  if (!usuario) return null;
  if (usuario.establecimientoId) return usuario.establecimientoId;
  if (usuario.rol === 'apoderado') {
    const hijo = usuario.estudianteIds.map((id) => repo.buscar('estudiantes', id)).find(Boolean);
    return hijo?.establecimientoId ?? null;
  }
  return null;
}

// Todas las cuentas del repositorio, de cualquier rol.
export function todosLosUsuarios(repo) {
  return TABLAS_USUARIO.flatMap((coleccion) => repo.todos(coleccion));
}
