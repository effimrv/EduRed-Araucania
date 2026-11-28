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
  servidor = spawn(process.execPath, ['scripts/servir.mjs'], {
    env: { ...process.env, PORT: String(PUERTO) }, stdio: 'ignore',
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
    'docente@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Recomendaciones', 'Informes', 'Mi cuenta'],
    'ana@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Recomendaciones', 'Informes', 'Mi cuenta'],
    'apoderada@edured.cl': ['Inicio', 'Biblioteca', 'Seguimiento', 'Informes', 'Mi cuenta'],
    'directiva@edured.cl': ['Inicio', 'Biblioteca', 'Tutorías', 'Seguimiento', 'Informes', 'Mi cuenta'],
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

test(saltar('el docente corrige una nota y la corrección queda en el historial'), { skip: !disponible }, async () => {
  const { page, cerrar } = await nuevaSesionDeNavegador();
  await entrar(page, 'docente@edured.cl');
  await irA(page, '#/seguimiento');
  await page.$$eval('details', (ds) => ds.forEach((d) => { d.open = true; }));
  const idNota = await page.$eval('form[data-form="corregirResultado"] select[name="resultadoId"]', (s) => s.options[0].value);
  // Hay dos formularios con campo "nota": se acota al de corrección.
  const formulario = 'form[data-form="corregirResultado"]';
  await page.select(`${formulario} select[name="resultadoId"]`, idNota);
  await page.type(`${formulario} input[name="nota"]`, '6');
  await page.type(`${formulario} input[name="motivo"]`, 'Corrección de prueba');
  await page.click('form[data-form="corregirResultado"] button[type="submit"]');
  // La corrección se refleja en el historial de la misma vista.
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
  'docente@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta'],
  'ana@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta'],
  'apoderada@edured.cl': ['inicio', 'biblioteca', 'seguimiento', 'informes', 'cuenta'],
  'directiva@edured.cl': ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'informes', 'cuenta'],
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
