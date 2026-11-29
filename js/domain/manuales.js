// Manuales de uso por rol. Cada acción declara los permisos que exige y una prueba comprueba
// que el rol los tiene en MATRIZ_ROLES: un manual nunca describe algo que ese rol no puede hacer.

import { PERMISOS as P } from '../core/rbac.js';

export const MANUALES = Object.freeze({
  estudiante: {
    titulo: 'Manual para estudiantes',
    resumen: 'Aquí revisas tu avance, tus tutorías y lo que te recomiendan.',
    pantallas: ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta', 'ayuda'],
    acciones: [
      { pantalla: 'biblioteca', texto: 'Abre un recurso con el botón Abrir. Con Guardar sin conexión, lo tienes en este equipo para usarlo sin internet.', permisos: [P.BIBLIOTECA_VER] },
      { pantalla: 'tutorias', texto: 'Inscríbete en las tutorías de tu curso con Inscribirme. Puedes cancelar tu inscripción antes de que empiece la tutoría.', permisos: [P.TUTORIAS_INSCRIBIRSE] },
      { pantalla: 'tutorias', texto: 'En las sesiones anteriores ves si asististe.', permisos: [P.TUTORIAS_VER] },
      { pantalla: 'seguimiento', texto: 'Revisa tus notas por asignatura y tu asistencia a las sesiones de apoyo.', permisos: [P.SEGUIMIENTO_PROPIO] },
      { pantalla: 'recomendaciones', texto: 'Lee las recomendaciones que tu docente aprobó. Puedes marcarlas como vistas o descartarlas.', permisos: [P.RECOMENDACIONES_VER] },
      { pantalla: 'informes', texto: 'Descarga tu informe en CSV. Si tu docente aprobó un plan de mejora, aparece en Mi informe.', permisos: [P.INFORMES_GENERAR] },
      { pantalla: 'cuenta', texto: 'Cambia tu contraseña en Mi cuenta.', permisos: [] },
    ],
  },
  apoderado: {
    titulo: 'Manual para apoderados',
    resumen: 'Aquí ves el avance de tu hijo o hija: notas, asistencia y recomendaciones.',
    pantallas: ['inicio', 'biblioteca', 'seguimiento', 'informes', 'cuenta', 'ayuda'],
    acciones: [
      { pantalla: 'seguimiento', texto: 'Revisa las notas por asignatura y la asistencia a las sesiones de apoyo de tu hijo o hija.', permisos: [P.SEGUIMIENTO_PROPIO] },
      { pantalla: 'biblioteca', texto: 'Abre los recursos aprobados para ver con qué trabaja tu hijo o hija.', permisos: [P.BIBLIOTECA_VER] },
      { pantalla: 'informes', texto: 'Descarga el informe de tu hijo o hija en CSV.', permisos: [P.INFORMES_GENERAR] },
      { pantalla: 'cuenta', texto: 'Cambia tu contraseña en Mi cuenta.', permisos: [] },
    ],
  },
  docente: {
    titulo: 'Manual para docentes',
    resumen: 'Aquí gestionas recursos, tutorías, notas y recomendaciones de tus cursos.',
    pantallas: ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'recomendaciones', 'informes', 'cuenta', 'ayuda'],
    acciones: [
      { pantalla: 'biblioteca', texto: 'Propón un recurso con Proponer un recurso. Queda pendiente hasta que otro docente lo apruebe.', permisos: [P.BIBLIOTECA_PROPONER] },
      { pantalla: 'biblioteca', texto: 'Aprueba o rechaza los recursos propuestos por otros docentes. Al rechazar, escribe el motivo: quien lo propuso lo verá.', permisos: [P.BIBLIOTECA_APROBAR] },
      { pantalla: 'tutorias', texto: 'Programa tutorías para tus cursos con Programar una tutoría y registra la asistencia de los inscritos.', permisos: [P.TUTORIAS_GESTIONAR, P.ASISTENCIA_REGISTRAR] },
      { pantalla: 'seguimiento', texto: 'Registra notas con Registrar una nota. Para corregir una nota, escribe el motivo: queda en el historial.', permisos: [P.SEGUIMIENTO_CURSO] },
      { pantalla: 'recomendaciones', texto: 'Genera recomendaciones con las reglas aprobadas. Activa o desactiva las reglas que ya aprobaste.', permisos: [P.REGLAS_GESTIONAR] },
      { pantalla: 'recomendaciones', texto: 'Pide sugerencias de IA y planes de mejora. Nada llega a la estudiante hasta que lo apruebes en Por revisar.', permisos: [P.REGLAS_GESTIONAR] },
      { pantalla: 'informes', texto: 'Descarga en CSV el informe de tus estudiantes. Solo incluye a quienes puedes ver.', permisos: [P.INFORMES_GENERAR] },
      { pantalla: 'cuenta', texto: 'Cambia tu contraseña en Mi cuenta.', permisos: [] },
    ],
  },
  directivo: {
    titulo: 'Manual para equipo directivo',
    resumen: 'Aquí ves el avance y las tutorías de todo el establecimiento.',
    pantallas: ['inicio', 'biblioteca', 'tutorias', 'seguimiento', 'informes', 'cuenta', 'ayuda'],
    acciones: [
      { pantalla: 'biblioteca', texto: 'Revisa los recursos disponibles para el establecimiento.', permisos: [P.BIBLIOTECA_VER] },
      { pantalla: 'tutorias', texto: 'Revisa las tutorías y las sesiones realizadas en el establecimiento.', permisos: [P.TUTORIAS_VER] },
      { pantalla: 'seguimiento', texto: 'Revisa el avance de todos los estudiantes y el historial de correcciones de notas.', permisos: [P.SEGUIMIENTO_ESTABLECIMIENTO] },
      { pantalla: 'informes', texto: 'Descarga en CSV el informe del establecimiento, con el promedio y la asistencia de cada estudiante.', permisos: [P.INFORMES_GENERAR] },
      { pantalla: 'cuenta', texto: 'Cambia tu contraseña en Mi cuenta.', permisos: [] },
    ],
  },
});
