// Vistas de la plataforma. Cada vista recibe el contexto de sesión y devuelve HTML.
// Las acciones (botones y formularios) se resuelven en app.js con data-action / data-form.

import { ESTADO_RECOMENDACION } from '../domain/estados.js';
import { PERMISOS, puede, estudiantesVisibles } from '../core/rbac.js';
import { construirInforme, aCSV, filtrarInforme, resumenInforme, UMBRAL_ASISTENCIA } from '../domain/reports.js';
import * as S from '../domain/servicios.js';
import { resultadosConPeriodo, ultimasNotas } from '../domain/rules.js';
import { Resultado, tamanoKbDe } from '../domain/models.js';
import { buscarUsuario, cursosDe, establecimientoDe, todosLosUsuarios } from '../core/usuarios.js';
import { ESTADO_PENDIENTE, ORIGEN_IA } from '../domain/ia.js';
import { ESTADO_BORRADOR } from '../domain/planes.js';
import { periodoActual } from '../domain/periodo.js';
import { MANUALES } from '../domain/manuales.js';
import { badge, descargar, encabezado, esc, estadoRecurso, formatearFecha, kpi, tabla, vacio } from './componentes.js';

export const NIVELES = ['4° básico'];

// ---------- Utilidades de datos ----------

export function nombreDe(almacen, id) {
  return buscarUsuario(almacen, id)?.nombre ?? 'Sin nombre';
}

// Nombre corto para tablas angostas (la cuadrícula de notas).
function asignaturaCorta(nombre) {
  return nombre.replace('Historia, geografía y ciencias sociales', 'Historia y Cs. Sociales');
}

// Asignaturas que el docente dicta (en cualquiera de sus cursos). Para el resto de roles, todas.
function asignaturasDelDocente(usuario, almacen) {
  const todas = almacen.todos('asignaturas');
  if (usuario.rol !== 'docente') return todas;
  const suyas = new Set(S.asignacionesDelDocente(usuario, almacen).map((a) => a.asignaturaId));
  return todas.filter((a) => suyas.has(a.id));
}

function asignaturaDe(almacen, id) {
  return almacen.buscar('asignaturas', id)?.nombre ?? '—';
}

function opciones(lista, valorActual = '') {
  return lista.map((o) => `<option value="${esc(o.value)}" ${o.value === valorActual ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
}

function cursoDe(almacen, usuario) {
  const cursos = almacen.todos('cursos');
  return cursosDe(almacen, usuario).map((id) => cursos.find((c) => c.id === id)?.nombre).filter(Boolean).join(', ') || '—';
}

// ---------- Inicio ----------

// Una nota bajo la aprobación (4,0) marca al estudiante como “en riesgo”.
const LIMITE_RIESGO = Resultado.APROBACION;

function notasDe(almacen, estudianteId) {
  const asignaturas = new Map(almacen.todos('asignaturas').map((a) => [a.id, a.nombre]));
  return [...ultimasNotas(resultadosConPeriodo(almacen), estudianteId).values()]
    .map((r) => ({ asignatura: asignaturas.get(r.asignaturaId) ?? '—', nota: r.nota, periodo: r.periodo }))
    .sort((a, b) => a.asignatura.localeCompare(b.asignatura));
}

function promedioDe(notas) {
  if (notas.length === 0) return null;
  return notas.reduce((acc, n) => acc + n.nota, 0) / notas.length;
}

function asistenciaDe(almacen, estudianteId) {
  const registros = almacen.filtrar('asistencias', (a) => a.estudianteId === estudianteId);
  if (registros.length === 0) return null;
  return Math.round((registros.filter((a) => a.presente).length / registros.length) * 100);
}

function formatoNota(n) {
  return n === null || n === undefined ? '—' : n.toFixed(1).replace('.', ',');
}

// Color de las notas, igual en todas las vistas: 6,0 o más verde; de 4,0 a 5,9 azul; menos de 4,0 rojo.
export function badgeNota(nota) {
  if (nota === null || nota === undefined) return '—';
  const valor = Math.round(nota * 10) / 10;
  const variante = valor >= 6 ? 'ok' : valor >= LIMITE_RIESGO ? 'primario' : 'peligro';
  return badge(formatoNota(valor), variante);
}

function actividadReciente(almacen, usuario, visibles, limite = 6) {
  const ids = new Set(visibles.map((e) => e.id));
  const items = [];
  almacen.todos('recursos').forEach((r) => {
    if (usuario.rol === 'estudiante' || usuario.rol === 'apoderado') {
      if (r.estado !== 'aprobado') return;
    }
    items.push({ fecha: r.creadoEn, texto: `Recurso "${r.titulo}" · ${r.estado}` });
  });
  // Estudiante y apoderada: solo tutorías de los cursos de su alcance.
  const cursosDelAlcance = usuario.rol === 'estudiante' ? cursosDe(almacen, usuario)
    : usuario.rol === 'apoderado' ? visibles.map((e) => e.cursoId)
    : null;
  almacen.todos('tutorias').filter((t) => !cursosDelAlcance || cursosDelAlcance.includes(t.cursoId)).forEach((t) => {
    const curso = almacen.buscar('cursos', t.cursoId)?.nombre;
    items.push({
      fecha: t.inicio,
      texto: `Tutoría "${t.titulo}"${curso ? ` · ${curso}` : ''} ${Date.parse(t.inicio) < Date.now() ? 'realizada' : 'programada'}`,
    });
  });
  almacen.todos('recomendaciones')
    .filter((r) => ids.has(r.estudianteId))
    .forEach((r) => items.push({ fecha: r.creadoEn, texto: `Recomendación para ${nombreDe(almacen, r.estudianteId)}` }));
  almacen.todos('asistencias')
    .filter((a) => ids.has(a.estudianteId))
    .forEach((a) => items.push({ fecha: a.fecha, texto: `Asistencia de ${nombreDe(almacen, a.estudianteId)}: ${a.presente ? 'presente' : 'ausente'}` }));
  return items.sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).slice(0, limite);
}

function listaActividad(items) {
  if (items.length === 0) return vacio('Todavía no hay actividad para mostrar.');
  return `<ul class="lista-actividad">${items.map((i) => `
    <li><span class="punto-act"></span><div><div>${esc(i.texto)}</div><small class="suave">${esc(formatearFecha(i.fecha))}</small></div></li>`).join('')}</ul>`;
}

function proximasTutorias(almacen, usuario, limite = 3) {
  const ahora = Date.now();
  const cursosDelAlcance = usuario.rol === 'apoderado'
    ? estudiantesVisibles(usuario, almacen).map((e) => e.cursoId)
    : cursosDe(almacen, usuario);
  return almacen.todos('tutorias')
    .filter((t) => Date.parse(t.inicio) >= ahora)
    .filter((t) => (usuario.rol === 'estudiante' || usuario.rol === 'apoderado' ? cursosDelAlcance.includes(t.cursoId) : true))
    .sort((a, b) => a.inicio.localeCompare(b.inicio))
    .slice(0, limite);
}

function bloqueTutorias(almacen, usuario) {
  const lista = proximasTutorias(almacen, usuario);
  return lista.length
    ? lista.map((t) => `
        <div class="fila-simple">
          <div><strong>${esc(t.titulo)}</strong>
          <div class="suave">${esc(asignaturaDe(almacen, t.asignaturaId))} · ${esc(formatearFecha(t.inicio))}</div></div>
        </div>`).join('')
    : vacio('No hay tutorías programadas.');
}

function filasNotas(notas) {
  if (notas.length === 0) return vacio('Todavía no hay notas registradas.');
  return notas.map((n) => `
    <div class="fila-simple">
      <span>${esc(asignaturaCorta(n.asignatura))}</span>
      ${badgeNota(n.nota)}
    </div>`).join('');
}

function encabezadoInicio(usuario, almacen) {
  const saludo = usuario.nombre.split(' ')[0];
  const frase = {
    estudiante: 'Revisa tu avance, tus próximas tutorías y lo que te recomiendan.',
    apoderado: 'Aquí ves el avance de tu hijo o hija, con notas, asistencia y recomendaciones.',
    docente: 'Aprueba recursos, organiza tutorías y revisa qué estudiantes necesitan apoyo.',
    directivo: 'Visión general del establecimiento: rendimiento, asistencia y estudiantes en riesgo.',
  }[usuario.rol];
  const establecimiento = almacen.buscar('establecimientos', establecimientoDe(almacen, usuario))?.nombre ?? '—';
  return `
    <section class="hero">
      <h1>Hola, ${esc(saludo)}</h1>
      <p>${esc(frase)}</p>
      <div class="chips">
        ${badge(etiquetaRol(usuario.rol), '')}
        ${badge(establecimiento, '')}
      </div>
    </section>`;
}

function etiquetaRol(rol) {
  return { estudiante: 'Estudiante', apoderado: 'Apoderado', docente: 'Docente', directivo: 'Equipo directivo' }[rol] ?? rol;
}

function inicioEstudiante(ctx) {
  const { usuario, almacen } = ctx;
  const notas = notasDe(almacen, usuario.id);
  const prom = promedioDe(notas);
  const asist = asistenciaDe(almacen, usuario.id);
  const recs = almacen.filtrar('recomendaciones', (r) => r.estudianteId === usuario.id && r.estado === ESTADO_RECOMENDACION.SUGERIDA);
  const recursos = almacen.todos('recursos');
  return `
    ${encabezadoInicio(usuario, almacen)}
    <section class="grid kpis">
      ${kpi('Promedio', formatoNota(prom))}
      ${kpi('Asistencia', asist === null ? '—' : asist + '%')}
      ${kpi('Recomendaciones', recs.length)}
      ${kpi('Recursos disponibles', recursos.filter((r) => r.estado === 'aprobado').length)}
    </section>
    <section class="grid dos" style="margin-top:var(--gutter)">
      <div class="tarjeta"><h2>Mis notas</h2><p class="suave">Periodo ${esc(periodoActual(resultadosConPeriodo(almacen)))}</p>${filasNotas(notas)}</div>
      <div class="tarjeta"><h2>Recomendado para ti</h2>${recs.length
        ? recs.map((r) => `<div class="fila-simple">
              <div><strong>${esc(recursos.find((x) => x.id === r.recursoId)?.titulo ?? 'Recurso')}</strong>
              <div class="suave">${esc(r.motivo)}</div></div>
              ${r.origen === ORIGEN_IA ? badge('Con IA · revisada', 'primario') : badge('Por reglas')}
            </div>`).join('')
        : vacio('No tienes recomendaciones por ahora. ¡Buen trabajo!')}</div>
      <div class="tarjeta"><h2>Próximas tutorías</h2>${bloqueTutorias(almacen, usuario)}</div>
      <div class="tarjeta ancho-completo"><h2>Actividad reciente</h2>${listaActividad(actividadReciente(almacen, usuario, [usuario]))}</div>
    </section>`;
}

function inicioApoderado(ctx) {
  const { usuario, almacen } = ctx;
  const hijos = estudiantesVisibles(usuario, almacen);
  const tarjetas = hijos.map((h) => {
    const notas = notasDe(almacen, h.id);
    const prom = promedioDe(notas);
    const asist = asistenciaDe(almacen, h.id);
    return `
      <div class="tarjeta">
        <h2>${esc(h.nombre)}</h2>
        <p class="suave">${esc(cursoDe(almacen, h))}</p>
        <div class="grid kpis" style="margin:.75rem 0">
          ${kpi('Promedio', formatoNota(prom))}
          ${kpi('Asistencia', asist === null ? '—' : asist + '%')}
        </div>
        <h3>Notas</h3><p class="suave">Periodo ${esc(periodoActual(resultadosConPeriodo(almacen)))}</p>${filasNotas(notas)}
      </div>`;
  }).join('');
  return `
    ${encabezadoInicio(usuario, almacen)}
    <section class="grid dos">${tarjetas || vacio('No hay estudiantes asociados a tu cuenta.')}</section>
    <section class="grid dos" style="margin-top:var(--gutter)">
      <div class="tarjeta"><h2>Próximas tutorías</h2>${bloqueTutorias(almacen, usuario)}</div>
      <div class="tarjeta ancho-completo"><h2>Actividad reciente</h2>${listaActividad(actividadReciente(almacen, usuario, hijos))}</div>
    </section>`;
}

function inicioDocente(ctx) {
  const { usuario, almacen } = ctx;
  const visibles = estudiantesVisibles(usuario, almacen);
  const pendientes = almacen.filtrar('recursos', (r) => r.estado === 'pendiente' && r.creadoPorDocenteId !== usuario.id);
  const enRiesgo = visibles
    .map((e) => ({ e, prom: promedioDe(notasDe(almacen, e.id)) }))
    .filter((x) => x.prom !== null && x.prom < LIMITE_RIESGO);
  const misTutorias = almacen.todos('tutorias').filter((t) => t.docenteId === usuario.id);
  return `
    ${encabezadoInicio(usuario, almacen)}
    <section class="grid kpis">
      ${kpi('Estudiantes a cargo', visibles.length)}
      ${kpi('Por aprobar', pendientes.length)}
      ${kpi('En riesgo (promedio menor a 4,0)', enRiesgo.length)}
      ${kpi('Mis tutorías', misTutorias.length)}
    </section>
    <section class="grid dos" style="margin-top:var(--gutter)">
      <div class="tarjeta"><h2>Recursos por aprobar</h2>${pendientes.length
        ? pendientes.map((r) => `<div class="fila-simple"><span>${esc(r.titulo)}</span>${badge(r.tipo)}</div>`).join('')
        : vacio('No hay recursos esperando aprobación.')}</div>
      <div class="tarjeta"><h2>Estudiantes que necesitan apoyo</h2>${enRiesgo.length
        ? enRiesgo.map((x) => `<div class="fila-simple"><span>${esc(x.e.nombre)}</span>${badgeNota(x.prom)}</div>`).join('')
        : vacio('Ningún estudiante está bajo el umbral.')}</div>
      <div class="tarjeta"><h2>Próximas tutorías</h2>${bloqueTutorias(almacen, usuario)}</div>
      <div class="tarjeta ancho-completo"><h2>Actividad reciente</h2>${listaActividad(actividadReciente(almacen, usuario, visibles))}</div>
    </section>`;
}

function inicioDirectivo(ctx) {
  const { usuario, almacen } = ctx;
  const visibles = estudiantesVisibles(usuario, almacen);
  const notas = almacen.todos('resultados').filter((r) => visibles.some((e) => e.id === r.estudianteId));
  const prom = promedioDe(notas.map((n) => ({ nota: n.nota })));
  const asistencias = almacen.todos('asistencias').filter((a) => visibles.some((e) => e.id === a.estudianteId));
  const pct = asistencias.length ? Math.round((asistencias.filter((a) => a.presente).length / asistencias.length) * 100) : null;
  const asignaturas = almacen.todos('asignaturas');
  const porAsignatura = asignaturas.map((a) => {
    const lista = notas.filter((n) => n.asignaturaId === a.id);
    return { nombre: a.nombre, prom: promedioDe(lista.map((n) => ({ nota: n.nota }))) };
  }).filter((x) => x.prom !== null);
  const enRiesgo = visibles.filter((e) => {
    const p = promedioDe(notasDe(almacen, e.id));
    return p !== null && p < LIMITE_RIESGO;
  });
  return `
    ${encabezadoInicio(usuario, almacen)}
    <section class="grid kpis">
      ${kpi('Estudiantes', visibles.length)}
      ${kpi('Promedio general', formatoNota(prom))}
      ${kpi('Asistencia general', pct === null ? '—' : pct + '%')}
      ${kpi('En riesgo', enRiesgo.length)}
    </section>
    <section class="grid dos" style="margin-top:var(--gutter)">
      <div class="tarjeta"><h2>Rendimiento por asignatura</h2>${porAsignatura.length
        ? porAsignatura.map((x) => `<div class="fila-simple"><span>${esc(x.nombre)}</span>${badgeNota(x.prom)}</div>`).join('')
        : vacio('Todavía no hay notas.')}</div>
      <div class="tarjeta"><h2>Próximas tutorías</h2>${bloqueTutorias(almacen, usuario)}</div>
      <div class="tarjeta"><h2>Estudiantes que necesitan apoyo</h2>${enRiesgo.length
        ? enRiesgo.map((e) => `<div class="fila-simple"><span>${esc(e.nombre)}</span>${badgeNota(promedioDe(notasDe(almacen, e.id)))}</div>`).join('')
        : vacio('Ningún estudiante está bajo el umbral.')}</div>
      <div class="tarjeta ancho-completo"><h2>Actividad reciente</h2>${listaActividad(actividadReciente(almacen, usuario, visibles))}</div>
    </section>`;
}

export function vistaInicio(ctx) {
  const { usuario } = ctx;
  switch (usuario.rol) {
    case 'estudiante': return inicioEstudiante(ctx);
    case 'apoderado': return inicioApoderado(ctx);
    case 'docente': return inicioDocente(ctx);
    case 'directivo': return inicioDirectivo(ctx);
    default: return vacio('Sin contenido para este rol.');
  }
}

// ---------- Biblioteca ----------

const formatoKb = (kb) => `${Number(kb).toLocaleString('es-CL')} KB`;

// Convierte el texto plano del recurso en párrafos, escapando todo el contenido.
function parrafos(texto) {
  return esc(texto).split(/\n\s*\n/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}

function visorRecurso(recurso, almacen) {
  return `
    <section class="tarjeta visor" aria-labelledby="visor-titulo">
      <div class="encabezado-vista">
        <div>
          <small class="suave">${esc(etiquetaTipo(recurso.tipo))} · ${esc(asignaturaDe(almacen, recurso.asignaturaId))}</small>
          <h2 id="visor-titulo">${esc(recurso.titulo)}</h2>
        </div>
        <button data-action="cerrarRecurso">Cerrar</button>
      </div>
      ${recurso.contenido ? parrafos(recurso.contenido) : ''}
      ${recurso.enlace ? `<p><a href="${esc(recurso.enlace)}" target="_blank" rel="noopener noreferrer">Abrir enlace externo</a></p>` : ''}
    </section>`;
}

function etiquetaTipo(tipo) {
  return { guia: 'Guía', video: 'Video', ejercicio: 'Ejercicio' }[tipo] ?? tipo;
}

export function vistaBiblioteca(ctx) {
  const { usuario, almacen, filtros, descargas, enLinea, recursoAbierto } = ctx;
  const asignaturas = almacen.todos('asignaturas');
  // Propuestas hechas sin conexión que todavía no llegaron al servidor.
  const pendientesDeEnvio = new Set(almacen.cola.pendientes().filter((op) => op.op === 'insertar' && op.coleccion === 'recursos').map((op) => op.datos.id));
  // Sin conexión, la biblioteca muestra lo guardado en este equipo y las propuestas pendientes.
  const fuente = enLinea
    ? almacen.todos('recursos')
    : [...descargas.listar(), ...almacen.todos('recursos').filter((r) => pendientesDeEnvio.has(r.id))];
  const todos = fuente.filter((r) => {
    if (filtros.asignaturaId && r.asignaturaId !== filtros.asignaturaId) return false;
    if (enLinea && (usuario.rol === 'estudiante' || usuario.rol === 'apoderado')) return r.estado === 'aprobado';
    return true;
  });

  const tarjeta = (r) => {
    const puedeRevisar = enLinea && puede(usuario, PERMISOS.BIBLIOTECA_APROBAR) && r.estado === 'pendiente' && r.creadoPorDocenteId !== usuario.id;
    const guardado = descargas.tiene(r.id);
    const botonGuardar = guardado
      ? `<button data-action="quitarDescarga" data-id="${esc(r.id)}">Quitar de este equipo</button>`
      : `<button data-action="descargarRecurso" data-id="${esc(r.id)}" ${enLinea && r.estado === 'aprobado' ? '' : 'disabled'}>Guardar sin conexión</button>`;
    return `
      <article class="tarjeta recurso">
        <div class="meta">${badge(etiquetaTipo(r.tipo))} ${enLinea ? estadoRecurso(r.estado) : ''} ${guardado ? badge('En este equipo', 'ok') : ''} ${pendientesDeEnvio.has(r.id) ? badge('Pendiente de enviar', 'alerta') : ''}</div>
        <h3>${esc(r.titulo)}</h3>
        <small>${esc(asignaturaDe(almacen, r.asignaturaId))} · ${esc(r.nivel)} · ${formatoKb(tamanoKbDe(r))}</small>
        <div class="acciones">
          <button class="primario" data-action="abrirRecurso" data-id="${esc(r.id)}">Abrir</button>
          ${puedeRevisar ? `
            <button data-action="aprobarRecurso" data-id="${esc(r.id)}">Aprobar</button>
            <button class="peligro" data-action="rechazarRecurso" data-id="${esc(r.id)}">Rechazar</button>` : ''}
          ${botonGuardar}
        </div>
      </article>`;
  };

  const abierto = recursoAbierto ? fuente.find((r) => r.id === recursoAbierto) : null;
  const porcentaje = Math.min(100, Math.round((descargas.kbUsados() / descargas.limiteKb) * 100));

  const formularioPropuesta = puede(usuario, PERMISOS.BIBLIOTECA_PROPONER) ? `
    <details class="tarjeta" style="margin-bottom:var(--gutter)">
      <summary><strong>Proponer un recurso</strong> <span class="suave">(queda pendiente hasta que otro docente lo apruebe)</span></summary>
      <form data-form="proponerRecurso" style="margin-top:1rem" class="grid dos">
        <label>Título<input name="titulo" required maxlength="120"></label>
        <label>Tipo
          <select name="tipo">${opciones([{ value: 'guia', label: 'Guía' }, { value: 'video', label: 'Video' }, { value: 'ejercicio', label: 'Ejercicio' }])}</select>
        </label>
        <label>Asignatura
          <select name="asignaturaId">${opciones(asignaturas.map((a) => ({ value: a.id, label: a.nombre })))}</select>
        </label>
        <label>Nivel
          <select name="nivel">${opciones(NIVELES.map((n) => ({ value: n, label: n })))}</select>
        </label>
        <label class="ancho-completo">Contenido (texto de la guía, ejercicio o guion del video)
          <textarea name="contenido" rows="4" maxlength="4000"></textarea>
        </label>
        <label>Enlace externo (opcional, https)<input name="enlace" type="url" placeholder="https://"></label>
        <div class="acciones" style="align-self:end"><button class="primario" type="submit">Enviar propuesta</button></div>
      </form>
    </details>` : '';

  return `
    ${encabezado('Biblioteca de recursos', 'Guías, videos y ejercicios por nivel y asignatura.')}
    ${enLinea ? '' : '<div class="aviso" role="status">Sin conexión: puedes seguir trabajando. Verás los recursos guardados en este equipo y tus propuestas, que se envían al volver la conexión.</div>'}
    <div class="espacio" aria-label="Espacio usado para recursos sin conexión">
      <div class="suave">Guardados en este equipo: ${formatoKb(descargas.kbUsados())} de ${formatoKb(descargas.limiteKb)}</div>
      <div class="espacio-barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${porcentaje}"><span style="width:${porcentaje}%"></span></div>
    </div>
    ${abierto ? visorRecurso(abierto, almacen) : ''}
    ${formularioPropuesta}
    <div class="barra-busqueda">
      <select data-filtro="asignaturaId" aria-label="Filtrar por asignatura">
        ${opciones([{ value: '', label: 'Todas las asignaturas' }, ...asignaturas.map((a) => ({ value: a.id, label: a.nombre }))], filtros.asignaturaId ?? '')}
      </select>
    </div>
    <section class="grid dos">
      ${todos.length
        ? todos.map(tarjeta).join('')
        : vacio(enLinea ? 'No hay recursos para este filtro.' : 'Aún no has guardado recursos en este equipo.')}
    </section>`;
}

// ---------- Tutorías ----------

export function vistaTutorias(ctx) {
  const { usuario, almacen, filtros } = ctx;
  const docentesDelEstablecimiento = new Set(almacen.filtrar('docentes', (d) => d.establecimientoId === usuario.establecimientoId).map((d) => d.id));
  const tutorias = almacen.todos('tutorias').filter((t) => {
    if (usuario.rol === 'estudiante') return cursosDe(almacen, usuario).includes(t.cursoId);
    if (usuario.rol === 'docente') return t.docenteId === usuario.id;
    return docentesDelEstablecimiento.has(t.docenteId);
  });
  const inscripciones = almacen.todos('inscripciones');
  const asistencias = almacen.todos('asistencias');
  const cursos = almacen.todos('cursos');
  const asignaturas = asignaturasDelDocente(usuario, almacen);

  const formCrear = puede(usuario, PERMISOS.TUTORIAS_GESTIONAR) ? `
    <details class="tarjeta" style="margin-bottom:var(--gutter)">
      <summary><strong>Programar una tutoría</strong></summary>
      <form data-form="crearTutoria" class="grid dos" style="margin-top:1rem">
        <label>Título<input name="titulo" required maxlength="120"></label>
        <label>Asignatura<select name="asignaturaId">${opciones(asignaturas.map((a) => ({ value: a.id, label: a.nombre })))}</select></label>
        <label>Curso<select name="cursoId">${opciones(cursos.filter((c) => cursosDe(almacen, usuario).includes(c.id)).map((c) => ({ value: c.id, label: c.nombre })))}</select></label>
        <label>Inicio<input name="inicio" type="datetime-local" required></label>
        <label>Cupos<input name="cupos" type="number" min="1" value="10"></label>
        <div class="acciones" style="align-self:end"><button class="primario" type="submit">Crear tutoría</button></div>
      </form>
    </details>` : '';

  const tarjeta = (t) => {
    const inscritos = inscripciones.filter((i) => i.tutoriaId === t.id && i.estado === 'inscrita');
    const yoInscrito = inscritos.some((i) => i.estudianteId === usuario.id);
    const cupoLleno = inscritos.length >= t.cupos;
    const miAsistencia = usuario.rol === 'estudiante' ? asistencias.find((a) => a.tutoriaId === t.id && a.estudianteId === usuario.id) : null;
    const asistioBadge = miAsistencia ? (miAsistencia.presente ? badge('Asististe', 'ok') : badge('No asististe', 'peligro')) : '';
    const aunNoComienza = Date.parse(t.inicio) > Date.now();
    let accion = '';
    if (usuario.rol === 'estudiante' && !yoInscrito) {
      accion = `<button class="primario" data-action="inscribirse" data-id="${esc(t.id)}" ${cupoLleno ? 'disabled' : ''}>${cupoLleno ? 'Sin cupos' : 'Inscribirme'}</button>`;
    } else if (usuario.rol === 'estudiante' && yoInscrito && aunNoComienza) {
      accion = `<button class="fantasma peligro" data-action="cancelarInscripcion" data-id="${esc(t.id)}">Cancelar inscripción</button>`;
    }
    const asistenciaDocente = usuario.rol === 'docente' && t.docenteId === usuario.id
      ? `<a class="boton-enlace" href="#/asistencia/${esc(t.id)}">Registrar asistencia</a>` : '';
    return `
      <article class="tarjeta">
        <div class="meta">${badge(asignaturaDe(almacen, t.asignaturaId), 'primario')} ${yoInscrito ? badge('Inscrito', 'ok') : ''} ${asistioBadge}</div>
        <h3 style="margin-top:.5rem">${esc(t.titulo)}</h3>
        <small>${esc(formatearFecha(t.inicio))} · ${inscritos.length}/${t.cupos} cupos · ${esc(nombreDe(almacen, t.docenteId))}</small>
        <div class="acciones" style="margin-top:.6rem">${accion}${asistenciaDocente}</div>
      </article>`;
  };

  const ahora = Date.now();
  const proximas = tutorias.filter((t) => Date.parse(t.inicio) >= ahora).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const pasadas = tutorias.filter((t) => Date.parse(t.inicio) < ahora).sort((a, b) => b.inicio.localeCompare(a.inicio));
  const seccion = (titulo, lista, vaciaTexto) => `
    <h2 class="titulo-seccion">${titulo} <span class="suave">(${lista.length})</span></h2>
    <section class="grid dos" style="margin-bottom:var(--gutter)">${lista.length ? lista.map(tarjeta).join('') : vacio(vaciaTexto)}</section>`;

  // Sesiones anteriores: tabla compacta, con filtro por curso.
  const cursosPorId = new Map(cursos.map((c) => [c.id, c]));
  const esDocente = usuario.rol === 'docente';
  const cursoFiltro = filtros.cursoTutoria ?? '';
  const cursosConSesiones = [...new Set(pasadas.map((t) => t.cursoId))]
    .map((id) => cursosPorId.get(id)).filter(Boolean)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const filasPasadas = cursoFiltro ? pasadas.filter((t) => t.cursoId === cursoFiltro) : pasadas;
  const registrosDe = (t) => asistencias.filter((a) => a.tutoriaId === t.id);
  const seccionPasadas = `
    <h2 class="titulo-seccion">Sesiones anteriores <span class="suave">(${filasPasadas.length})</span></h2>
    ${pasadas.length ? `
      <div class="barra-busqueda">
        <select data-filtro="cursoTutoria" aria-label="Filtrar sesiones por curso">
          ${opciones([{ value: '', label: 'Todos los cursos' }, ...cursosConSesiones.map((c) => ({ value: c.id, label: c.nombre }))], cursoFiltro)}
        </select>
      </div>
      <div class="tabla-alta">
        ${tabla([
          { titulo: 'Fecha', valor: (t) => esc(formatearFecha(t.inicio)) },
          { titulo: 'Curso', valor: (t) => esc(cursosPorId.get(t.cursoId)?.nombre ?? '—') },
          { titulo: 'Asignatura', valor: (t) => esc(asignaturaDe(almacen, t.asignaturaId)) },
          { titulo: 'Inscritos', valor: (t) => `${inscripciones.filter((i) => i.tutoriaId === t.id && i.estado === 'inscrita').length}/${t.cupos}` },
          { titulo: 'Asistencia', valor: (t) => {
            const registros = registrosDe(t);
            if (!registros.length) return '<span class="suave">Sin registrar</span>';
            return `${Math.round((registros.filter((a) => a.presente).length / registros.length) * 100)}%`;
          } },
          ...(esDocente ? [{ titulo: '', valor: (t) => (t.docenteId !== usuario.id ? '' : registrosDe(t).length
            ? `<a class="boton-enlace" href="#/asistencia/${esc(t.id)}">Ver asistencia</a>`
            : `<a class="boton-enlace" href="#/asistencia/${esc(t.id)}">Registrar asistencia</a>`) }] : []),
        ], filasPasadas)}
      </div>` : vacio('Todavía no hay sesiones realizadas.')}`;

  return `
    ${encabezado('Tutorías y asistencia', 'Programación, inscripción y registro de asistencia.')}
    ${formCrear}
    ${seccion('Próximas', proximas, 'No hay tutorías próximas para tu rol.')}
    ${seccionPasadas}`;
}

// Pantalla propia para pasar asistencia: una fila por estudiante con un cuadro para presente o ausente.
export function vistaAsistencia(ctx) {
  const { usuario, almacen, parametro } = ctx;
  const tutoria = almacen.buscar('tutorias', parametro);
  if (!tutoria || tutoria.docenteId !== usuario.id) return vacio('Esta tutoría no está disponible para tu cuenta.');
  const inscritos = almacen.filtrar('inscripciones', (i) => i.tutoriaId === tutoria.id && i.estado === 'inscrita');
  const asistencias = almacen.todos('asistencias');
  const filas = inscritos
    .map((i) => ({ i, nombre: nombreDe(almacen, i.estudianteId) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .map(({ i, nombre }) => {
      const previa = asistencias.find((a) => a.tutoriaId === tutoria.id && a.estudianteId === i.estudianteId);
      return `
        <label class="fila-asistencia">
          <input type="checkbox" name="presente" value="${esc(i.estudianteId)}" ${previa?.presente ? 'checked' : ''}>
          <strong>${esc(nombre)}</strong>
          <span class="estado-ausente">Ausente</span>
          <span class="estado-presente">Presente</span>
        </label>`;
    }).join('');
  return `
    <p><a href="#/tutorias">← Volver a tutorías</a></p>
    ${encabezado(`Asistencia: ${tutoria.titulo}`, `${formatearFecha(tutoria.inicio)} · ${inscritos.length} inscritos`)}
    <section class="tarjeta">
      ${inscritos.length ? `
        <form data-form="guardarAsistencia" data-tutoria="${esc(tutoria.id)}">
          <div class="lista-asistencia">${filas}</div>
          <button class="primario" type="submit" style="margin-top:1rem">Asistencia registrada</button>
        </form>` : vacio('Aún no hay estudiantes inscritos en esta tutoría.')}
    </section>`;
}

// ---------- Seguimiento ----------

// Vista personal: el estudiante ve su propio avance; la apoderada, el de cada hijo o hija.
function bloqueSeguimientoPersonal(almacen, e, titulo) {
  const notas = [...ultimasNotas(resultadosConPeriodo(almacen), e.id).values()]
    .sort((a, b) => asignaturaDe(almacen, a.asignaturaId).localeCompare(asignaturaDe(almacen, b.asignaturaId), 'es'));
  const asist = almacen.filtrar('asistencias', (a) => a.estudianteId === e.id);
  const presentes = asist.filter((a) => a.presente).length;
  const pct = asist.length ? Math.round((presentes / asist.length) * 100) : null;
  const prom = promedioDe(notas.map((n) => ({ nota: n.nota })));
  return `
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>${esc(titulo)}</h2>
      <div class="grid kpis" style="margin:.75rem 0">
        ${kpi('Promedio', formatoNota(prom))}
        ${kpi('Asistencia a sesiones', pct === null ? '—' : `${pct}%`)}
        ${kpi('Sesiones a las que asistió', asist.length ? `${presentes} de ${asist.length}` : '—')}
      </div>
      ${tabla([
        { titulo: 'Asignatura', valor: (n) => esc(asignaturaDe(almacen, n.asignaturaId)) },
        { titulo: 'Periodo', valor: (n) => esc(n.periodo) },
        { titulo: 'Nota', valor: (n) => badgeNota(n.nota) },
        { titulo: 'Situación', valor: (n) => n.nota < LIMITE_RIESGO ? badge('Necesita apoyo', 'alerta') : badge('Al día', 'ok') },
      ], notas)}
    </section>`;
}

export function vistaSeguimiento(ctx) {
  const { usuario, almacen, filtros } = ctx;
  if (usuario.rol === 'estudiante' || usuario.rol === 'apoderado') {
    const personas = estudiantesVisibles(usuario, almacen);
    const encabezadoPersonal = usuario.rol === 'estudiante'
      ? encabezado('Mi seguimiento', 'Tus notas por asignatura y tu asistencia a las sesiones de apoyo.')
      : encabezado('Seguimiento académico', 'Notas por asignatura y asistencia a las sesiones de apoyo de tu hijo o hija.');
    return `
      ${encabezadoPersonal}
      ${personas.length
        ? personas.map((e) => bloqueSeguimientoPersonal(almacen, e, usuario.rol === 'estudiante' ? 'Mis notas' : `Notas de ${e.nombre}`)).join('')
        : vacio('No hay estudiantes asociados a tu cuenta.')}`;
  }
  const visibles = estudiantesVisibles(usuario, almacen);
  const resultados = resultadosConPeriodo(almacen);
  const asistencias = almacen.todos('asistencias');
  const asignaturas = asignaturasDelDocente(usuario, almacen);
  const cursos = almacen.todos('cursos');

  const cursosVisibles = cursos.filter((c) => visibles.some((e) => e.cursoId === c.id));
  const mostrados = filtros.cursoId ? visibles.filter((e) => e.cursoId === filtros.cursoId) : visibles;
  const puedeFiltrarCurso = usuario.rol === 'docente' || usuario.rol === 'directivo';

  const puedeVerHistorial = puede(usuario, PERMISOS.SEGUIMIENTO_CURSO) || puede(usuario, PERMISOS.SEGUIMIENTO_ESTABLECIMIENTO);

  const filas = mostrados.map((e) => {
    const notas = [...ultimasNotas(resultados, e.id).values()];
    const asist = asistencias.filter((a) => a.estudianteId === e.id);
    const pct = asist.length ? Math.round((asist.filter((a) => a.presente).length / asist.length) * 100) : null;
    return { e, notas, pct, curso: cursos.find((c) => e.cursoId === c.id)?.nombre ?? '—' };
  });

  const formNota = puede(usuario, PERMISOS.SEGUIMIENTO_CURSO) ? `
    <details class="tarjeta" style="margin-bottom:var(--gutter)">
      <summary><strong>Registrar una nota</strong></summary>
      <form data-form="registrarResultado" class="grid dos" style="margin-top:1rem">
        <label>Estudiante<select name="estudianteId">${opciones(visibles.map((e) => ({ value: e.id, label: e.nombre })))}</select></label>
        <label>Asignatura<select name="asignaturaId">${opciones(asignaturas.map((a) => ({ value: a.id, label: a.nombre })))}</select></label>
        <label>Evaluación<input name="nombreEvaluacion" value="Evaluación semestral" required maxlength="80"></label>
        <label>Nota (1,0 a 7,0)<input name="nota" type="number" step="0.1" min="1" max="7" required></label>
        <div class="acciones" style="align-self:end"><button class="primario" type="submit">Guardar nota</button></div>
      </form>
    </details>` : '';

  // Corrección en dos pasos: primero la estudiante (buscando por nombre, con filtro de curso), después su nota.
  const cursosConAlumnos = cursos.filter((c) => visibles.some((e) => e.cursoId === c.id));
  const cursoCorr = cursosConAlumnos.some((c) => c.id === filtros.cursoCorreccion) ? filtros.cursoCorreccion : '';
  const candidatos = visibles.filter((e) => !cursoCorr || e.cursoId === cursoCorr);
  const elegida = candidatos.find((e) => e.nombre === filtros.estudianteCorreccion) ?? null;
  const notasDeElegida = elegida
    ? resultados.filter((r) => r.estudianteId === elegida.id)
      .map((r) => ({ value: r.id, label: `${asignaturaDe(almacen, r.asignaturaId)} · ${r.periodo} · nota ${formatoNota(r.nota)}` }))
    : [];
  const formCorreccion = puede(usuario, PERMISOS.SEGUIMIENTO_CURSO) && visibles.length ? `
    <details class="tarjeta" style="margin-bottom:var(--gutter)" ${filtros.estudianteCorreccion || filtros.cursoCorreccion ? 'open' : ''}>
      <summary><strong>Corregir una nota</strong> <span class="suave">(queda registrada en el historial)</span></summary>
      <div class="grid dos" style="margin-top:1rem">
        <label>Curso
          <select data-filtro="cursoCorreccion">
            ${opciones([{ value: '', label: 'Todos los cursos' }, ...cursosConAlumnos.map((c) => ({ value: c.id, label: c.nombre }))], cursoCorr)}
          </select>
        </label>
        <label>Estudiante
          <input data-filtro="estudianteCorreccion" list="lista-estudiantes-correccion" autocomplete="off"
            value="${esc(elegida ? elegida.nombre : '')}" placeholder="Escribe el nombre…">
        </label>
        <datalist id="lista-estudiantes-correccion">
          ${candidatos.map((e) => `<option value="${esc(e.nombre)}"></option>`).join('')}
        </datalist>
      </div>
      <form data-form="corregirResultado" class="grid dos" style="margin-top:1rem">
        <label>Asignatura y nota actual
          <select name="resultadoId" ${elegida ? '' : 'disabled'}>
            ${elegida ? opciones(notasDeElegida) : opciones([{ value: '', label: 'Primero elige una estudiante' }])}
          </select>
        </label>
        <label>Nueva nota (1,0 a 7,0)<input name="nota" type="number" step="0.1" min="1" max="7" required ${elegida ? '' : 'disabled'}></label>
        <label class="ancho-completo">Motivo<input name="motivo" required maxlength="160" ${elegida ? '' : 'disabled'}></label>
        <div class="acciones" style="align-self:end"><button class="primario" type="submit" ${elegida ? '' : 'disabled'}>Guardar corrección</button></div>
      </form>
    </details>` : '';

  const historial = puedeVerHistorial ? S.listarCorrecciones(usuario, almacen) : [];
  const bloqueHistorial = puedeVerHistorial ? `
    <section class="tarjeta" style="margin-top:var(--gutter)">
      <h2>Historial de correcciones</h2>
      ${tabla([
        { titulo: 'Fecha', valor: (h) => esc(formatearFecha(h.fecha)) },
        { titulo: 'Estudiante', valor: (h) => esc(nombreDe(almacen, h.estudianteId)) },
        { titulo: 'Asignatura', valor: (h) => `${esc(asignaturaDe(almacen, h.asignaturaId))} <small class="suave">${esc(h.periodo)}</small>` },
        { titulo: 'Cambio', valor: (h) => `${badgeNota(h.notaAnterior)} → ${badgeNota(h.notaNueva)}` },
        { titulo: 'Motivo', valor: (h) => esc(h.motivo) },
        { titulo: 'Corregido por', valor: (h) => esc(nombreDe(almacen, h.corregidoPorDocenteId)) },
      ], historial)}
    </section>` : '';

  return `
    ${encabezado('Seguimiento académico', 'Avance, asistencia y últimas notas de cada estudiante.')}
    ${puedeFiltrarCurso && cursosVisibles.length > 1 ? `
      <div class="barra-busqueda">
        <select data-filtro="cursoId" aria-label="Filtrar por curso">
          ${opciones([{ value: '', label: 'Todos los cursos' }, ...cursosVisibles.map((c) => ({ value: c.id, label: c.nombre }))], filtros.cursoId ?? '')}
        </select>
      </div>` : ''}
    ${formNota}
    ${formCorreccion}
    <div class="tabla-alta tabla-seguimiento">
    ${tabla([
      { titulo: 'Estudiante', valor: (f) => `<strong>${esc(f.e.nombre)}</strong>` },
      { titulo: 'Curso', valor: (f) => esc(f.curso) },
      { titulo: 'Promedio', valor: (f) => badgeNota(promedioDe(f.notas.map((n) => ({ nota: n.nota })))) },
      { titulo: 'Bajo 4,0', valor: (f) => {
        const bajo = f.notas.filter((n) => n.nota < LIMITE_RIESGO).length;
        return bajo ? badge(`${bajo} ${bajo === 1 ? 'asignatura' : 'asignaturas'}`, 'peligro') : '<span class="suave">Ninguna</span>';
      } },
      { titulo: 'Asistencia', valor: (f) => f.pct === null ? '—' : `${f.pct}%` },
      { titulo: 'Notas', valor: (f) => f.notas.length ? `
          <details class="notas-detalle">
            <summary>Ver ${f.notas.length} asignaturas</summary>
            <div class="notas-grid">
              ${f.notas.map((n) => `<div class="nota-item"><span>${esc(asignaturaCorta(asignaturaDe(almacen, n.asignaturaId)))}</span>${badgeNota(n.nota)}</div>`).join('')}
            </div>
          </details>` : '<span class="suave">Sin notas</span>' },
    ], filas)}
    </div>
    ${bloqueHistorial}`;
}

// ---------- Recomendaciones ----------

export function vistaRecomendaciones(ctx) {
  const { usuario, almacen, filtros } = ctx;
  const visibles = estudiantesVisibles(usuario, almacen);
  const cursos = almacen.todos('cursos').filter((c) => visibles.some((e) => e.cursoId === c.id));
  const cursoElegido = cursos.some((c) => c.id === filtros.cursoRecomendaciones) ? filtros.cursoRecomendaciones : '';
  const mostrados = cursoElegido ? visibles.filter((e) => e.cursoId === cursoElegido) : visibles;
  const idsMostrados = new Set(mostrados.map((e) => e.id));
  // Las sugerencias de IA sin aprobar nunca se muestran al estudiante; el docente las revisa aparte.
  const recs = almacen.todos('recomendaciones')
    .filter((r) => idsMostrados.has(r.estudianteId) && r.estado !== ESTADO_PENDIENTE);
  const pendientesIA = almacen.todos('recomendaciones')
    .filter((r) => r.estado === ESTADO_PENDIENTE && idsMostrados.has(r.estudianteId));
  const reglas = almacen.todos('reglas');
  const recursos = almacen.todos('recursos');
  const asignaturas = almacen.todos('asignaturas');
  const esDocente = usuario.rol === 'docente';

  const etiquetaEstado = { sugerida: 'Sugerida', vista: 'Vista', descartada: 'Descartada' };
  const estadoElegido = filtros.estadoRecomendacion || ESTADO_RECOMENDACION.SUGERIDA;
  const nombreRecurso = (id) => recursos.find((x) => x.id === id)?.titulo ?? 'Recurso';
  const listaRecs = recs
    .filter((r) => estadoElegido === 'todas' || r.estado === estadoElegido)
    .map((r) => ({ r, nombre: nombreDe(almacen, r.estudianteId), recurso: nombreRecurso(r.recursoId) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.recurso.localeCompare(b.recurso, 'es'));

  const selectorCurso = cursos.length > 1 ? `
    <label>Curso
      <select data-filtro="cursoRecomendaciones">
        ${opciones([{ value: '', label: 'Todos mis cursos' }, ...cursos.map((c) => ({ value: c.id, label: c.nombre }))], cursoElegido)}
      </select>
    </label>` : '';

  const generar = esDocente ? `
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>Generar recomendaciones</h2>
      <p class="suave">Aplica las reglas aprobadas comparando cada nota con su umbral. Lo que ya fue recomendado no se repite.</p>
      <form data-form="generarRecomendaciones" class="fila-formulario">
        ${selectorCurso}
        <label>Estudiante
          <select name="estudianteId">${opciones(mostrados.map((e) => ({ value: e.id, label: e.nombre })))}</select>
        </label>
        <button class="primario" type="submit" ${mostrados.length ? '' : 'disabled'}>Generar para este estudiante</button>
      </form>
      <div class="generar-lote">
        <span class="suave">¿Empezar un periodo nuevo? Revisa las reglas de todo el grupo de una vez.</span>
        <button class="secundario" data-action="generarRecomendacionesCurso" data-curso="${esc(cursoElegido)}" ${mostrados.length ? '' : 'disabled'}>
          Generar para todo el grupo (${mostrados.length})
        </button>
      </div>
    </section>` : '';

  const ia = ctx.ia ?? { disponible: false, motivo: 'Estado de la IA desconocido.' };
  const sinConexion = !almacen.estaEnLinea();
  const enCurso = Boolean(ia.enCurso);
  const puedePedir = ia.disponible && !sinConexion && mostrados.length > 0 && !enCurso;
  const iaNoLista = !ia.disponible || sinConexion;
  const avisoIA = iaNoLista ? `<div class="aviso" role="status">${esc(sinConexion
    ? 'Sin conexión: la IA no está disponible. Usa las recomendaciones por reglas.'
    : `IA no disponible. ${ia.motivo} Usa las recomendaciones por reglas.`)}</div>` : '';
  const filasIA = pendientesIA.map((r) => ({ r, recurso: recursos.find((x) => x.id === r.recursoId) }));
  const tablaIA = pendientesIA.length ? `
      <p class="suave">${pendientesIA.length} ${pendientesIA.length === 1 ? 'sugerencia' : 'sugerencias'} por revisar.</p>
      <div class="tabla-alta">
        ${tabla([
          { titulo: 'Estudiante', valor: (f) => `<strong>${esc(nombreDe(almacen, f.r.estudianteId))}</strong>` },
          { titulo: 'Recurso', valor: (f) => esc(f.recurso?.titulo ?? 'Recurso') },
          { titulo: 'Motivo', valor: (f) => `<small class="suave">${esc(f.r.motivo)}</small>` },
          { titulo: 'Decisión', valor: (f) => `<div class="tabla-acciones">
              <button class="primario" data-action="revisarSugerenciaIA" data-id="${esc(f.r.id)}" data-decision="aprobar">Aprobar</button>
              <button class="fantasma peligro" data-action="revisarSugerenciaIA" data-id="${esc(f.r.id)}" data-decision="descartar">Descartar</button>
            </div>` },
        ], filasIA)}
      </div>` : vacio('No hay sugerencias de IA por revisar.');

  const bloqueIA = esDocente ? `
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>Sugerencias de IA</h2>
      <p class="suave">La IA recibe notas anonimizadas, nunca nombres. Ninguna sugerencia llega al estudiante sin que un docente la apruebe.</p>
      ${avisoIA}
      <div class="acciones">
        <button class="primario" data-action="pedirSugerenciasIA" data-curso="${esc(cursoElegido)}" ${puedePedir ? '' : 'disabled'}>${enCurso ? 'Consultando a la IA…' : 'Pedir sugerencias de IA'}</button>
      </div>
      <h3 class="titulo-seccion" style="margin-top:1rem">Por revisar</h3>
      ${tablaIA}
    </section>` : '';

  const planesBorrador = almacen.todos('planes')
    .filter((pl) => pl.estado === ESTADO_BORRADOR && idsMostrados.has(pl.estudianteId));
  const filasPlanes = planesBorrador.map((pl) => ({ pl, nombre: nombreDe(almacen, pl.estudianteId) }));
  const bloquePlanes = esDocente ? `
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>Planes de mejora (IA)</h2>
      <p class="suave">Un plan semanal por estudiante, con pasos para sus asignaturas bajo 4,0. Lo revisas antes de que la estudiante lo vea. Como máximo un plan nuevo por estudiante cada 7 días.</p>
      <div class="acciones">
        <button class="primario" data-action="generarPlanesIA" data-curso="${esc(cursoElegido)}" ${puedePedir ? '' : 'disabled'}>Generar planes de mejora</button>
      </div>
      <h3 class="titulo-seccion" style="margin-top:1rem">Por revisar (${planesBorrador.length})</h3>
      ${planesBorrador.length ? `
        <div class="tabla-alta">
          ${tabla([
            { titulo: 'Estudiante', valor: (f) => `<strong>${esc(f.nombre)}</strong>` },
            { titulo: 'Pasos', valor: (f) => `
                <details class="notas-detalle">
                  <summary>Ver ${f.pl.pasos.length} ${f.pl.pasos.length === 1 ? 'paso' : 'pasos'}</summary>
                  <ol class="plan-pasos">
                    ${f.pl.pasos.map((paso) => `<li>
                      <strong>${esc(paso.titulo)}</strong> <span class="suave">· ${esc(asignaturaCorta(asignaturaDe(almacen, paso.asignaturaId)))}</span>
                      <div>${esc(paso.descripcion)}</div>
                      ${paso.recursoId ? `<small class="suave">Recurso: ${esc(recursos.find((x) => x.id === paso.recursoId)?.titulo ?? '')}</small>` : ''}
                    </li>`).join('')}
                  </ol>
                </details>` },
            { titulo: 'Decisión', valor: (f) => `<div class="tabla-acciones">
                <button class="primario" data-action="revisarPlan" data-id="${esc(f.pl.id)}" data-decision="aprobar">Aprobar</button>
                <button class="fantasma peligro" data-action="revisarPlan" data-id="${esc(f.pl.id)}" data-decision="descartar">Descartar</button>
              </div>` },
          ], filasPlanes)}
        </div>` : vacio('No hay planes por revisar.')}
    </section>` : '';

  const bloqueReglas = esDocente ? `
    <details class="tarjeta" style="margin-bottom:var(--gutter)">
      <summary><strong>Nueva regla</strong> <span class="suave">(queda aprobada por ti al crearla)</span></summary>
      <form data-form="guardarRegla" class="grid dos" style="margin-top:1rem">
        <label>Asignatura<select name="asignaturaId">${opciones(asignaturas.map((a) => ({ value: a.id, label: a.nombre })))}</select></label>
        <label>Umbral (recomendar si la nota es menor)<input name="umbral" type="number" step="0.1" min="1" max="7" value="4.0"></label>
        <label>Recurso sugerido<select name="recursoId">${opciones(recursos.filter((r) => r.estado === 'aprobado').map((r) => ({ value: r.id, label: r.titulo })))}</select></label>
        <div class="acciones" style="align-self:end"><button class="primario" type="submit">Guardar regla</button></div>
      </form>
    </details>
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>Reglas</h2>
      ${tabla([
        { titulo: 'Asignatura', valor: (r) => esc(asignaturaDe(almacen, r.asignaturaId)) },
        { titulo: 'Umbral', valor: (r) => formatoNota(r.umbral) },
        { titulo: 'Estado', valor: (r) => r.estaVigente() ? badge('Vigente', 'ok') : badge(r.aprobadaPorDocenteId ? 'Desactivada' : 'Sin aprobar', 'alerta') },
        { titulo: 'Acción', valor: (r) => r.aprobadaPorDocenteId
          ? `<div class="tabla-acciones"><button data-action="alternarRegla" data-id="${esc(r.id)}">${r.activa ? 'Desactivar' : 'Activar'}</button></div>`
          : '<span class="suave">Pendiente de aprobación</span>' },
      ], reglas)}
    </section>` : '';

  return `
    ${encabezado('Recomendaciones por reglas', usuario.rol === 'estudiante'
      ? 'Recursos que te sugerimos según tus notas. Puedes marcarlos como vistos o descartarlos.'
      : 'Sugerencias de recursos según el desempeño, con reglas aprobadas por docentes.')}
    ${generar}
    ${bloqueIA}
    ${bloquePlanes}
    ${bloqueReglas}
    <h2 class="titulo-seccion">Recomendaciones${cursoElegido ? ` · ${esc(cursos.find((c) => c.id === cursoElegido).nombre)}` : ''}</h2>
    <div class="barra-busqueda filtros-informe">
      <label>Mostrar
        <select data-filtro="estadoRecomendacion">
          ${opciones([
            { value: ESTADO_RECOMENDACION.SUGERIDA, label: 'Sugeridas (por revisar)' },
            { value: ESTADO_RECOMENDACION.VISTA, label: 'Vistas' },
            { value: ESTADO_RECOMENDACION.DESCARTADA, label: 'Descartadas' },
            { value: 'todas', label: 'Todas' },
          ], estadoElegido)}
        </select>
      </label>
      <p class="suave filtros-conteo">Mostrando ${listaRecs.length} de ${recs.length}</p>
    </div>
    ${listaRecs.length === 0 && usuario.rol === 'estudiante'
      ? vacio('No tienes recomendaciones por ahora. ¡Buen trabajo!')
      : `<div class="tabla-alta tabla-recs">
      ${tabla([
        { titulo: 'Estudiante', valor: (f) => `<strong>${esc(f.nombre)}</strong>` },
        { titulo: 'Recurso', valor: (f) => esc(f.recurso) },
        { titulo: 'Motivo', valor: (f) => `<small class="suave">${esc(f.r.motivo)}</small>` },
        { titulo: 'Origen', valor: (f) => {
          if (usuario.rol === 'estudiante') {
            return f.r.origen === ORIGEN_IA ? badge('Con IA · revisada por tu docente', 'primario') : badge('Por reglas');
          }
          return f.r.origen === ORIGEN_IA ? badge('IA', 'primario') : badge('Regla');
        } },
        { titulo: 'Estado', valor: (f) => badge(etiquetaEstado[f.r.estado] ?? f.r.estado, f.r.estado === ESTADO_RECOMENDACION.SUGERIDA ? 'alerta' : (f.r.estado === ESTADO_RECOMENDACION.VISTA ? 'ok' : '')) },
        ...(usuario.rol === 'docente' ? [{
          titulo: 'Acción',
          valor: (f) => f.r.estado === ESTADO_RECOMENDACION.DESCARTADA ? '' : `<div class="tabla-acciones">
            <button class="fantasma peligro" data-action="marcarRecomendacion" data-id="${esc(f.r.id)}" data-estado="descartada">Descartar</button>
          </div>`,
        }] : []),
        ...(usuario.rol === 'estudiante' ? [{
          titulo: 'Acción',
          valor: (f) => f.r.estado === ESTADO_RECOMENDACION.DESCARTADA ? '' : `<div class="tabla-acciones">
            <button data-action="marcarRecomendacion" data-id="${esc(f.r.id)}" data-estado="vista">${f.r.estado === ESTADO_RECOMENDACION.VISTA ? 'Vista' : 'Marcar como vista'}</button>
            <button class="fantasma peligro" data-action="marcarRecomendacion" data-id="${esc(f.r.id)}" data-estado="descartada">Descartar</button>
          </div>`,
        }] : []),
      ], listaRecs)}
    </div>`}`;
}

// ---------- Informes ----------

// Lo que ve una estudiante (o su apoderada) en su informe. Las sugerencias de IA aparecen aquí
// solo después de que un docente las aprueba.
function bloqueInformePersonal(almacen, usuario, e, filaResumen) {
  const notas = [...ultimasNotas(resultadosConPeriodo(almacen), e.id).values()]
    .sort((a, b) => asignaturaDe(almacen, a.asignaturaId).localeCompare(asignaturaDe(almacen, b.asignaturaId), 'es'));
  const asist = almacen.filtrar('asistencias', (a) => a.estudianteId === e.id);
  const presentes = asist.filter((a) => a.presente).length;
  const recs = almacen.filtrar('recomendaciones', (r) => r.estudianteId === e.id
    && r.estado !== ESTADO_PENDIENTE && r.estado !== ESTADO_RECOMENDACION.DESCARTADA);
  const recursos = almacen.todos('recursos');
  const proximas = almacen.todos('tutorias')
    .filter((t) => e.cursoId === t.cursoId && Date.parse(t.inicio) >= Date.now())
    .sort((a, b) => a.inicio.localeCompare(b.inicio))
    .slice(0, 3);
  const enRiesgo = notas.filter((n) => n.nota < LIMITE_RIESGO);

  return `
    <section class="tarjeta" style="margin-bottom:var(--gutter)">
      <h2>${esc(filaResumen.estudiante)}</h2>
      <p class="suave">${esc(filaResumen.curso)} · periodo ${esc(periodoActual(resultadosConPeriodo(almacen)))}</p>
      <div class="grid kpis" style="margin:.75rem 0">
        ${kpi('Promedio', formatoNota(filaResumen.promedio))}
        ${kpi('Asistencia a sesiones', pct(filaResumen.asistencia))}
        ${kpi('Sesiones asistidas', asist.length ? `${presentes} de ${asist.length}` : '—')}
        ${kpi('Asignaturas por mejorar', enRiesgo.length)}
      </div>
      <div class="grid dos">
        <div>
          <h3>Notas por asignatura</h3>
          ${notas.length ? notas.map((n) => `
            <div class="fila-simple">
              <span>${esc(asignaturaCorta(asignaturaDe(almacen, n.asignaturaId)))}</span>
              ${badgeNota(n.nota)}
            </div>`).join('') : vacio('Todavía no hay notas registradas.')}
        </div>
        <div>
          <h3>Recomendaciones para ${usuario.rol === 'estudiante' ? 'ti' : 'este estudiante'}</h3>
          ${recs.length ? recs.map((r) => `
            <div class="fila-simple">
              <div>
                <strong>${esc(recursos.find((x) => x.id === r.recursoId)?.titulo ?? 'Recurso')}</strong>
                <div class="suave">${esc(r.motivo)}</div>
              </div>
              ${r.origen === ORIGEN_IA ? badge('Con IA · revisada por el docente', 'primario') : badge('Por reglas')}
            </div>`).join('') : vacio('Por ahora no hay recomendaciones.')}
          <p class="suave" style="margin-top:.75rem">Las sugerencias con IA se muestran solo después de que el docente las revisa y aprueba.</p>
        </div>
      </div>
      ${usuario.rol === 'estudiante' && e.id === usuario.id ? S.planesDeEstudiante(usuario, almacen).map((pl) => `
        <h3 style="margin-top:1rem">Mi plan de mejora · ${esc(pl.periodoCodigo)}</h3>
        <ol class="plan-pasos">
          ${pl.pasos.map((paso) => `<li>
            <strong>${esc(paso.titulo)}</strong> <span class="suave">· ${esc(asignaturaCorta(asignaturaDe(almacen, paso.asignaturaId)))}</span>
            <div>${esc(paso.descripcion)}</div>
            ${paso.recursoId ? `<small class="suave">Recurso: ${esc(recursos.find((x) => x.id === paso.recursoId)?.titulo ?? '')}</small>` : ''}
          </li>`).join('')}
        </ol>`).join('') : ''}
      <h3 style="margin-top:1rem">Próximas tutorías</h3>
      ${proximas.length ? proximas.map((t) => `
        <div class="fila-simple">
          <div><strong>${esc(t.titulo)}</strong><div class="suave">${esc(asignaturaDe(almacen, t.asignaturaId))} · ${esc(formatearFecha(t.inicio))}</div></div>
        </div>`).join('') : vacio('No hay tutorías próximas para este curso.')}
    </section>`;
}

function vistaInformePersonal(ctx) {
  const { usuario, almacen } = ctx;
  const filas = construirInforme(usuario, almacen);
  const personas = estudiantesVisibles(usuario, almacen);
  const titulo = usuario.rol === 'estudiante' ? 'Mi informe' : 'Informe de tu hijo o hija';
  const subtitulo = usuario.rol === 'estudiante'
    ? 'Tus notas, asistencia, recomendaciones y próximas tutorías. Puedes descargarlo como CSV.'
    : 'Notas, asistencia, recomendaciones y próximas tutorías. Puedes descargarlo como CSV.';
  return `
    ${encabezado(titulo, subtitulo, `<button class="primario" data-action="descargarInforme">Descargar CSV</button>`)}
    ${personas.map((e, i) => bloqueInformePersonal(almacen, usuario, e, filas[i])).join('') || vacio('No hay información para mostrar.')}`;
}

function pct(v) {
  return v === null || v === undefined ? '—' : `${v}%`;
}

export function vistaInformes(ctx) {
  const { usuario, almacen, filtros } = ctx;
  if (usuario.rol === 'estudiante' || usuario.rol === 'apoderado') return vistaInformePersonal(ctx);
  const todas = construirInforme(usuario, almacen);
  const cursos = [...new Set(todas.map((f) => f.curso))].filter((c) => c !== '—').sort();
  const curso = cursos.includes(filtros.cursoInforme) ? filtros.cursoInforme : '';
  const alerta = filtros.alertaInforme ?? '';
  // Ordenado por curso y luego por nombre, para que cada curso quede en un bloque.
  const filas = filtrarInforme(todas, { curso, alerta })
    .sort((a, b) => a.curso.localeCompare(b.curso, 'es') || a.estudiante.localeCompare(b.estudiante, 'es'));
  const r = resumenInforme(todas);
  const pct = (v) => (v === null ? '—' : `${v}%`);
  const nota = (v) => formatoNota(v);

  const kpis = `
    <section class="grid kpis">
      ${kpi('Estudiantes', r.estudiantes)}
      ${kpi('Promedio general', nota(r.promedioGeneral))}
      ${kpi('Asistencia general', pct(r.asistenciaGeneral))}
      ${kpi('En riesgo (promedio menor a 4,0)', r.enRiesgo)}
    </section>`;

  const barra = `
    <div class="barra-busqueda filtros-informe" style="margin-top:var(--gutter)">
      ${cursos.length > 1 ? `
        <label>Curso
          <select data-filtro="cursoInforme">
            ${opciones([{ value: '', label: 'Todos los cursos' }, ...cursos.map((c) => ({ value: c, label: c }))], curso)}
          </select>
        </label>` : ''}
      <label>Mostrar
        <select data-filtro="alertaInforme">
          ${opciones([
            { value: '', label: 'Todos los estudiantes' },
            { value: 'riesgo', label: `Solo en riesgo (${r.enRiesgo})` },
            { value: 'asistencia', label: `Solo asistencia baja (${r.asistenciaBaja})` },
          ], alerta)}
        </select>
      </label>
      <p class="suave filtros-conteo">Mostrando ${filas.length} de ${todas.length} estudiantes</p>
    </div>`;

  return `
    ${encabezado('Informes por rol', 'Solo incluyen a los estudiantes que tu rol puede ver. El CSV descargado incluye a todos, sin filtros.',
      `<button class="primario" data-action="descargarInforme">Descargar CSV</button>`)}
    ${kpis}
    ${barra}
    <section class="tarjeta">
      ${tabla([
        { titulo: 'Estudiante', valor: (f) => `<strong>${esc(f.estudiante)}</strong>` },
        { titulo: 'Curso', valor: (f) => esc(f.curso) },
        { titulo: 'Promedio', valor: (f) => f.promedio === null ? '—' : badgeNota(f.promedio) },
        { titulo: 'Asistencia', valor: (f) => f.asistencia === null ? '—' : badge(pct(f.asistencia), f.asistencia < UMBRAL_ASISTENCIA ? 'alerta' : 'ok') },
        { titulo: 'Recomendaciones', valor: (f) => f.recomendacionesSugeridas ? badge(String(f.recomendacionesSugeridas), 'alerta') : '0' },
      ], filas)}
    </section>`;
}

export function exportarInforme(ctx) {
  const filas = construirInforme(ctx.usuario, ctx.almacen);
  descargar(`informe-${ctx.usuario.rol}-${new Date().toISOString().slice(0, 10)}.csv`, aCSV(filas));
}

// ---------- Mi cuenta ----------

export function vistaCuenta(ctx) {
  const { usuario, almacen } = ctx;
  const establecimiento = almacen.buscar('establecimientos', establecimientoDe(almacen, usuario))?.nombre ?? '—';
  return `
    ${encabezado('Mi cuenta', 'Datos de tu cuenta y cambio de contraseña.')}
    <div class="grid dos">
      <section class="tarjeta">
        <h2>Datos</h2>
        <p><strong>${esc(usuario.nombre)}</strong></p>
        <p class="suave">Correo: ${esc(usuario.correo)}</p>
        <p class="suave">Rol: ${esc(etiquetaRol(usuario.rol))}</p>
        <p class="suave">Establecimiento: ${esc(establecimiento)}</p>
      </section>
      <section class="tarjeta">
        <h2>Cambiar contraseña</h2>
        <form data-form="cambiarPassword">
          <label>Contraseña actual<input name="actual" type="password" autocomplete="current-password" required></label>
          <label>Nueva contraseña (mínimo ${S.LARGO_MINIMO_PASSWORD} caracteres)<input name="nueva" type="password" autocomplete="new-password" minlength="${S.LARGO_MINIMO_PASSWORD}" required></label>
          <label>Repetir nueva contraseña<input name="confirmacion" type="password" autocomplete="new-password" required></label>
          <button class="primario" type="submit">Guardar contraseña</button>
        </form>
      </section>
    </div>`;
}

// ---------- Usuarios (administración) ----------

function vinculosDe(almacen, u) {
  if (u.rol === 'estudiante') return cursoDe(almacen, u);
  if (u.rol === 'docente') return cursoDe(almacen, u);
  if (u.rol === 'apoderado') {
    return u.estudianteIds.map((id) => nombreDe(almacen, id)).join(', ') || '—';
  }
  return '—';
}

function formularioUsuario(almacen, usuario, { editando = null, directivo }) {
  const cursos = almacen.todos('cursos').filter((c) => c.establecimientoId === usuario.establecimientoId);
  const estudiantes = almacen.todos('estudiantes')
    .filter((u) => u.establecimientoId === usuario.establecimientoId && u.activo);
  const rol = editando?.rol ?? 'estudiante';
  const seleccion = (lista, valores) => lista.map((o) => `<option value="${esc(o.value)}" ${valores.includes(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  const cursosSel = editando ? cursosDe(almacen, editando) : [];
  const estudiantesSel = editando?.estudianteIds ?? [];
  const cursosOpc = cursos.map((c) => ({ value: c.id, label: c.nombre }));
  const estudiantesOpc = estudiantes.map((e) => ({ value: e.id, label: `${e.nombre} · ${cursoDe(almacen, e)}` }));
  const camposAdmin = directivo ? `
    ${rol === 'apoderado' ? '' : `
      <label>Cursos (estudiante: uno; docente: los que imparte)
        <select name="cursoIds" multiple size="3">${seleccion(cursosOpc, cursosSel)}</select>
      </label>`}
    ${rol === 'apoderado' || !editando ? `
      <label>Estudiantes a cargo (solo apoderados)
        <select name="estudianteIds" multiple size="4">${seleccion(estudiantesOpc, estudiantesSel)}</select>
      </label>` : ''}` : '';

  return `
    <form data-form="${editando ? 'editarUsuario' : 'crearUsuario'}" class="grid dos" style="margin-top:1rem">
      ${editando ? `<input type="hidden" name="id" value="${esc(editando.id)}">` : ''}
      <label>Nombre<input name="nombre" required maxlength="120" value="${esc(editando?.nombre ?? '')}"></label>
      <label>Correo<input name="correo" type="email" required value="${esc(editando?.correo ?? '')}"></label>
      ${editando ? '' : `
        <label>Rol
          <select name="rol">${seleccion([
            { value: 'estudiante', label: 'Estudiante' }, { value: 'apoderado', label: 'Apoderado' },
            { value: 'docente', label: 'Docente' }, { value: 'directivo', label: 'Equipo directivo' },
          ], [])}</select>
        </label>`}
      ${camposAdmin}
      <div class="acciones" style="align-self:end">
        <button class="primario" type="submit">${editando ? 'Guardar cambios' : 'Crear cuenta'}</button>
        ${editando ? '<button type="button" class="fantasma" data-action="cancelarEdicionUsuario">Cancelar</button>' : ''}
      </div>
    </form>`;
}

export function vistaUsuarios(ctx) {
  const { usuario, almacen, editandoId } = ctx;
  const directivo = puede(usuario, PERMISOS.USUARIOS_GESTIONAR);
  const lista = directivo
    ? todosLosUsuarios(almacen).filter((u) => establecimientoDe(almacen, u) === usuario.establecimientoId)
    : estudiantesVisibles(usuario, almacen);
  const editando = editandoId ? lista.find((u) => u.id === editandoId) ?? null : null;
  const puedeEditar = (u) => directivo || (u.rol === 'estudiante' && puede(usuario, PERMISOS.USUARIOS_EDITAR_ESTUDIANTES));

  const filas = lista.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return `
    ${encabezado(directivo ? 'Usuarios del establecimiento' : 'Datos de mis estudiantes',
      directivo
        ? 'Crea, edita y da de baja cuentas. Las cuentas nuevas reciben una contraseña temporal.'
        : 'Puedes corregir el nombre y el correo de tus estudiantes. Los cursos los gestiona el equipo directivo.')}
    ${directivo ? `
      <details class="tarjeta" style="margin-bottom:var(--gutter)">
        <summary><strong>Nueva cuenta</strong> <span class="suave">(recibirá una contraseña temporal)</span></summary>
        ${formularioUsuario(almacen, usuario, { directivo })}
      </details>` : ''}
    ${editando ? `
      <section class="tarjeta" style="margin-bottom:var(--gutter)">
        <h2>Editar a ${esc(editando.nombre)}</h2>
        ${formularioUsuario(almacen, usuario, { editando, directivo })}
      </section>` : ''}
    <div class="tabla-alta">
      ${tabla([
        { titulo: 'Nombre', valor: (u) => `<strong>${esc(u.nombre)}</strong>` },
        { titulo: 'Correo', valor: (u) => esc(u.correo) },
        { titulo: 'Rol', valor: (u) => esc(etiquetaRol(u.rol)) },
        { titulo: 'Curso o vínculos', valor: (u) => esc(vinculosDe(almacen, u)) },
        { titulo: 'Estado', valor: (u) => u.activo ? badge('Activa', 'ok') : badge('De baja', 'peligro') },
        { titulo: 'Acciones', valor: (u) => `<div class="tabla-acciones">
            ${puedeEditar(u) && u.activo ? `<button data-action="editarUsuario" data-id="${esc(u.id)}">Editar</button>` : ''}
            ${puede(usuario, PERMISOS.RECUPERACION_GENERAR) && u.activo && u.id !== usuario.id ? `<button data-action="generarCodigoRecuperacion" data-id="${esc(u.id)}">Código de recuperación</button>` : ''}
            ${directivo && u.activo && u.id !== usuario.id ? `<button class="fantasma peligro" data-action="darDeBajaUsuario" data-id="${esc(u.id)}">Dar de baja</button>` : ''}
          </div>` },
      ], filas)}
    </div>`;
}

// Primer ingreso: la persona debe cambiar la contraseña temporal antes de usar la plataforma.
export function vistaCambioObligatorio(ctx) {
  const { usuario } = ctx;
  return `
    <section class="login">
      <div class="tarjeta login-form" style="max-width:460px;width:100%">
        <h2>Crea tu contraseña</h2>
        <p class="suave">Hola, ${esc(usuario.nombre.split(' ')[0])}. Ingresaste con una contraseña temporal. Para continuar, crea una contraseña nueva.</p>
        <form data-form="cambioObligatorio">
          <label>Contraseña temporal<input name="actual" type="password" autocomplete="current-password" required></label>
          <label>Nueva contraseña (mínimo 8, con letras y números)<input name="nueva" type="password" autocomplete="new-password" minlength="8" required></label>
          <label>Repetir nueva contraseña<input name="confirmacion" type="password" autocomplete="new-password" required></label>
          <div class="acciones" style="justify-content:space-between">
            <button class="primario" type="submit">Guardar y continuar</button>
            <button type="button" class="fantasma" data-action="cerrarSesion">Cerrar sesión</button>
          </div>
        </form>
      </div>
    </section>`;
}

// ---------- Ayuda ----------
// Muestra solo el manual del rol de la sesión: nunca el de otro rol.

export function vistaAyuda(ctx) {
  const manual = MANUALES[ctx.usuario.rol];
  if (!manual) return vacio('No hay manual para tu rol.');
  // Agrupa las acciones por pantalla, en el orden del menú.
  const grupos = manual.pantallas
    .map((clave) => ({ clave, acciones: manual.acciones.filter((a) => a.pantalla === clave) }))
    .filter((g) => g.acciones.length > 0);
  return `
    ${encabezado(manual.titulo, manual.resumen)}
    <div class="grid dos manual-grupos">
      ${grupos.map((g) => `
        <section class="tarjeta manual-grupo">
          <h2>${esc(etiquetaPantalla(g.clave))}</h2>
          <ul>
            ${g.acciones.map((a) => `<li>${esc(a.texto)}</li>`).join('')}
          </ul>
        </section>`).join('')}
    </div>
    <section class="tarjeta manual-sin-conexion" style="margin-top:var(--gutter)">
      <div>
        <h2>Sin conexión a internet</h2>
        <p class="suave">Si no hay red, puedes seguir trabajando. La guía rápida explica qué se guarda y cómo se envía.</p>
      </div>
      <a class="boton-enlace" href="ayuda/sin-conexion.html">Abrir la guía sin conexión</a>
    </section>`;
}

function etiquetaPantalla(clave) {
  return { inicio: 'Inicio', biblioteca: 'Biblioteca', tutorias: 'Tutorías', seguimiento: 'Seguimiento', recomendaciones: 'Recomendaciones', informes: 'Informes', cuenta: 'Mi cuenta', ayuda: 'Ayuda' }[clave] ?? clave;
}

export const VISTAS = {
  inicio: { titulo: 'Inicio', icono: '⌂', render: vistaInicio, permisos: [] },
  biblioteca: { titulo: 'Biblioteca', icono: '▤', render: vistaBiblioteca, permisos: [PERMISOS.BIBLIOTECA_VER] },
  tutorias: { titulo: 'Tutorías', icono: '✎', render: vistaTutorias, permisos: [PERMISOS.TUTORIAS_VER] },
  seguimiento: {
    titulo: 'Seguimiento', icono: '◔', render: vistaSeguimiento,
    permisos: [PERMISOS.SEGUIMIENTO_PROPIO, PERMISOS.SEGUIMIENTO_CURSO, PERMISOS.SEGUIMIENTO_ESTABLECIMIENTO],
  },
  recomendaciones: { titulo: 'Recomendaciones', icono: '★', render: vistaRecomendaciones, permisos: [PERMISOS.RECOMENDACIONES_VER] },
  informes: { titulo: 'Informes', icono: '▦', render: vistaInformes, permisos: [PERMISOS.INFORMES_GENERAR] },
  asistencia: { titulo: 'Asistencia', icono: '✓', render: vistaAsistencia, permisos: [PERMISOS.ASISTENCIA_REGISTRAR], oculta: true },
  cuenta: { titulo: 'Mi cuenta', icono: '⚙', render: vistaCuenta, permisos: [] },
  usuarios: {
    titulo: 'Usuarios', icono: '◉', render: vistaUsuarios,
    permisos: [PERMISOS.USUARIOS_GESTIONAR, PERMISOS.USUARIOS_EDITAR_ESTUDIANTES],
  },
  ayuda: { titulo: 'Ayuda', icono: '?', render: vistaAyuda, permisos: [] },
};

export function vistaPermitida(usuario, clave) {
  const vista = VISTAS[clave];
  if (!vista) return false;
  return vista.permisos.length === 0 || vista.permisos.some((p) => puede(usuario, p));
}

export { estudiantesVisibles };
