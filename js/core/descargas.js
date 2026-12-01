// Recursos guardados en este equipo para usarlos sin conexión.
// Cada equipo tiene un límite de espacio, medido con el tamaño comprimido de cada recurso.

import { tamanoKbDe, ValidationError } from '../domain/models.js';

export const CLAVE_DESCARGAS = 'edured:descargas';
export const LIMITE_DESCARGAS_KB = 5 * 1024;

export class Descargas {
  constructor(storage, limiteKb = LIMITE_DESCARGAS_KB) {
    this.storage = storage;
    this.limiteKb = limiteKb;
  }

  listar() {
    try {
      return JSON.parse(this.storage.getItem(CLAVE_DESCARGAS) ?? '[]');
    } catch {
      return [];
    }
  }

  _escribir(lista) {
    this.storage.setItem(CLAVE_DESCARGAS, JSON.stringify(lista));
  }

  tiene(id) {
    return this.listar().some((r) => r.id === id);
  }

  kbUsados() {
    return this.listar().reduce((acc, r) => acc + tamanoKbDe(r), 0);
  }

  agregar(recurso) {
    if (this.tiene(recurso.id)) return;
    const tamano = tamanoKbDe(recurso);
    if (this.kbUsados() + tamano > this.limiteKb) {
      throw new ValidationError('No hay espacio en este equipo. Quita algún recurso guardado para liberar espacio.');
    }
    const copia = {
      id: recurso.id,
      titulo: recurso.titulo,
      tipo: recurso.tipo,
      nivel: recurso.nivel,
      asignaturaId: recurso.asignaturaId,
      estado: recurso.estado,
      contenido: recurso.contenido ?? '',
      enlace: recurso.enlace ?? '',
      descargadoEn: new Date().toISOString(),
    };
    this._escribir([...this.listar(), copia]);
  }

  quitar(id) {
    this._escribir(this.listar().filter((r) => r.id !== id));
  }
}
