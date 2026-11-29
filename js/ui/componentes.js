// Piezas reutilizables de interfaz. Todo texto de usuario pasa por esc() antes de mostrarse.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

export function badge(texto, variante = '') {
  return `<span class="badge ${variante}">${esc(texto)}</span>`;
}

export function estadoRecurso(estado) {
  const mapa = {
    aprobado: ['Aprobado', 'ok'],
    pendiente: ['Pendiente de aprobación', 'alerta'],
    rechazado: ['Rechazado', 'peligro'],
  };
  const [texto, variante] = mapa[estado] ?? [estado, ''];
  return badge(texto, variante);
}

export function kpi(etiqueta, valor) {
  return `<div class="tarjeta kpi"><div class="valor">${esc(valor)}</div><div class="etiqueta">${esc(etiqueta)}</div></div>`;
}

export function vacio(texto) {
  return `<div class="vacio">${esc(texto)}</div>`;
}

export function encabezado(titulo, subtitulo = '', acciones = '') {
  return `
    <header class="encabezado-vista">
      <div>
        <h1>${esc(titulo)}</h1>
        ${subtitulo ? `<p class="suave">${esc(subtitulo)}</p>` : ''}
      </div>
      ${acciones ? `<div class="acciones">${acciones}</div>` : ''}
    </header>`;
}

// columnas: [{ titulo, valor: (fila) => string-html }]
export function tabla(columnas, filas) {
  if (filas.length === 0) return vacio('Todavía no hay registros aquí.');
  const cabecera = columnas.map((c) => `<th>${esc(c.titulo)}</th>`).join('');
  const cuerpo = filas.map((fila) => {
    const celdas = columnas
      .map((c) => `<td data-etiqueta="${esc(c.titulo)}">${c.valor(fila)}</td>`)
      .join('');
    return `<tr>${celdas}</tr>`;
  }).join('');
  return `<div class="tabla-wrap"><table><thead><tr>${cabecera}</tr></thead><tbody>${cuerpo}</tbody></table></div>`;
}

// Mensajes cortos: notificación pequeña que desaparece sola.
// Mensajes largos: tarjeta centrada que hay que cerrar, para que se puedan leer bien.
export function toast(mensaje, tipo = '') {
  if (mensaje.length > 90) return avisoCentral(mensaje, tipo);
  const zona = document.querySelector('.toast-zona');
  if (!zona) return;
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.setAttribute('role', 'status');
  el.textContent = mensaje;
  zona.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

export function avisoCentral(mensaje, tipo = '') {
  document.querySelector('.aviso-central')?.remove();
  const capa = document.createElement('div');
  capa.className = `aviso-central ${tipo}`;
  capa.innerHTML = `
    <div class="aviso-central-caja" role="alertdialog" aria-modal="true" aria-labelledby="aviso-central-texto">
      <p id="aviso-central-texto">${esc(mensaje)}</p>
      <button type="button" class="primario" data-cerrar-aviso>Entendido</button>
    </div>`;
  const cerrar = () => {
    capa.remove();
    document.removeEventListener('keydown', alTeclear);
  };
  const alTeclear = (evento) => { if (evento.key === 'Escape') cerrar(); };
  capa.querySelector('[data-cerrar-aviso]').addEventListener('click', cerrar);
  capa.addEventListener('click', (evento) => { if (evento.target === capa) cerrar(); });
  document.addEventListener('keydown', alTeclear);
  document.body.appendChild(capa);
  capa.querySelector('[data-cerrar-aviso]').focus();
}

export function formatearFecha(iso) {
  return new Date(iso).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
}

export function descargar(nombre, contenido, tipo = 'text/csv;charset=utf-8') {
  const blob = new Blob([contenido], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Confirmación centrada: devuelve una promesa que se resuelve en true (confirmar) o false (cancelar).
export function confirmarCentral(mensaje, textoConfirmar = 'Confirmar') {
  document.querySelector('.aviso-central')?.remove();
  return new Promise((resolver) => {
    const capa = document.createElement('div');
    capa.className = 'aviso-central';
    capa.innerHTML = `
      <div class="aviso-central-caja confirmacion" role="alertdialog" aria-modal="true" aria-labelledby="aviso-central-texto">
        <div class="confirmacion-icono" aria-hidden="true">?</div>
        <p id="aviso-central-texto">${esc(mensaje)}</p>
        <div class="aviso-central-acciones">
          <button type="button" class="secundario" data-cancelar>Cancelar</button>
          <button type="button" class="primario" data-confirmar>${esc(textoConfirmar)}</button>
        </div>
      </div>`;
    const cerrar = (valor) => {
      capa.remove();
      document.removeEventListener('keydown', alTeclear);
      resolver(valor);
    };
    const alTeclear = (evento) => { if (evento.key === 'Escape') cerrar(false); };
    capa.querySelector('[data-cancelar]').addEventListener('click', () => cerrar(false));
    capa.querySelector('[data-confirmar]').addEventListener('click', () => cerrar(true));
    document.addEventListener('keydown', alTeclear);
    document.body.appendChild(capa);
    capa.querySelector('[data-confirmar]').focus();
  });
}

// Pide un texto corto en un aviso centrado. Devuelve el texto escrito, o null si se cancela.
export function pedirMotivoCentral(titulo, etiqueta, textoConfirmar = 'Enviar') {
  document.querySelector('.aviso-central')?.remove();
  return new Promise((resolver) => {
    const capa = document.createElement('div');
    capa.className = 'aviso-central';
    capa.innerHTML = `
      <form class="aviso-central-caja aviso-central-form" role="dialog" aria-modal="true" aria-labelledby="aviso-central-texto">
        <p id="aviso-central-texto"><strong>${esc(titulo)}</strong></p>
        <label class="aviso-central-campo">${esc(etiqueta)}
          <textarea name="motivo" rows="3" required minlength="10" maxlength="300"></textarea>
        </label>
        <div class="aviso-central-acciones">
          <button type="button" class="fantasma" data-cancelar>Cancelar</button>
          <button type="submit" class="primario">${esc(textoConfirmar)}</button>
        </div>
      </form>`;
    const cerrar = (valor) => {
      capa.remove();
      document.removeEventListener('keydown', alTeclear);
      resolver(valor);
    };
    const alTeclear = (evento) => { if (evento.key === 'Escape') cerrar(null); };
    capa.querySelector('[data-cancelar]').addEventListener('click', () => cerrar(null));
    capa.querySelector('form').addEventListener('submit', (evento) => {
      evento.preventDefault();
      cerrar(new FormData(evento.target).get('motivo').trim());
    });
    document.addEventListener('keydown', alTeclear);
    document.body.appendChild(capa);
    capa.querySelector('textarea').focus();
  });
}
