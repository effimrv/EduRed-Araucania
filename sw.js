// Service Worker: deja la aplicación disponible sin conexión.
// Estrategia "red primero": si hay conexión, siempre entrega la versión más nueva
// y guarda una copia; sin conexión, usa la copia guardada.
const VERSION = 'edured-v14';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/styles.css', './assets/icon.svg', './assets/logo.png', './assets/fondo-login.svg',
  './js/app.js', './js/core/auth.js', './js/core/rbac.js', './js/core/repository.js', './js/core/sync.js',
  './js/core/descargas.js', './js/core/sesion.js', './js/core/ia.js', './js/domain/ia.js', './js/domain/planes.js',
  './js/domain/models.js', './js/domain/rules.js', './js/domain/reports.js', './js/domain/servicios.js',
  './js/domain/estados.js', './js/domain/periodo.js', './js/domain/manuales.js', './ayuda/sin-conexion.html',
  './js/data/seed.js', './js/ui/componentes.js', './js/ui/vistas.js',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys().then((claves) =>
      Promise.all(claves.filter((c) => c !== VERSION).map((c) => caches.delete(c))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (evento) => {
  if (evento.request.method !== 'GET') return;
  evento.respondWith(
    fetch(evento.request)
      .then((respuesta) => {
        const copia = respuesta.clone();
        caches.open(VERSION).then((cache) => cache.put(evento.request, copia));
        return respuesta;
      })
      .catch(() => caches.match(evento.request)),
  );
});
