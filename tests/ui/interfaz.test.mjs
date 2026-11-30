// Pruebas de interfaz en Chrome real (puppeteer-core usa el Chrome instalado; no descarga uno).
// Ruta del navegador: variable CHROME_PATH, o Google Chrome en macOS por defecto.
// Si no hay navegador, las pruebas se omiten en lugar de fallar.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PUERTO = 8197;
const URL = `http://localhost:${PUERTO}/`;
const disponible = existsSync(CHROME);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let servidor;
let navegador;

async function esperarServidor() {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(URL);
      return;
    } catch {
      await sleep(200);
    }
  }
  throw new Error('El servidor local no respondió.');
}

before(async () => {
  if (!disponible) return;
  // EDURED_SIN_IA: las pruebas nunca llaman al modelo, aunque haya una clave en .env.
  servidor = spawn(process.execPath, ['scripts/servir.mjs'], {
    env: { ...process.env, PORT: String(PUERTO), EDURED_SIN_IA: '1' }, stdio: 'ignore',
  });
  await esperarServidor();
  navegador = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
});

after(async () => {
  await navegador?.close();
  servidor?.kill();
});

// Cada escenario usa un contexto nuevo: su propio localStorage y sessionStorage.
async function nuevaSesionDeNavegador() {
  const contexto = await navegador.createBrowserContext();
  const page = await contexto.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.setDefaultTimeout(20000);
  await page.goto(URL);
  await page.waitForSelector('form[data-form="login"]');
  return { page, cerrar: () => contexto.close() };
}

async function entrar(page, correo, clave = 'demo1234') {
  await page.type('input[name="correo"]', correo);
  await page.type('input[name="password"]', clave);
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('.barra-lateral');
}

const menu = (page) => page.$$eval('.barra-lateral .nav a span:last-child', (els) => els.map((e) => e.textContent.trim()));

async function irA(page, ruta) {
  await page.evaluate((r) => { location.hash = r; }, ruta);
  await page.waitForSelector('#vista h1');
}

const saltar = (nombre) => (disponible ? nombre : `${nombre} (omitida: no se encontró Chrome en ${CHROME})`);

test(saltar('cada rol ve solo los menús que le corresponden'), { skip: !disponible }, async () => {
  const esperado = {
    'docente@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Recomendaciones', 'Informes', 'Mi cuenta', 'Usuarios', 'Ayuda'],
    'ana@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Recomendaciones', 'Informes', 'Mi cuenta', 'Ayuda'],
    'apoderada@edured.cl': ['Inicio', 'Biblioteca', 'Seguimiento', 'Informes', 'Mi cuenta', 'Ayuda'],
    'directiva@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Informes', 'Mi cuenta', 'Usuarios', 'Ayuda'],
  };
  for (const [correo, menus] of Object.entries(esperado)) {
    const { page, cerrar } = await nuevaSesionDeNavegador();
    await entrar(page, correo);
    assert.deepEqual(await menu(page), menus, correo);
    await cerrar();
  }
});

test(saltar('una clave incorrecta muestra el error y no entra'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl', 'mala-clave').catch(() => {});
  await page.waitForFunction(() => !document.getElementById('error-login').hidden);
  const texto = await page.$eval('#error-login', (el) => el.textContent);
  assert.equal(texto, 'Correo o contraseña incorrectos.');
  assert.equal(await page.$('.barra-lateral'), null);
  await cerrar();
});

test(saltar('la biblioteca abre un recurso y solo el docente ve el formulario de propuesta'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/biblioteca');
  await page.click('button[data-action="abrirRecurso"][data-id="rec-1"]');
  await page.waitForSelector('.visor');
  const contenido = await page.$eval('.visor', (el) => el.textContent);
  assert.match(contenido, /Pregunta 1/);
  assert.ok(await page.$('form[data-form="proponerRecurso"]'), 'el docente propone recursos');
  await cerrar();

  const estudiante = await nuevaSesionDeNavegador();
  await entrar(estudiante.page, 'ana@edured.cl');
  await irA(estudiante.page, '#/biblioteca');
  assert.equal(await estudiante.page.$('form[data-form="proponerRecurso"]'), null, 'el estudiante no propone');
  await estudiante.cerrar();
});

test(saltar('sin conexión solo se ven los recursos guardados en este equipo'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'ana@edured.cl');
  await irA(page, '#/biblioteca');
  await page.click('button[data-action="descargarRecurso"][data-id="rec-1"]');
  await page.waitForSelector('button[data-action="quitarDescarga"][data-id="rec-1"]');

  await page.click('button[data-action="alternarSimulacion"]');
  await page.waitForSelector('.aviso');
  const tarjetas = await page.$$eval('article.recurso h3', (els) => els.map((e) => e.textContent));
  assert.deepEqual(tarjetas, ['Guía de comprensión lectora: el cuento corto']);
  await cerrar();
});

test(saltar('una sesión inactiva se cierra y avisa al volver a ingresar'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await page.evaluate(() => sessionStorage.setItem('edured:ultimaActividad', String(Date.now() - 31 * 60_000)));
  await page.reload();
  await page.waitForSelector('.login-aviso');
  assert.match(await page.$eval('.login-aviso', (el) => el.textContent), /inactividad/);
  await cerrar();
});

test(saltar('el docente corrige una nota eligiendo primero a la estudiante y la corrección queda en el historial'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/seguimiento');
  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));

  // Paso 1: buscar a la estudiante por nombre. Las asignaturas se habilitan solo después.
  const formulario = 'form[data-form="corregirResultado"]';
  await page.type('input[list="lista-estudiantes-correccion"]', 'Ana Quilodrán');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => !document.querySelector('form[data-form="corregirResultado"] select[name="resultadoId"]').disabled);
  const opciones = await page.$$eval(`${formulario} select[name="resultadoId"] option`, (os) => os.map((o) => o.textContent));
  assert.equal(opciones.length, 9, 'solo las asignaturas de la estudiante elegida');

  // Paso 2: elegir la nota, la nueva nota y el motivo.
  await page.select(`${formulario} select[name="resultadoId"]`, await page.$eval(`${formulario} select[name="resultadoId"]`, (s) => s.options[0].value));
  await page.type(`${formulario} input[name="nota"]`, '6');
  await page.type(`${formulario} input[name="motivo"]`, 'Corrección de prueba');
  await page.click(`${formulario} button[type="submit"]`);
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('Corrección de prueba'));
  assert.match(await page.$eval('#vista', (el) => el.innerText), /Historial de correcciones/);
  await cerrar();
});

test(saltar('recomendaciones: el docente genera para un estudiante desde el selector, sin lista de botones'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/recomendaciones');
  assert.equal(await page.$$eval('[data-action="generarRecomendaciones"]', (els) => els.length), 0);
  const valor = await page.$eval('form[data-form="generarRecomendaciones"] select[name="estudianteId"]', (s) => [...s.options].find((o) => o.text === 'Benjamín Caniupán').value);
  await page.select('form[data-form="generarRecomendaciones"] select[name="estudianteId"]', valor);
  await page.click('form[data-form="generarRecomendaciones"] button[type="submit"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Se generaron 1')));
  await cerrar();
});

test(saltar('sin conexión, una propuesta se guarda en el equipo, sobrevive a recargar y se envía al volver la red'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente.rural@edured.cl');
  await irA(page, '#/biblioteca');
  await page.click('button[data-action="alternarSimulacion"]');
  await page.waitForSelector('.aviso');

  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));
  const formulario = 'form[data-form="proponerRecurso"]';
  await page.type(`${formulario} input[name="titulo"]`, 'Recurso propuesto sin red');
  await page.type(`${formulario} textarea[name="contenido"]`, 'Texto escrito en la escuela rural.');
  await page.click(`${formulario} button[type="submit"]`);
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('Recurso propuesto sin red'));
  assert.match(await page.$eval('#vista', (el) => el.innerText), /Pendiente de enviar/);

  // Recargar la página (por ejemplo, al reabrir el navegador) no debe perder el cambio.
  await page.reload();
  await page.waitForSelector('.barra-lateral');
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('Recurso propuesto sin red'));

  await page.click('button[data-action="alternarSimulacion"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('enviaron 1')));
  const enServidor = await page.evaluate(() => localStorage.getItem('edured-servidor:recursos') ?? '');
  assert.match(enServidor, /Recurso propuesto sin red/);
  await cerrar();
});

// ---------- Fase 4: pruebas funcionales, técnicas y de seguridad ----------

const RUTAS_POR_ROL = {
  'docente@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta', 'usuarios', 'ayuda'],
  'ana@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta', 'ayuda'],
  'apoderada@edured.cl': ['inicio', 'biblioteca', 'seguimiento', 'informes', 'cuenta', 'ayuda'],
  'directiva@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'informes', 'cuenta', 'usuarios', 'ayuda'],
};

test(saltar('funcional: cada vista de cada rol se muestra sin errores ni escapes de consola'), { skip: !disponible }, async () => {
  for (const [correo, rutas] of Object.entries(RUTAS_POR_ROL)) {
    const { page, cerrar } = await nuevaSesionDeNavegador();
    const errores = [];
    page.on('pageerror', (e) => errores.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errores.push(`console: ${m.text()}`); });
    await entrar(page, correo);
    for (const ruta of rutas) {
      await irA(page, `#/${ruta}`);
      await sleep(150);
      const texto = await page.$eval('#vista', (el) => el.innerText);
      assert.equal(texto.includes('No se pudo mostrar esta vista'), false, `${correo} → ${ruta}`);
    }
    assert.deepEqual(errores, [], `${correo}: errores de consola`);
    await cerrar();
  }
});

test(saltar('técnica: cada vista se dibuja en menos de 1,5 segundos con los datos demo'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  const lentas = [];
  for (const ruta of RUTAS_POR_ROL['docente@edured.cl']) {
    const inicio = Date.now();
    await irA(page, `#/${ruta}`);
    const duracion = Date.now() - inicio;
    if (duracion > 1500) lentas.push(`${ruta}: ${duracion} ms`);
  }
  assert.deepEqual(lentas, []);
  await cerrar();
});

test(saltar('técnica: en pantalla de teléfono no hay desplazamiento horizontal'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await entrar(page, 'docente@edured.cl');
  const desbordes = [];
  for (const ruta of RUTAS_POR_ROL['docente@edured.cl']) {
    await irA(page, `#/${ruta}`);
    await sleep(150);
    const ancho = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (ancho > 1) desbordes.push(`${ruta}: ${ancho}px`);
  }
  assert.deepEqual(desbordes, []);
  await cerrar();
});

test(saltar('funcional: el usuario cambia su contraseña y la nueva funciona al volver a entrar'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'ana@edured.cl');
  await irA(page, '#/cuenta');
  await page.type('form[data-form="cambiarPassword"] input[name="actual"]', 'demo1234');
  await page.type('form[data-form="cambiarPassword"] input[name="nueva"]', 'nueva1234');
  await page.type('form[data-form="cambiarPassword"] input[name="confirmacion"]', 'nueva1234');
  await page.click('form[data-form="cambiarPassword"] button[type="submit"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Contraseña actualizada')));

  await page.click('button[data-action="cerrarSesion"]');
  // La app pide confirmación antes de cerrar la sesión.
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForSelector('form[data-form="login"]');
  await sleep(300); // la app vuelve a dibujar el login al cambiar la ruta; esperamos a que termine
  await entrar(page, 'ana@edured.cl', 'nueva1234');
  assert.ok(await page.$('.barra-lateral'), 'entra con la contraseña nueva');
  await cerrar();
});

test(saltar('seguridad: la política de contenido bloquea scripts externos'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  const politica = await page.$eval('meta[http-equiv="Content-Security-Policy"]', (m) => m.content);
  assert.match(politica, /script-src 'self'/);
  assert.match(politica, /object-src 'none'/);
  await cerrar();
});

// ---------- IA: revisión humana y aviso cuando no hay servicio ----------

async function cambiarCuenta(page, correo, clave = 'demo1234') {
  await page.click('button[data-action="cerrarSesion"]');
  // La app pide confirmación antes de cerrar la sesión.
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForSelector('form[data-form="login"]');
  await sleep(300);
  await entrar(page, correo, clave);
}

test(saltar('IA: sin servicio, el docente ve el aviso y el botón queda desactivado'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/recomendaciones');
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('IA no disponible'));
  const desactivado = await page.$eval('button[data-action="pedirSugerenciasIA"]', (b) => b.disabled);
  assert.equal(desactivado, true);
  await cerrar();
});

test(saltar('IA: una sugerencia pendiente la ve el docente; el estudiante solo la ve cuando la aprueba'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  const texto = 'Sugerencia de prueba de IA.';
  await entrar(page, 'docente@edured.cl');
  // La sugerencia existe igual en la copia local y en el servidor (como si llegara desde la IA).
  await page.evaluate((motivo) => {
    const nueva = {
      id: 'rec-ia-prueba', estudianteId: 'usr-est-benjamin', reglaId: null, recursoId: 'rec-3',
      motivo, origen: 'ia', estado: 'pendiente_revision', revisadaPor: null, creadoEn: new Date().toISOString(),
    };
    ['edured:recomendaciones', 'edured-servidor:recomendaciones'].forEach((clave) => {
      const lista = JSON.parse(localStorage.getItem(clave));
      localStorage.setItem(clave, JSON.stringify([...lista, nueva]));
    });
  }, texto);

  await irA(page, '#/recomendaciones');
  await page.waitForFunction((t) => document.querySelector('#vista').innerText.includes(t), {}, texto);

  await cambiarCuenta(page, 'benjamin@edured.cl');
  await irA(page, '#/recomendaciones');
  await sleep(200);
  assert.equal((await page.$eval('#vista', (el) => el.innerText)).includes(texto), false, 'el estudiante no ve la sugerencia pendiente');

  await cambiarCuenta(page, 'docente@edured.cl');
  await irA(page, '#/recomendaciones');
  await page.waitForSelector('button[data-action="revisarSugerenciaIA"][data-decision="aprobar"]');
  await page.click('button[data-action="revisarSugerenciaIA"][data-decision="aprobar"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Sugerencia aprobada')));

  await cambiarCuenta(page, 'benjamin@edured.cl');
  await irA(page, '#/recomendaciones');
  await page.waitForFunction((t) => document.querySelector('#vista').innerText.includes(t), {}, texto);
  await cerrar();
});

test(saltar('planes de mejora: el docente aprueba un borrador; la estudiante lo ve; la apoderada no'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  const paso = 'Repasa el cuento';
  await entrar(page, 'docente@edured.cl');
  // Un borrador de plan, como si la IA lo hubiera creado (en la copia local y en el servidor).
  await page.evaluate((titulo) => {
    const plan = {
      id: 'plan-prueba', estudianteId: 'usr-est-ana', periodo: '2026-1', origen: 'ia', estado: 'borrador',
      pasos: [{ asignaturaId: 'asg-len', titulo, descripcion: 'Lee cada día diez minutos en voz alta.', recursoId: 'rec-1' }],
      revisadoPor: null, creadoEn: new Date().toISOString(),
    };
    ['edured:planes', 'edured-servidor:planes'].forEach((c) => localStorage.setItem(c, JSON.stringify([...JSON.parse(localStorage.getItem(c) ?? '[]'), plan])));
  }, paso);

  await irA(page, '#/recomendaciones');
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('Por revisar (1)'));
  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));
  assert.match(await page.$eval('#vista', (el) => el.innerText), /Repasa el cuento/);
  await page.click('button[data-action="revisarPlan"][data-decision="aprobar"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Plan aprobado')));

  await cambiarCuenta(page, 'ana@edured.cl');
  await irA(page, '#/informes');
  await page.waitForFunction((t) => document.querySelector('#vista').innerText.includes(t), {}, paso);

  await cambiarCuenta(page, 'apoderada@edured.cl');
  await irA(page, '#/informes');
  await sleep(300);
  assert.equal((await page.$eval('#vista', (el) => el.innerText)).includes('Mi plan de mejora'), false, 'la apoderada no ve el plan');
  await cerrar();
});

test(saltar('rechazo de recursos: el docente escribe el motivo y quien propuso el recurso lo ve'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  const motivo = 'El contenido no indica fuentes.';
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/biblioteca');
  await page.click('button[data-action="rechazarRecurso"][data-id="rec-4"]');
  await page.waitForSelector('.aviso-central textarea');
  // Sin motivo no se rechaza: el campo es obligatorio.
  await page.click('.aviso-central button[type="submit"]');
  assert.ok(await page.$('.aviso-central textarea'), 'el aviso sigue abierto sin motivo');
  await page.type('.aviso-central textarea', motivo);
  await page.click('.aviso-central button[type="submit"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Recurso rechazado')));

  await cambiarCuenta(page, 'docente.rural@edured.cl');
  await irA(page, '#/biblioteca');
  await page.waitForFunction((t) => document.querySelector('#vista').innerText.includes(t), {}, motivo);
  await cerrar();
});

// ---------- Guion UAT (tests/uat/guion-uat.md): casos E8, E9 y E12, y la regla sin aprobar ----------

test(saltar('UAT E8: la estudiante cancela su inscripción antes del inicio'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'ana@edured.cl');
  await irA(page, '#/tutorias');
  await page.click('button[data-action="cancelarInscripcion"][data-id="tut-1"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Inscripción cancelada')));
  await page.waitForSelector('button[data-action="inscribirse"][data-id="tut-1"]');
  await cerrar();
});

test(saltar('UAT E9: el docente registra la asistencia de una tutoría'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/tutorias');
  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));
  const formulario = 'form[data-form="guardarAsistencia"][data-tutoria="tut-1"]';
  await page.click(`${formulario} input[name="presente"][value="usr-est-ana"]`);
  await page.click(`${formulario} button[type="submit"]`);
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Asistencia guardada')));
  const registro = await page.evaluate(() => JSON.parse(localStorage.getItem('edured:asistencias'))
    .find((a) => a.tutoriaId === 'tut-1' && a.estudianteId === 'usr-est-ana'));
  assert.equal(registro?.presente, true);
  await cerrar();
});

test(saltar('UAT E12: la apoderada descarga un CSV solo con los datos de su hija'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'apoderada@edured.cl');
  await irA(page, '#/informes');
  // Captura el archivo que se genera al descargar, sin depender del navegador.
  await page.evaluate(() => {
    window.__csv = null;
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.__csv = blob; return original(blob); };
  });
  await page.click('button[data-action="descargarInforme"]');
  await page.waitForFunction(() => window.__csv !== null);
  const texto = await page.evaluate(() => window.__csv.text());
  const lineas = texto.trim().split('\n');
  assert.equal(lineas[0], 'estudiante,curso,promedio,asistencia_pct,recomendaciones_sugeridas');
  assert.equal(lineas.length, 2, 'una sola estudiante');
  assert.match(lineas[1], /^Ana Quilodrán,/);
  await cerrar();
});

test(saltar('reglas: una regla sin aprobación no muestra el botón de activar o desactivar'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/recomendaciones');
  await page.waitForSelector('#vista');
  assert.equal(await page.$('button[data-action="alternarRegla"][data-id="reg-3"]'), null);
  assert.match(await page.$eval('#vista', (el) => el.innerText), /Pendiente de aprobación/);
  await cerrar();
});

test(saltar('cerrar sesión pide confirmación y se puede cancelar'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'ana@edured.cl');
  await page.click('button[data-action="cerrarSesion"]');
  await page.waitForSelector('.aviso-central [data-cancelar]');
  await page.click('.aviso-central [data-cancelar]');
  assert.ok(await page.$('.barra-lateral'), 'al cancelar, la sesión sigue abierta');
  await page.click('button[data-action="cerrarSesion"]');
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForSelector('form[data-form="login"]');
  await cerrar();
});

// ---------- Administración de usuarios (tarea 3.6.2) ----------

test(saltar('usuarios: el directivo crea una cuenta y la persona debe cambiar la contraseña temporal al ingresar'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'directiva@edured.cl');
  await irA(page, '#/usuarios');
  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));
  await page.type('form[data-form="crearUsuario"] input[name="nombre"]', 'Lucía Pérez');
  await page.type('form[data-form="crearUsuario"] input[name="correo"]', 'lucia.perez@edured.cl');
  await page.select('form[data-form="crearUsuario"] select[name="cursoIds"]', 'cur-4a');
  await page.click('form[data-form="crearUsuario"] button[type="submit"]');
  await page.waitForSelector('.aviso-central');
  const texto = await page.$eval('.aviso-central', (el) => el.innerText);
  const temporal = texto.match(/Contraseña temporal: (\S+)\./)?.[1];
  assert.ok(temporal && temporal.length === 10, 'la contraseña temporal se muestra una vez');
  await page.click('.aviso-central [data-cerrar-aviso]');

  // Primer ingreso: la app pide crear la contraseña antes del menú, así que no usamos entrar().
  // El botón de la barra inferior de la sidebar queda al borde de la ventana: se dispara el clic en la página.
  await page.evaluate(() => document.querySelector('button[data-action="cerrarSesion"]').click());
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForSelector('form[data-form="login"]');
  await sleep(300); // el login se vuelve a dibujar al cambiar de ruta; esperamos a que termine
  await page.type('input[name="correo"]', 'lucia.perez@edured.cl');
  await page.type('input[name="password"]', temporal);
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('form[data-form="cambioObligatorio"]');
  assert.equal(await page.$eval('.login-form h2', (el) => el.textContent), 'Crea tu contraseña');
  await page.type('form[data-form="cambioObligatorio"] input[name="actual"]', temporal);
  await page.type('form[data-form="cambioObligatorio"] input[name="nueva"]', 'nuevaClave2026');
  await page.type('form[data-form="cambioObligatorio"] input[name="confirmacion"]', 'nuevaClave2026');
  await page.click('form[data-form="cambioObligatorio"] button[type="submit"]');
  await page.waitForSelector('.barra-lateral');
  await cerrar();
});

test(saltar('usuarios: el docente edita a una estudiante y el directivo da de baja una cuenta con confirmación'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/usuarios');
  await page.click('button[data-action="editarUsuario"][data-id="usr-est-ana"]');
  await page.waitForSelector('form[data-form="editarUsuario"]');
  await page.click('form[data-form="editarUsuario"] input[name="nombre"]', { clickCount: 3 });
  await page.type('form[data-form="editarUsuario"] input[name="nombre"]', 'Ana María Quilodrán');
  await page.click('form[data-form="editarUsuario"] button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#vista').innerText.includes('Ana María Quilodrán'));

  await cambiarCuenta(page, 'directiva@edured.cl');
  await irA(page, '#/usuarios');
  await page.click('button[data-action="darDeBajaUsuario"][data-id="usr-est-benjamin"]');
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('dada de baja')));
  await cerrar();
});

// ---------- Recuperación de contraseña (tarea 3.6.1) ----------

test(saltar('recuperación: el directivo entrega un código y la estudiante cambia su contraseña en el login'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'directiva@edured.cl');
  await irA(page, '#/usuarios');
  await page.click('button[data-action="generarCodigoRecuperacion"][data-id="usr-est-ana"]');
  await page.waitForSelector('.aviso-central');
  const texto = await page.$eval('.aviso-central', (el) => el.innerText);
  const codigo = texto.match(/Código de recuperación para [^:]+: (\d{6})\./)?.[1];
  assert.ok(codigo, 'el código aparece en pantalla solo para el directivo');
  await page.click('.aviso-central [data-cerrar-aviso]');

  await page.evaluate(() => document.querySelector('button[data-action="cerrarSesion"]').click());
  await page.waitForSelector('.aviso-central [data-confirmar]');
  await page.click('.aviso-central [data-confirmar]');
  await page.waitForSelector('button[data-action="mostrarRecuperacion"]');
  await sleep(300); // el login se vuelve a dibujar al cambiar de ruta; esperamos a que termine
  await page.click('button[data-action="mostrarRecuperacion"]');
  await page.waitForSelector('form[data-form="restablecer"]');
  await page.type('form[data-form="restablecer"] input[name="correo"]', 'ana@edured.cl');
  await page.type('form[data-form="restablecer"] input[name="codigo"]', codigo);
  await page.type('form[data-form="restablecer"] input[name="nueva"]', 'nuevaClave2026');
  await page.type('form[data-form="restablecer"] input[name="confirmacion"]', 'nuevaClave2026');
  await page.click('form[data-form="restablecer"] button[type="submit"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Contraseña actualizada')));

  await sleep(300);
  await page.type('form[data-form="login"] input[name="correo"]', 'ana@edured.cl');
  await page.type('form[data-form="login"] input[name="password"]', 'nuevaClave2026');
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('.barra-lateral');
  await cerrar();
});

// ---------- Límite de intentos en el ingreso ----------

test(saltar('ingreso: cinco fallos bloquean la cuenta y el ingreso correcto espera a que pase el tiempo'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  // Reloj de la prueba: se puede adelantar para simular que pasan minutos.
  await page.evaluate(() => {
    window.__desfase = 0;
    const real = Date.now.bind(Date);
    Date.now = () => real() + window.__desfase;
  });
  const intentar = async (clave) => {
    await page.$eval('form[data-form="login"] input[name="password"]', (el) => { el.value = ''; });
    await page.$eval('form[data-form="login"] input[name="correo"]', (el) => { el.value = 'ana@edured.cl'; });
    await page.type('form[data-form="login"] input[name="password"]', clave);
    await page.click('form[data-form="login"] button[type="submit"]');
    await sleep(250);
    return page.$eval('#error-login', (el) => el.textContent);
  };
  await page.waitForSelector('form[data-form="login"]');

  for (let i = 0; i < 5; i += 1) {
    assert.equal(await intentar('mala-clave'), 'Correo o contraseña incorrectos.');
  }
  // El quinto fallo ya bloquea: la clave correcta tampoco entra.
  assert.match(await intentar('demo1234'), /Demasiados intentos fallidos/);
  assert.equal(await page.$('.barra-lateral'), null);

  // Pasan dieciséis minutos: el ingreso correcto vuelve a funcionar.
  await page.evaluate(() => { window.__desfase = 16 * 60 * 1000; });
  await page.$eval('form[data-form="login"] input[name="password"]', (el) => { el.value = ''; });
  await page.type('form[data-form="login"] input[name="password"]', 'demo1234');
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('.barra-lateral');
  await cerrar();
});

// ---------- Ayuda y guía sin conexión (línea base 5.1) ----------

test(saltar('ayuda: cada rol ve su manual y no el de otro rol'), { skip: !disponible }, async () => {
  const titulos = {
    'ana@edured.cl': ['Manual para estudiantes', ['Manual para apoderados', 'Manual para docentes', 'Manual para equipo directivo']],
    'apoderada@edured.cl': ['Manual para apoderados', ['Manual para estudiantes', 'Manual para docentes', 'Manual para equipo directivo']],
    'docente@edured.cl': ['Manual para docentes', ['Manual para estudiantes', 'Manual para apoderados', 'Manual para equipo directivo']],
    'directiva@edured.cl': ['Manual para equipo directivo', ['Manual para estudiantes', 'Manual para apoderados', 'Manual para docentes']],
  };
  for (const [correo, [propio, ajenos]] of Object.entries(titulos)) {
    const { page, cerrar } = await nuevaSesionDeNavegador();
    await entrar(page, correo);
    await irA(page, '#/ayuda');
    const texto = await page.$eval('#vista', (el) => el.innerText);
    assert.ok(texto.includes(propio), `${correo} ve su manual`);
    ajenos.forEach((otro) => assert.equal(texto.includes(otro), false, `${correo} no ve "${otro}"`));
    await cerrar();
  }
});

test(saltar('ayuda: la guía sin conexión abre aunque no haya red'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'ana@edured.cl');
  // Esperamos a que el service worker guarde la guía en la caché.
  await page.waitForFunction(async () => {
    for (const clave of await caches.keys()) {
      if (await (await caches.open(clave)).match('./ayuda/sin-conexion.html')) return true;
    }
    return false;
  }, { timeout: 30000, polling: 500 });

  await page.setOfflineMode(true);
  try {
    await page.goto(`${URL}ayuda/sin-conexion.html`, { waitUntil: 'domcontentloaded' });
    const titulo = await page.$eval('h1', (el) => el.textContent);
    assert.equal(titulo, 'Guía rápida: EduRed sin conexión');
  } finally {
    await page.setOfflineMode(false);
  }
  await cerrar();
});
