// Punto de entrada: sesión, enrutado por hash, render de la interfaz y acciones.

import { ESTADO_RECOMENDACION } from './domain/estados.js';
import { Almacen, ColaSincronizacion } from './core/sync.js';
import { buscarUsuario } from './core/usuarios.js';
import { Descargas } from './core/descargas.js';
import { sesionVencida } from './core/sesion.js';
import { estudiantesVisibles } from './core/rbac.js';
import { estadoIA, pedirSugerenciasIA, pedirPlanesIA } from './core/ia.js';
import * as S from './domain/servicios.js';
import { ValidationError } from './domain/models.js';
import { cargarDemo, CUENTAS_DEMO, PASSWORD_DEMO } from './data/seed.js';
import { esc, toast, encabezado, avisoCentral, confirmarCentral } from './ui/componentes.js';
import { VISTAS, vistaPermitida, exportarInforme, vistaCambioObligatorio } from './ui/vistas.js';

const SESION = 'edured:sesion';
const SIMULAR_OFFLINE = 'edured:simularOffline';
const VERSION_DATOS = 'edured:versionDatos';
const VERSION_ACTUAL = '14';
const ACTIVIDAD = 'edured:ultimaActividad';
const MENSAJE_INACTIVIDAD = 'Tu sesión se cerró por inactividad. Vuelve a ingresar.';
const app = document.getElementById('app');

// ---------- Almacenamiento y estado ----------

const storage = window.localStorage;
const almacen = Almacen.crear({
  storage,
  servidorStorage: storage,
  cola: new ColaSincronizacion(storage),
  estaEnLinea: () => navigator.onLine && storage.getItem(SIMULAR_OFFLINE) !== '1',
});

const descargas = new Descargas(storage);

const estado = {
  usuario: null,
  filtros: {},
  recursoAbierto: null,
  aviso: null,
  editandoId: null,
  recuperacion: false,
  ia: null,
  parametro: null,
  iaEnCurso: false,
};

function sesionGuardada() {
  const id = sessionStorage.getItem(SESION);
  if (!id) return null;
  if (sesionVencida(sessionStorage.getItem(ACTIVIDAD))) {
    sessionStorage.removeItem(SESION);
    estado.aviso = MENSAJE_INACTIVIDAD;
    return null;
  }
  return buscarUsuario(almacen, id);
}

function marcarActividad() {
  if (estado.usuario) sessionStorage.setItem(ACTIVIDAD, String(Date.now()));
}

function cerrarSesion(aviso = null) {
  sessionStorage.removeItem(SESION);
  sessionStorage.removeItem(ACTIVIDAD);
  estado.usuario = null;
  estado.recursoAbierto = null;
  estado.aviso = aviso;
  location.hash = '';
  renderRuta();
}

function ctx() {
  return {
    usuario: estado.usuario,
    almacen,
    filtros: estado.filtros,
    descargas,
    enLinea: almacen.estaEnLinea(),
    recursoAbierto: estado.recursoAbierto,
    parametro: estado.parametro,
    ia: { ...estado.ia, enCurso: estado.iaEnCurso },
    editandoId: estado.editandoId,
  };
}

// ---------- Login ----------

function vistaRecuperacion() {
  return `
    <section class="login">
      <div class="tarjeta login-form" style="max-width:460px;width:100%">
        <h2>Recuperar contraseña</h2>
        <p class="suave">Pide el código a la directiva de tu escuela. Vence en 15 minutos y sirve una sola vez.</p>
        <form data-form="restablecer">
          <label>Correo<input name="correo" type="email" autocomplete="username" required></label>
          <label>Código de 6 dígitos<input name="codigo" inputmode="numeric" pattern="\\d{6}" maxlength="6" required></label>
          <label>Nueva contraseña (mínimo 8, con letras y números)<input name="nueva" type="password" autocomplete="new-password" minlength="8" required></label>
          <label>Repetir nueva contraseña<input name="confirmacion" type="password" autocomplete="new-password" required></label>
          <div class="acciones" style="justify-content:space-between">
            <button class="primario" type="submit">Cambiar contraseña</button>
            <button type="button" class="fantasma" data-action="ocultarRecuperacion">Volver al ingreso</button>
          </div>
        </form>
      </div>
    </section>`;
}

function vistaLogin() {
  if (estado.recuperacion) {
    app.innerHTML = vistaRecuperacion();
    return;
  }
  app.innerHTML = `
    <section class="login">
      <div class="login-caja">
        <div class="login-marca">
          <div class="logo"><img src="assets/logo.png" alt="Logo de EduRed"></div>
          <h1>EduRed Araucanía</h1>
          <p class="login-bajada">Apoyo educativo para escuelas públicas del SLEP Araucanía.</p>
          <ul class="login-lista">
            <li>Recursos, tutorías y seguimiento en un mismo lugar</li>
            <li>Cada rol ve solo lo que le corresponde</li>
            <li>Sigue funcionando cuando no hay internet</li>
          </ul>
        </div>
        <div class="login-panel">
          <div class="tarjeta login-form">
            <h2>Ingresar</h2>
            ${estado.aviso ? `<p class="login-aviso" role="status">${esc(estado.aviso)}</p>` : ''}
            <form data-form="login">
              <label>Correo<input name="correo" type="email" autocomplete="username" required></label>
              <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
              <button type="button" class="olvido-contrasena" data-action="mostrarRecuperacion">¿Olvidaste tu contraseña?</button>
              <p id="error-login" class="login-error" hidden></p>
              <button class="primario" type="submit" style="width:100%">Entrar</button>
            </form>
          </div>
          <div class="tarjeta login-demo">
            <h3>Cuentas de demostración</h3>
            <p class="suave">Contraseña para todas: <code>${esc(PASSWORD_DEMO)}</code></p>
            <div class="demo-grid">
              ${CUENTAS_DEMO.map(({ correo, rol, nombre }) => `
                <button class="demo-item" data-action="cuentaDemo" data-correo="${esc(correo)}">
                  <strong>${esc(rol)}</strong>
                  <small>${esc(nombre)}</small>
                </button>`).join("")}
            </div>
          </div>
        </div>
      </div>
    </section>`;
}

// ---------- Shell ----------

function navegacion() {
  const claves = Object.keys(VISTAS).filter((k) => !VISTAS[k].oculta && vistaPermitida(estado.usuario, k));
  const actual = rutaActual();
  return claves.map((k) => `
    <a href="#/${k}" ${k === actual ? 'aria-current="page"' : ''}>
      <span class="icono" aria-hidden="true">${VISTAS[k].icono}</span>
      <span>${esc(VISTAS[k].titulo)}</span>
    </a>`).join('');
}

function rutaActual() {
  return location.hash.replace('#/', '') || 'inicio';
}

function estadoRed() {
  const enLinea = almacen.estaEnLinea();
  const pendientes = almacen.cola.cantidad();
  return `
    <div class="estado-red" role="status">
      <span class="punto ${enLinea ? '' : 'off'}" aria-hidden="true"></span>
      ${enLinea ? 'En línea' : 'Sin conexión: los cambios se guardan en este equipo'}
      ${pendientes ? `· ${pendientes} pendiente${pendientes > 1 ? 's' : ''}` : ''}
    </div>`;
}

function shell(contenidoHtml) {
  const u = estado.usuario;
  const simulando = storage.getItem(SIMULAR_OFFLINE) === '1';
  app.innerHTML = `
    <div class="shell">
      <aside class="barra-lateral" aria-label="Navegación principal">
        <div class="marca"><div class="logo"><img src="assets/logo.png" alt="Logo de EduRed"></div><span>EduRed</span></div>
        <nav class="nav">${navegacion()}</nav>
        <div style="margin-top:auto" class="suave">
          <div><strong>${esc(u.nombre)}</strong></div>
          <div>${esc(u.rol)}</div>
          <button class="fantasma" data-action="cerrarSesion" style="padding:.4rem 0;color:var(--peligro)">Cerrar sesión</button>
        </div>
      </aside>
      <div class="contenido">
        <div class="topbar">
          ${estadoRed()}
          <div class="acciones">
            <button data-action="alternarSimulacion" aria-pressed="${simulando}">${simulando ? 'Volver a en línea' : 'Simular sin conexión'}</button>
            <button data-action="sincronizar">Sincronizar</button>
          </div>
        </div>
        <main id="vista">${contenidoHtml}</main>
      </div>
      <nav class="barra-inferior" aria-label="Navegación móvil">${navegacion()}</nav>
    </div>`;
}

function renderRuta() {
  const u = estado.usuario;
  if (!u) return vistaLogin();
  // Primer ingreso con contraseña temporal: no se entra a la app hasta cambiarla.
  if (u.debeCambiarPassword) {
    app.innerHTML = vistaCambioObligatorio({ usuario: u });
    return;
  }
  const [clave, parametro] = rutaActual().split('/');
  estado.parametro = parametro ?? null;
  if (!VISTAS[clave] || !vistaPermitida(u, clave)) {
    location.hash = '#/inicio';
    return;
  }
  try {
    shell(VISTAS[clave].render(ctx()));
  } catch (error) {
    shell(encabezado('No se pudo mostrar esta vista', error.message));
  }
}

// ---------- Acciones ----------

const acciones = {
  cuentaDemo: ({ correo }) => {
    document.querySelector('input[name="correo"]').value = correo;
    document.querySelector('input[name="password"]').value = PASSWORD_DEMO;
    document.querySelector('form[data-form="login"] button[type="submit"]').focus();
  },
  editarUsuario: ({ id }) => {
    estado.editandoId = id;
    renderRuta();
    document.querySelector('form[data-form="editarUsuario"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  mostrarRecuperacion: () => {
    estado.recuperacion = true;
    renderRuta();
  },
  ocultarRecuperacion: () => {
    estado.recuperacion = false;
    renderRuta();
  },
  generarCodigoRecuperacion: async ({ id }) => {
    const { codigo } = await S.generarCodigoRecuperacion(estado.usuario, almacen, id);
    const cuenta = buscarUsuario(almacen, id);
    avisoCentral(`Código de recuperación para ${cuenta?.nombre ?? 'esta cuenta'}: ${codigo}. `
      + 'Vence en 15 minutos y sirve una sola vez. Entrégalo en persona; no se volverá a mostrar.');
  },
  cancelarEdicionUsuario: () => {
    estado.editandoId = null;
    renderRuta();
  },
  darDeBajaUsuario: async ({ id }) => {
    const cuenta = buscarUsuario(almacen, id);
    const confirmado = await confirmarCentral(
      `¿Dar de baja a ${cuenta?.nombre ?? 'esta cuenta'}? Ya no podrá ingresar. Sus notas y registros se conservan.`,
      'Dar de baja',
    );
    if (!confirmado) return;
    S.darDeBajaUsuario(estado.usuario, almacen, id);
    if (estado.editandoId === id) estado.editandoId = null;
    toast('Cuenta dada de baja.');
    renderRuta();
  },
  cerrarSesion: async () => {
    const confirmado = await confirmarCentral('¿Seguro que quieres cerrar sesión?', 'Cerrar sesión');
    if (confirmado) cerrarSesion();
  },
  alternarSimulacion: () => {
    const simulando = storage.getItem(SIMULAR_OFFLINE) === '1';
    storage.setItem(SIMULAR_OFFLINE, simulando ? '0' : '1');
    if (simulando) {
      // Al volver la conexión, los cambios pendientes se envían solos.
      const n = almacen.sincronizar();
      toast(n ? `Conexión restablecida: se enviaron ${n} cambios.` : 'Conexión restablecida.');
    } else {
      toast('Modo sin conexión activado: tus cambios se guardan en este equipo.');
    }
    renderRuta();
  },
  sincronizar: () => {
    const n = almacen.sincronizar();
    toast(n ? `Se sincronizaron ${n} cambios.` : 'No hay cambios pendientes.', '');
    renderRuta();
  },
  aprobarRecurso: ({ id }) => {
    S.aprobarRecurso(estado.usuario, almacen, id);
    toast('Recurso aprobado.');
    renderRuta();
  },
  rechazarRecurso: async ({ id }) => {
    const recurso = almacen.buscar('recursos', id);
    const confirmado = await confirmarCentral(`¿Rechazar "${recurso?.titulo ?? 'este recurso'}"?`, 'Rechazar');
    if (!confirmado) return;
    S.rechazarRecurso(estado.usuario, almacen, id);
    toast('Recurso rechazado.');
    renderRuta();
  },
  abrirRecurso: ({ id }) => {
    estado.recursoAbierto = id;
    renderRuta();
    document.querySelector('.visor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  cerrarRecurso: () => {
    estado.recursoAbierto = null;
    renderRuta();
  },
  descargarRecurso: ({ id }) => {
    const recurso = almacen.buscar('recursos', id);
    if (!recurso || recurso.estado !== 'aprobado') throw new ValidationError('Solo se guardan recursos aprobados.');
    descargas.agregar(recurso);
    toast('Recurso guardado en este equipo.');
    renderRuta();
  },
  quitarDescarga: ({ id }) => {
    descargas.quitar(id);
    toast('Recurso quitado de este equipo.');
    renderRuta();
  },
  inscribirse: ({ id }) => {
    S.inscribirse(estado.usuario, almacen, id);
    toast('Te inscribiste en la tutoría.');
    renderRuta();
  },
  cancelarInscripcion: ({ id }) => {
    S.cancelarInscripcion(estado.usuario, almacen, id);
    toast('Inscripción cancelada.');
    renderRuta();
  },
  marcarRecomendacion: ({ id, estado: nuevo }) => {
    S.marcarRecomendacion(estado.usuario, almacen, id, nuevo);
    toast('Recomendación actualizada.');
    renderRuta();
  },
  alternarRegla: ({ id }) => {
    S.alternarRegla(estado.usuario, almacen, id);
    toast('Regla actualizada.');
    renderRuta();
  },
  pedirSugerenciasIA: async ({ curso }) => {
    if (estado.iaEnCurso) return; // una sola consulta a la vez: cada llamada cuesta tokens
    const cliente = almacen.estaEnLinea() ? pedirSugerenciasIA : () => Promise.reject(new Error('Sin conexión.'));
    estado.iaEnCurso = true;
    renderRuta();
    let r;
    try {
      r = await S.solicitarSugerenciasIA(estado.usuario, almacen, { cursoId: curso }, cliente);
    } finally {
      estado.iaEnCurso = false;
    }
    if (r.estado === 'respaldo') {
      toast(`${r.motivo} Se generaron ${r.reglas} recomendaciones por reglas.`);
    } else if (r.estado === 'sin_necesidad') {
      toast('Ningún estudiante necesita sugerencias de IA ahora.');
    } else {
      toast(`Se crearon ${r.creadas} sugerencias de IA para revisar.`);
    }
    renderRuta();
  },
  generarPlanesIA: async ({ curso }) => {
    if (estado.iaEnCurso) return;
    const cliente = almacen.estaEnLinea() ? pedirPlanesIA : () => Promise.reject(new Error('Sin conexión.'));
    estado.iaEnCurso = true;
    renderRuta();
    let r;
    try {
      r = await S.generarPlanesIA(estado.usuario, almacen, { cursoId: curso }, cliente);
    } finally {
      estado.iaEnCurso = false;
    }
    if (r.estado === 'respaldo') {
      toast(`${r.motivo} No se crearon planes; las reglas siguen activas.`);
    } else if (r.estado === 'sin_necesidad') {
      toast('Ninguna estudiante tiene asignaturas bajo 4,0 para un plan nuevo.');
    } else {
      const omitidos = r.omitidos ? ` ${r.omitidos} ya tienen un plan reciente.` : '';
      toast(`Se crearon ${r.creados} planes en borrador para revisar.${omitidos}`);
    }
    renderRuta();
  },
  revisarPlan: ({ id, decision }) => {
    S.revisarPlan(estado.usuario, almacen, id, decision);
    toast(decision === 'aprobar' ? 'Plan aprobado: la estudiante ya lo puede ver.' : 'Plan descartado.');
    renderRuta();
  },
  revisarSugerenciaIA: ({ id, decision }) => {
    S.revisarSugerenciaIA(estado.usuario, almacen, id, decision);
    toast(decision === 'aprobar' ? 'Sugerencia aprobada: el estudiante ya la puede ver.' : 'Sugerencia descartada.');
    renderRuta();
  },
  generarRecomendacionesCurso: async ({ curso }) => {
    const alcance = estudiantesVisibles(estado.usuario, almacen).filter((e) => !curso || e.cursoId === curso);
    const nombreCurso = curso ? almacen.buscar('cursos', curso)?.nombre : null;
    const lugar = nombreCurso ? ` de ${nombreCurso}` : '';
    const confirmado = await confirmarCentral(
      `Se revisarán ${alcance.length} estudiantes${lugar}. ¿Generar recomendaciones con las reglas aprobadas?`,
      'Generar',
    );
    if (!confirmado) return;

    let creadas = 0;
    let conNuevas = 0;
    let yaVigentes = 0;
    let sinRegla = 0;
    alcance.forEach((e) => {
      const vigentesAntes = almacen.filtrar('recomendaciones', (r) => r.estudianteId === e.id && r.estado !== ESTADO_RECOMENDACION.DESCARTADA).length;
      const nuevas = S.generarRecomendaciones(estado.usuario, almacen, e.id).length;
      creadas += nuevas;
      if (nuevas > 0) conNuevas += 1;
      else if (vigentesAntes > 0) yaVigentes += 1;
      else sinRegla += 1;
    });
    avisoCentral(
      `Listo: se crearon ${creadas} recomendaciones para ${conNuevas} estudiantes. `
      + `${yaVigentes} ya tenían recomendaciones vigentes y ${sinRegla} no tienen notas bajo el umbral de una regla vigente.`,
    );
    renderRuta();
  },
  descargarInforme: () => exportarInforme(ctx()),
};

const formularios = {
  login: async (form) => {
    const datos = new FormData(form);
    try {
      const usuario = await S.ingresar(almacen, datos.get('correo'), datos.get('password'));
      sessionStorage.setItem(SESION, usuario.id);
      estado.usuario = usuario;
      estado.aviso = null;
      marcarActividad();
      location.hash = '#/inicio';
      renderRuta();
    } catch (error) {
      const aviso = document.getElementById('error-login');
      aviso.hidden = false;
      aviso.textContent = error.message;
    }
  },
  proponerRecurso: (form) => {
    const d = new FormData(form);
    S.proponerRecurso(estado.usuario, almacen, {
      titulo: d.get('titulo').trim(),
      tipo: d.get('tipo'),
      asignaturaId: d.get('asignaturaId'),
      nivel: d.get('nivel'),
      contenido: d.get('contenido').trim(),
      enlace: d.get('enlace').trim(),
    });
    toast('Propuesta enviada. Queda pendiente de aprobación.');
    renderRuta();
  },
  crearTutoria: (form) => {
    const d = new FormData(form);
    S.crearTutoria(estado.usuario, almacen, {
      titulo: d.get('titulo').trim(),
      asignaturaId: d.get('asignaturaId'),
      cursoId: d.get('cursoId'),
      inicio: new Date(d.get('inicio')).toISOString(),
      cupos: Number(d.get('cupos')),
    });
    toast('Tutoría creada.');
    renderRuta();
  },
  guardarAsistencia: (form) => {
    const marcados = new Set(new FormData(form).getAll('presente'));
    const inscritos = almacen.filtrar('inscripciones', (i) => i.tutoriaId === form.dataset.tutoria && i.estado === 'inscrita');
    const marcas = inscritos.map((i) => ({ estudianteId: i.estudianteId, presente: marcados.has(i.estudianteId) }));
    S.registrarAsistencia(estado.usuario, almacen, form.dataset.tutoria, marcas);
    toast('Asistencia registrada.');
    location.hash = '#/tutorias';
  },
  registrarResultado: (form) => {
    const d = new FormData(form);
    S.registrarResultado(estado.usuario, almacen, {
      estudianteId: d.get('estudianteId'),
      asignaturaId: d.get('asignaturaId'),
      nombreEvaluacion: d.get('nombreEvaluacion').trim(),
      nota: Number(d.get('nota')),
    });
    toast('Nota registrada.');
    renderRuta();
  },
  corregirResultado: (form) => {
    const d = new FormData(form);
    S.corregirResultado(estado.usuario, almacen, {
      resultadoId: d.get('resultadoId'),
      nota: d.get('nota'),
      motivo: d.get('motivo'),
    });
    toast('Nota corregida. Quedó registrada en el historial.');
    renderRuta();
  },
  generarRecomendaciones: (form) => {
    const estudianteId = new FormData(form).get('estudianteId');
    const nuevas = S.generarRecomendaciones(estado.usuario, almacen, estudianteId);
    if (nuevas.length) {
      toast(`Se generaron ${nuevas.length} recomendación(es).`);
    } else {
      const vigentes = almacen.filtrar('recomendaciones', (r) => r.estudianteId === estudianteId && r.estado !== ESTADO_RECOMENDACION.DESCARTADA);
      const nombre = buscarUsuario(almacen, estudianteId)?.nombre ?? 'Esta estudiante';
      toast(vigentes.length
        ? `${nombre} ya tiene ${vigentes.length} recomendación(es) vigente(s). Cambia el filtro a "Todas" para verlas, o descártalas para proponerlas de nuevo.`
        : `${nombre} no tiene asignaturas con nota bajo el umbral de una regla vigente.`);
    }
    renderRuta();
  },
  restablecer: async (form) => {
    const d = new FormData(form);
    await S.restablecerPassword(almacen, {
      correo: d.get('correo'),
      codigo: d.get('codigo'),
      nueva: d.get('nueva'),
      confirmacion: d.get('confirmacion'),
    });
    estado.recuperacion = false;
    toast('Contraseña actualizada. Ya puedes ingresar con tu nueva contraseña.');
    renderRuta();
  },
  cambioObligatorio: async (form) => {
    const d = new FormData(form);
    await S.cambiarPassword(estado.usuario, almacen, {
      actual: d.get('actual'),
      nueva: d.get('nueva'),
      confirmacion: d.get('confirmacion'),
    });
    estado.usuario = buscarUsuario(almacen, estado.usuario.id);
    toast('Contraseña creada. Bienvenida o bienvenido a EduRed.');
    renderRuta();
  },
  crearUsuario: async (form) => {
    const d = new FormData(form);
    const { usuario: nuevo, passwordTemporal } = await S.crearUsuario(estado.usuario, almacen, {
      nombre: d.get('nombre'),
      correo: d.get('correo'),
      rol: d.get('rol'),
      cursoIds: d.getAll('cursoIds'),
      estudianteIds: d.getAll('estudianteIds'),
    });
    form.reset();
    avisoCentral(`Cuenta creada para ${nuevo.nombre}. Contraseña temporal: ${passwordTemporal}. `
      + 'Entrégala en persona: la persona deberá cambiarla al ingresar. No se volverá a mostrar.');
    renderRuta();
  },
  editarUsuario: (form) => {
    const d = new FormData(form);
    const cambios = { nombre: d.get('nombre'), correo: d.get('correo') };
    if (form.querySelector('[name="cursoIds"]')) cambios.cursoIds = d.getAll('cursoIds');
    if (form.querySelector('[name="estudianteIds"]')) cambios.estudianteIds = d.getAll('estudianteIds');
    S.editarUsuario(estado.usuario, almacen, d.get('id'), cambios);
    estado.editandoId = null;
    toast('Datos actualizados.');
    renderRuta();
  },
  cambiarPassword: async (form) => {
    const d = new FormData(form);
    await S.cambiarPassword(estado.usuario, almacen, {
      actual: d.get('actual'),
      nueva: d.get('nueva'),
      confirmacion: d.get('confirmacion'),
    });
    form.reset();
    toast('Contraseña actualizada.');
  },
  guardarRegla: (form) => {
    const d = new FormData(form);
    S.guardarRegla(estado.usuario, almacen, {
      asignaturaId: d.get('asignaturaId'),
      umbral: Number(d.get('umbral')),
      recursoId: d.get('recursoId'),
    });
    toast('Regla guardada y aprobada.');
    renderRuta();
  },
};

// Delegación de eventos: un solo listener para toda la aplicación.
// Cualquier interacción renueva la sesión.
['pointerdown', 'keydown'].forEach((tipo) => document.addEventListener(tipo, marcarActividad, { capture: true }));

document.addEventListener('click', (evento) => {
  marcarActividad();
  const boton = evento.target.closest('[data-action]');
  if (!boton || boton.disabled) return;
  evento.preventDefault();
  ejecutar(() => acciones[boton.dataset.action]?.(boton.dataset));
});

document.addEventListener('submit', (evento) => {
  const form = evento.target.closest('form[data-form]');
  if (!form) return;
  marcarActividad();
  evento.preventDefault();
  ejecutar(() => formularios[form.dataset.form]?.(form));
});

// Enter en un campo de búsqueda no debe enviar un formulario por accidente (por ejemplo, una corrección).
document.addEventListener('keydown', (evento) => {
  if (evento.key === 'Enter' && evento.target.matches?.('input[data-filtro]')) evento.preventDefault();
});

document.addEventListener('change', (evento) => {
  const filtro = evento.target.closest('[data-filtro]');
  if (!filtro) return;
  estado.filtros[filtro.dataset.filtro] = filtro.value;
  renderRuta();
});

function ejecutar(fn) {
  try {
    const resultado = fn();
    if (resultado instanceof Promise) resultado.catch(mostrarError);
  } catch (error) {
    mostrarError(error);
  }
}

function mostrarError(error) {
  toast(error.message || 'Ocurrió un error inesperado.', 'error');
}

// ---------- Arranque ----------

window.addEventListener('hashchange', renderRuta);
window.addEventListener('online', () => {
  const n = almacen.sincronizar();
  if (n) toast(`Conexión recuperada: se enviaron ${n} cambios.`);
  renderRuta();
});
window.addEventListener('offline', renderRuta);

// Revisa la inactividad cada 30 segundos, aunque no haya interacción.
setInterval(() => {
  if (estado.usuario && sesionVencida(sessionStorage.getItem(ACTIVIDAD))) cerrarSesion(MENSAJE_INACTIVIDAD);
}, 30_000);

async function arrancar() {
  // Si cambian los datos de demostración, se recargan una vez por versión.
  if (!almacen.todos('docentes').length || storage.getItem(VERSION_DATOS) !== VERSION_ACTUAL) {
    await cargarDemo(almacen);
    storage.setItem(VERSION_DATOS, VERSION_ACTUAL);
  }
  estado.usuario = sesionGuardada();
  estado.ia = await estadoIA();
  renderRuta();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

arrancar();
