# EduRed Araucanía

Plataforma de apoyo educativo para escuelas públicas del SLEP Araucanía. Reúne una biblioteca de recursos, tutorías y asistencia, seguimiento académico, recomendaciones por reglas e informes por rol. Está diseñada como **PWA Offline-First** porque algunos colegios rurales tienen conexión intermitente.

Proyecto del ramo Gestión de Proyectos de Software (GPY1102, DuocUC), equipo: Aracely Escobar, Lucas Ferrada y Yannella Castilla.

## Cómo ejecutarla

Requiere Node.js 20 o superior. No hay dependencias que instalar.

```bash
npm start          # sirve la app en http://localhost:8080
npm test           # pruebas de dominio (node:test, sin dependencias)
npm run test:ui    # pruebas de interfaz en Chrome real (ver abajo)
```

Las pruebas de interfaz usan `puppeteer-core`, que no descarga navegador: usan Google Chrome instalado. En macOS lo buscan en `/Applications/Google Chrome.app`; en otro sistema, define `CHROME_PATH=/ruta/al/chrome`. Si no hay Chrome, esas pruebas se omiten.

Cuentas de demostración (contraseña `demo1234`):

| Rol | Correo | Qué puede hacer |
|---|---|---|
| Docente | `docente@edured.cl` | Aprobar o rechazar recursos, programar tutorías, registrar asistencia y notas, corregir notas (con historial), crear y activar/desactivar reglas, generar recomendaciones |
| Docente rural | `docente.rural@edured.cl` | Igual que docente, en el colegio rural (sus cursos y estudiantes) |
| Estudiante | `ana@edured.cl` | Ver y abrir recursos, guardarlos sin conexión, inscribirse y cancelar tutorías (antes de su inicio), ver su seguimiento y recomendaciones |
| Apoderado | `apoderada@edured.cl` | Ver el seguimiento y el informe de su hija o hijo |
| Directivo | `directiva@edured.cl` | Ver todos los estudiantes del establecimiento e informes |

Para probar el modo sin conexión, usa el botón **Simular sin conexión** en la parte superior: las escrituras quedan en cola y se envían al presionar **Sincronizar** o al volver la conexión.

## Requisitos del caso que cubre

| Requisito | Dónde |
|---|---|
| 5 funcionalidades obligatorias | Biblioteca, Tutorías, Seguimiento, Recomendaciones, Informes |
| 4 roles con permisos (RBAC) | `js/core/rbac.js` |
| Inicio de sesión con diferencia de rol | `js/core/auth.js`, `js/app.js` |
| Recomendaciones basadas en reglas y recursos aprobados por docentes | `js/domain/rules.js` |
| Uso con baja conectividad | `sw.js`, `js/core/sync.js`, `js/core/descargas.js` |
| Cambio de contraseña | Mi cuenta: exige la clave actual, mínimo 8 caracteres |
| Datos de menores protegidos | Contraseñas con PBKDF2 y sal; política de contenido (CSP) en `index.html`; CSV que neutraliza fórmulas; sesión que se cierra tras 30 minutos sin actividad (`js/core/sesion.js`); ningún dato sale del navegador en esta versión |

## Estructura

```
index.html · manifest.webmanifest · sw.js   Shell de la PWA (sw.js: caché offline)
assets/                                     Logo, icono y fondo de la pantalla de inicio
css/styles.css                              Diseño, en secciones: tokens, base, componentes,
                                            login, shell, vistas y responsive
js/
  app.js                                    Arranque, sesión, enrutado por hash y acciones
  core/                                     Infraestructura, sin reglas de negocio
    rbac.js       permisos por rol y alcance de datos
    auth.js       contraseñas con PBKDF2 y sal
    sesion.js     vencimiento por inactividad (30 minutos)
    descargas.js  recursos guardados en el equipo, con límite de espacio
    repository.js persistencia por colección (localStorage)
    sync.js       caché local, cola offline y sincronización
  domain/                                   Reglas de negocio
    models.js     entidades con validación
    servicios.js  casos de uso (cada uno verifica permiso y alcance)
    rules.js      motor de recomendaciones
    reports.js    informes por rol y exportación CSV
  ui/                                       Interfaz (render y componentes)
    vistas.js     una función de render por vista
    componentes.js piezas reutilizables (tablas, badges, toasts, escape de HTML)
  data/
    seed.js       datos de demostración y cuentas
tests/
  dominio.test.js                           pruebas de dominio (node:test)
  ui/interfaz.test.mjs                      pruebas de interfaz en Chrome (puppeteer-core):
                                            funcionales por rol, técnicas (tiempo y móvil) y de seguridad
  uat/guion-uat.md                          guion de aceptación para docentes (fase 4)
scripts/          servidor local sin dependencias
```

Dependencias: `ui` usa `domain` y `core`; `domain` usa `core` y no toca el DOM. Excepción: `core/repository.js` importa las clases de `domain/models.js` para validar al leer y escribir.

La documentación de arquitectura (vistas 4+1, diagramas y modelo de datos) y los documentos de gestión se mantienen fuera del repositorio, en la carpeta local del proyecto.

## Alcance y limitaciones

- **Esta versión corre en el navegador.** El "servidor" es un repositorio separado en `localStorage` que simula la API y la BBDD. La API REST con PostgreSQL está diseñada en `docs/` pero no implementada.
- Las contraseñas de demostración son ficticias. La expiración por inactividad hoy se aplica en el navegador; antes de un uso real debe aplicarse también en el servidor, junto con HTTPS.
- Los nombres de escuelas y personas son ficticios.
- El diseño fue probado en escritorio. La vista móvil usa la barra inferior, pero no fue probada en un dispositivo físico.

## Licencia

Uso académico. Sin licencia de distribución.
