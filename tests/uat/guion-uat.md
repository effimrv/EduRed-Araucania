# Guion de pruebas de aceptación (UAT) — EduRed Araucanía

Para: docentes y equipo directivo que validarán la plataforma antes de su implementación.

## Cómo usar este guion

1. Abre la plataforma (`npm start` y luego http://localhost:8080) en un computador y, si es posible, en un teléfono.
2. Entra con la cuenta indicada en cada escenario. La contraseña de todas las cuentas de demostración es `demo1234`.
3. Sigue los pasos en orden. Marca **Cumple** o **No cumple** y anota lo que observaste en la columna de comentarios.
4. Si algo no cumple, describe qué esperabas y qué pasó. No hace falta corregirlo.

| Cuenta | Rol |
|---|---|
| `docente@edured.cl` | Docente (4° A y 4° B, escuela urbana) |
| `docente.rural@edured.cl` | Docente rural (escuela rural) |
| `ana@edured.cl` | Estudiante |
| `apoderada@edured.cl` | Apoderada de Ana |
| `directiva@edured.cl` | Equipo directivo |

---

## E1. Ingreso y menús por rol

**Cuenta:** cada una de las cinco.
**Pasos:** entra con cada cuenta y observa el menú lateral.
**Resultado esperado:** el docente, el estudiante y el directivo ven Tutorías; la apoderada no. Solo el docente y el estudiante ven Recomendaciones. Todos ven Mi cuenta.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E2. Clave incorrecta

**Cuenta:** `docente@edured.cl` con una clave distinta.
**Resultado esperado:** aparece "Correo o contraseña incorrectos" y no se entra.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E3. Cambiar la contraseña

**Cuenta:** `ana@edured.cl`.
**Pasos:** ve a **Mi cuenta**. Escribe la clave actual, una nueva de al menos 8 caracteres y repítela. Guarda, cierra sesión y entra con la nueva clave.
**Resultado esperado:** se confirma el cambio y la nueva clave funciona; la anterior ya no.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E4. Proponer y aprobar un recurso

**Cuenta:** `docente.rural@edured.cl`, luego `docente@edured.cl`.
**Pasos:**
1. Como la docente rural, abre **Biblioteca** → **Proponer un recurso**. Completa título, tipo, asignatura y contenido, y envíalo.
2. Cierra sesión y entra como `docente@edured.cl`.
3. En **Biblioteca**, aprueba el recurso propuesto.

**Resultado esperado:** la propuesta queda pendiente; luego aparece como aprobada y es visible para los estudiantes.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E5. Abrir un recurso

**Cuenta:** `ana@edured.cl`.
**Pasos:** en **Biblioteca**, pulsa **Abrir** en cualquier recurso.
**Resultado esperado:** el contenido aparece arriba, con el título y la asignatura. **Cerrar** lo oculta.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E6. Guardar un recurso para usarlo sin internet

**Cuenta:** `ana@edured.cl`.
**Pasos:**
1. Pulsa **Guardar sin conexión** en un recurso aprobado.
2. Pulsa **Simular sin conexión** (arriba a la derecha).
3. Revisa la biblioteca.

**Resultado esperado:** sin conexión, solo aparecen los recursos guardados en el equipo y el aviso que lo explica. Al pulsar **Volver a en línea**, vuelven todos.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E7. Trabajar sin conexión (escuela rural)

**Cuenta:** `docente.rural@edured.cl`.
**Pasos:**
1. Pulsa **Simular sin conexión**.
2. Propón un recurso nuevo.
3. Recarga la página.
4. Pulsa **Volver a en línea**.

**Resultado esperado:** la propuesta sigue visible después de recargar, con la etiqueta "Pendiente de enviar". Al volver la conexión se envía y el aviso dice cuántos cambios se enviaron.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E8. Programar y cancelar una tutoría

**Cuenta:** `docente@edured.cl` y luego `ana@edured.cl`.
**Pasos:**
1. Como docente, en **Tutorías** → **Programar una tutoría**, crea una para 4° A.
2. Como Ana, inscríbete en esa tutoría y luego cancela la inscripción.

**Resultado esperado:** la tutoría aparece para Ana, se puede inscribir y la inscripción se cancela mientras no haya comenzado.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E9. Registrar asistencia

**Cuenta:** `docente@edured.cl`.
**Pasos:** en **Tutorías**, abre **Registrar asistencia** en una tutoría con inscritos, marca quién asistió y guarda.
**Resultado esperado:** se confirma "Asistencia guardada" y el porcentaje de asistencia del seguimiento cambia.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E10. Corregir una nota con historial

**Cuenta:** `docente@edured.cl`.
**Pasos:**
1. Ve a **Seguimiento** → **Corregir una nota**. Elige una nota, escribe la nueva y un motivo.
2. Revisa la tabla **Historial de correcciones**.

**Resultado esperado:** la nota cambia, y en el historial aparecen la nota anterior, la nueva, el motivo y quién corrigió. Sin motivo, no se puede guardar.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E11. Recomendaciones por reglas

**Cuenta:** `docente@edured.cl`.
**Pasos:** en **Recomendaciones**, elige el estudiante **Benjamín Caniupán** y pulsa **Generar para este estudiante**. Después, vuelve a generar para él.
**Resultado esperado:** la primera vez aparece una recomendación; la segunda vez no se repite. Un estudiante ve sus recomendaciones y puede marcarlas como vistas o descartarlas.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E12. Informes por rol

**Cuenta:** `apoderada@edured.cl` y luego `directiva@edured.cl`.
**Pasos:** abre **Informes** y pulsa **Descargar CSV**.
**Resultado esperado:** la apoderada solo ve a su hija Ana. El directivo ve a todos los estudiantes del establecimiento. El archivo se descarga y se abre sin errores en una planilla.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

## E13. Diseño en teléfono

**Cuenta:** cualquiera, desde un teléfono.
**Resultado esperado:** la barra inferior permite navegar, las tablas se leen sin desplazarse hacia los lados y los botones se pueden tocar sin dificultad.

| Cumple | Comentario |
|---|---|
| ☐ Sí ☐ No | |

---

## Firma de validación

| Nombre | Rol | Fecha | Escenarios que cumplen / total |
|---|---|---|---|
| | | | |
