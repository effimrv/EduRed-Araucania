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

## Recomendaciones con IA (solo prototipo local)

La IA propone recursos para estudiantes con notas bajo 4,0. Nunca decide sola: cada sugerencia queda **pendiente** hasta que un docente de su alcance la aprueba o la descarta. Si el servicio falla o no hay conexión, se usan las recomendaciones por reglas y la app lo avisa.

**Configurar en este equipo** (una sola vez):

1. Copia `.env.example` a `.env` y completa:
   - `ANTHROPIC_API_KEY`: tu clave de API.
   - `IA_SECRETO_SEUDONIMOS`: un texto de 32 caracteres o más (por ejemplo, `openssl rand -hex 32`).
   - `IA_MODELO` (opcional): por defecto `claude-haiku-5-5`.
2. Ejecuta `npm start`. Si falta algo, la consola lo indica y la app muestra el aviso en Recomendaciones.

**Cómo funciona y qué no sale de este equipo**
- El navegador nunca recibe la clave. Llama solo a `/api/...` en el mismo origen, por eso la política de contenido (CSP) no cambia.
- El servidor local envía al modelo solo un **seudónimo** por estudiante (HMAC-SHA256 con `IA_SECRETO_SEUDONIMOS`), notas, periodo, asignatura y los ids de recursos aprobados. Sin nombres, correos, cursos ni establecimiento.
- La respuesta se valida dos veces: el servidor descarta recursos o seudónimos inventados, y el dominio descarta lo que no cumple las reglas antes de guardarlo.
- Cada llamada queda en `logs/ia-auditoria.jsonl` (fecha, usuario que la pidió, cantidades, estado, tokens). No guarda nombres, notas ni texto de las sugerencias.
- El proxy solo acepta peticiones desde este equipo y escucha únicamente en `127.0.0.1`.

**Administración de usuarios** (vista *Usuarios*)

- Solo el **directivo** crea, da de baja y cambia cursos, roles y vínculos de su establecimiento.
- El **docente** edita el nombre y el correo de los estudiantes de sus cursos. No crea ni da de baja a nadie.
- Cada cuenta nueva recibe una **contraseña temporal** que se muestra una sola vez. Al ingresar, la persona debe crear su contraseña antes de usar la plataforma.
- La baja es lógica: la cuenta no puede entrar, pero las notas, asistencia y planes se conservan.
- Un estudiante puede tener varios apoderados, y cada apoderado ve solo a sus pupilos.
- Todas las reglas (permisos, alcance, correo único, rol válido, vínculos del mismo establecimiento) se validan en `js/domain/servicios.js`.

**Recuperación de contraseña**

- En el ingreso, **¿Olvidaste tu contraseña?** pide el correo, el código de 6 dígitos y la contraseña nueva.
- Solo el **directivo** genera el código, desde la vista *Usuarios*, y debe **entregarlo en persona**. El código no se envía por correo ni se muestra a quien lo pide.
- El código vence a los **15 minutos**, sirve **una sola vez** y, si se genera uno nuevo, invalida el anterior.
- Tras **5 intentos fallidos**, el código queda bloqueado.
- Se guarda solo el hash del código. Una contraseña débil (menos de 8 caracteres, sin letras y números, o con la parte inicial del correo) se rechaza sin gastar el código.
- En el prototipo el código aparece en pantalla al directivo. **En producción** la recuperación debe enviarse por un canal distinto de la misma pantalla.

**Límite de intentos en el ingreso**

- **Por cuenta:** 5 fallos seguidos bloquean esa cuenta 15 minutos. Un ingreso correcto reinicia el contador.
- **Por equipo:** 20 fallos en 15 minutos bloquean el ingreso desde ese equipo 15 minutos, sea cual sea la cuenta.
- El mensaje es el mismo si la cuenta no existe o si la contraseña está mal, y no dice cuántos intentos quedan.
- Los valores están en constantes exportadas en `js/domain/servicios.js` (`MAX_INTENTOS_CUENTA`, `BLOQUEO_CUENTA_MINUTOS`, `MAX_INTENTOS_EQUIPO`, `VENTANA_EQUIPO_MINUTOS`, `BLOQUEO_EQUIPO_MINUTOS`).
- El contador vive en este equipo (en el navegador). Un atacante que cambie de equipo empieza de cero; por eso el límite definitivo debe estar en el servidor.

**Pendientes de infraestructura** (no se resuelven con cambios en este repositorio)
- Servidor real con base de datos (la arquitectura está en `docs/`).
- Sesiones y permisos validados en el servidor; hoy se validan en el navegador.
- HTTPS y un dominio propio.
- Auditoría de seguridad y revisión de la Ley 19.628 por un abogado.
- Recuperación de contraseña por un canal distinto de la misma pantalla (ver sección de recuperación).

**Estados de las recomendaciones** (definidos en `js/domain/estados.js`)

| Estado | Qué significa | Quién lo ve |
|---|---|---|
| `sugerida` | Visible para la estudiante: recomendación por reglas o sugerencia aprobada por un docente | Estudiante y docente |
| `vista` | La estudiante la marcó como vista | Estudiante y docente |
| `descartada` | Descartada; no bloquea que se vuelva a proponer | Estudiante y docente |
| `pendiente_revision` | Sugerencia de IA sin revisar | Solo el docente |

Los valores se guardan en los datos, así que no se cambian sin migrar los registros existentes.

**Planes de mejora semanales (IA)**

Para cada estudiante con asignaturas bajo 4,0, la IA redacta hasta tres pasos concretos. Funciona así:
- El docente pulsa **Generar planes de mejora** en Recomendaciones. Como máximo se crea un plan nuevo por estudiante cada 7 días.
- El plan queda como **borrador**. Solo el docente puede **aprobarlo** o **descartarlo**.
- La estudiante ve el plan en **Mi informe** únicamente después de aprobado. La apoderada no tiene acceso a los planes.
- Al modelo solo le llegan seudónimos, las asignaturas con nota bajo 4,0 y los recursos aprobados. Los pasos que no corresponden a esas asignaturas o que citan recursos inexistentes se descartan.

**Prueba manual con clave real** (no se ejecuta en `npm test`): con `.env` configurado, entra como `docente@edured.cl`, ve a Recomendaciones, elige un curso y pulsa **Pedir sugerencias de IA**. Revisa `logs/ia-auditoria.jsonl`: debe mostrar el estado `ok` y los tokens usados.

**Límites del prototipo**
- **No desplegar así.** El proxy no tiene sesiones: cualquiera con acceso al equipo podría usar la cuota de la clave. Para producción hace falta un backend con autenticación.
- Los permisos de la IA se verifican en el dominio, pero el servidor no puede comprobarlos sin datos propios.
- La seudonimización no es anonimización: quien tenga el secreto puede volver a identificar a los estudiantes. La revisión de la Ley 19.628 la hace un abogado y está pendiente.

## Ayuda y guía sin conexión

- La pantalla **Ayuda** muestra el manual del rol de la sesión: estudiante, apoderado, docente o directivo. Cada acción del manual declara los permisos que exige, y una prueba comprueba que el rol los tiene (`js/domain/manuales.js`).
- La guía rápida para usar la app sin red está en `ayuda/sin-conexion.html`. Está en la caché del service worker, así que abre aunque no haya internet.

## Requisitos del caso que cubre

| Requisito | Dónde |
|---|---|
| 5 funcionalidades obligatorias | Biblioteca, Tutorías, Seguimiento, Recomendaciones, Informes |
| 4 roles con permisos (RBAC) | `js/core/rbac.js` |
| Inicio de sesión con diferencia de rol | `js/core/auth.js`, `js/app.js` |
| Recomendaciones basadas en reglas y recursos aprobados por docentes | `js/domain/rules.js` |
| Uso con baja conectividad | `sw.js`, `js/core/sync.js`, `js/core/descargas.js` |
| Cambio de contraseña | Mi cuenta: exige la clave actual, mínimo 8 caracteres |
| Datos de menores protegidos | Contraseñas con PBKDF2 y sal; política de contenido (CSP) en `index.html`; CSV que neutraliza fórmulas; sesión que se cierra tras 30 minutos sin actividad (`js/core/sesion.js`); sin IA activa, ningún dato sale del navegador; con IA, solo seudónimos, notas y recursos (ver sección de IA) |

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
  ia-proxy.test.js                          seudonimización, validación y auditoría de la IA (node:test)
  ui/interfaz.test.mjs                      pruebas de interfaz en Chrome (puppeteer-core):
                                            funcionales por rol, técnicas (tiempo y móvil) y de seguridad
  uat/guion-uat.md                          guion de aceptación para docentes (fase 4)
scripts/          servidor local sin dependencias
  ia/             proxy de IA del prototipo: seudónimos, validación y auditoría
```

Dependencias: `ui` usa `domain` y `core`; `domain` usa `core` y no toca el DOM. Excepción: `core/repository.js` importa las clases de `domain/models.js` para validar al leer y escribir.

La documentación de arquitectura (vistas 4+1, diagramas y modelo de datos) y los documentos de gestión se mantienen fuera del repositorio, en la carpeta local del proyecto.

## Alcance y limitaciones

- **Esta versión corre en el navegador.** El "servidor" es un repositorio separado en `localStorage` que simula la API y la BBDD. La API REST con PostgreSQL está diseñada en la carpeta de documentación del equipo (no incluida en este repositorio) y no está implementada.
- Las contraseñas de demostración son ficticias. La expiración por inactividad hoy se aplica en el navegador; antes de un uso real debe aplicarse también en el servidor, junto con HTTPS.
- Los nombres de escuelas y personas son ficticios.
- El diseño fue probado en escritorio. La vista móvil usa la barra inferior, pero no fue probada en un dispositivo físico.

## Licencia

Uso académico. Sin licencia de distribución.
