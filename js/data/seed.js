// Datos de demostración. Todas las cuentas usan la contraseña "demo1234".
// Son ficticias: los nombres de establecimientos y personas no corresponden a colegios reales.
// Las tablas y campos siguen el diagrama E-R (fuente de verdad del modelo).

import { derivarHash, generarSalt } from '../core/auth.js';

export const PASSWORD_DEMO = 'demo1234';
export const PERIODO_DEMO = '2026-1';

// Cuentas que se muestran en la pantalla de inicio de sesión (ver construirDatosDemo).
export const CUENTAS_DEMO = [
  { correo: 'docente@edured.cl', rol: 'Docente', nombre: 'Marcela Painemal' },
  { correo: 'docente.rural@edured.cl', rol: 'Docente rural', nombre: 'Rodrigo Millaleo' },
  { correo: 'ana@edured.cl', rol: 'Estudiante', nombre: 'Ana Quilodrán' },
  { correo: 'apoderada@edured.cl', rol: 'Apoderado', nombre: 'Patricia Quilodrán' },
  { correo: 'directiva@edured.cl', rol: 'Directivo', nombre: 'Carolina Soto' },
];

const ahora = new Date();
const enDias = (dias, hora = '15:00') => {
  const f = new Date(ahora);
  f.setDate(f.getDate() + dias);
  const [h, m] = hora.split(':');
  f.setHours(Number(h), Number(m), 0, 0);
  return f.toISOString();
};

async function cuenta(id, datos) {
  const salt = await generarSalt();
  const passwordHash = await derivarHash(PASSWORD_DEMO, salt);
  return { id, activo: true, salt, passwordHash, ...datos };
}

const NOMBRES = ['Sofía', 'Matías', 'Isidora', 'Vicente', 'Florencia', 'Joaquín', 'Antonella', 'Benjamín', 'Catalina', 'Martín', 'Javiera', 'Tomás', 'Trinidad', 'Agustín', 'Renata', 'Lucas', 'Emilia', 'Felipe', 'Constanza', 'Gabriel', 'Francisca', 'Ignacio', 'Amanda', 'Maximiliano'];
const APELLIDOS = ['Muñoz', 'Rojas', 'Díaz', 'Pérez', 'Soto', 'Contreras', 'Silva', 'Martínez', 'Sepúlveda', 'Morales', 'Vergara', 'Fuentes', 'Hernández', 'Torres', 'Araya', 'Flores', 'Espinoza', 'Valenzuela', 'Castillo', 'Reyes', 'Millaleo', 'Painemal', 'Huenchul', 'Caniupán'];
const SIN_TILDES = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Asignaturas de 4° básico según las Bases Curriculares chilenas.
export const ASIGNATURAS_BASICA = [
  { id: 'asg-len', nombre: 'Lenguaje y comunicación' },
  { id: 'asg-mat', nombre: 'Matemática' },
  { id: 'asg-cie', nombre: 'Ciencias naturales' },
  { id: 'asg-his', nombre: 'Historia, geografía y ciencias sociales' },
  { id: 'asg-art', nombre: 'Artes visuales' },
  { id: 'asg-mus', nombre: 'Música' },
  { id: 'asg-efi', nombre: 'Educación física y salud' },
  { id: 'asg-tec', nombre: 'Tecnología' },
  { id: 'asg-ori', nombre: 'Orientación' },
];

// Notas deterministas repartidas entre 3,6 y 7,0: cerca de un 10% bajo 4,0, un 60% entre 4,0 y 5,9
// y un 30% sobre 6,0. Es determinista (sin azar) para que las pruebas sean estables.
function notaDe(i, asignatura) {
  const u = (((i + 1) * 37 + (asignatura + 1) * 53) % 100) / 100;
  const valor = 3.6 + 3.6 * u;
  return Math.round(Math.min(7, Math.max(1, valor)) * 10) / 10;
}

// Id de la asignación (docente que dicta una asignatura a un curso). Cada curso tiene una por asignatura.
const asignacionId = (cursoId, asignaturaId) => `asi-${cursoId}-${asignaturaId}`;

// Nota de una estudiante en una asignatura, registrada en la asignación de su curso.
const resultadoDe = (estudiante, asignaturaId, nota) => ({
  id: `res-${estudiante.id}-${asignaturaId}`,
  estudianteId: estudiante.id,
  asignacionId: asignacionId(estudiante.cursoId, asignaturaId),
  asignaturaId,
  nombreEvaluacion: 'Evaluación semestral',
  nota,
});

const docenteDeCurso = (curso) => (curso.establecimientoId === 'est-rural' ? 'usr-docente-rural' : 'usr-docente');

// Crea un curso completo: estudiantes, notas por asignatura, tutorías e inscripciones.
async function generarCursos(cursos) {
  const grupos = [
    { curso: 'cur-4a', establecimiento: 'est-urbano', cantidad: 28, prefijo: 'a' },
    { curso: 'cur-4b', establecimiento: 'est-urbano', cantidad: 26, prefijo: 'b' },
    { curso: 'cur-4r', establecimiento: 'est-rural', cantidad: 14, prefijo: 'r' },
  ];
  const out = { estudiantes: [], resultados: [], inscripciones: [], tutorias: [] };
  let n = 0;
  for (const g of grupos) {
    const ids = [];
    for (let j = 0; j < g.cantidad; j++) {
      n += 1;
      const k = n - 1; // combinación única de nombre y primer apellido
      const nombre = `${NOMBRES[k % NOMBRES.length]} ${APELLIDOS[Math.floor(k / NOMBRES.length) % APELLIDOS.length]} ${APELLIDOS[(k * 5 + 1) % APELLIDOS.length]}`;
      const id = `usr-est-${g.prefijo}${String(k + 1).padStart(2, '0')}`;
      ids.push(id);
      const estudiante = await cuenta(id, {
        nombre, correo: `${SIN_TILDES(nombre.split(' ')[0])}.${g.prefijo}${k + 1}@edured.cl`,
        establecimientoId: g.establecimiento, cursoId: g.curso,
      });
      out.estudiantes.push(estudiante);
      const alto = n % 2 === 0; // la mitad de los estudiantes generados tiene rendimiento alto
      // Dos estudiantes con dificultades en casi todo el currículo: su promedio queda bajo 4,0.
      const enRiesgo = n === 7 || n === 22;
      ASIGNATURAS_BASICA.forEach((asg, a) => out.resultados.push(resultadoDe(estudiante, asg.id, enRiesgo
        ? Math.round((3.0 + ((a * 3) % 5) * 0.2) * 10) / 10
        : alto ? Math.round(Math.min(7, notaDe(n, a) + 1.0) * 10) / 10 : notaDe(n, a))));
    }
    // Dos tutorías por curso (una por asignatura de apoyo), con inscripción de la mitad del curso
    const tutorias = [
      { asg: 'asg-len', titulo: 'Refuerzo de comprensión lectora', dias: 4, hora: '15:00' },
      { asg: 'asg-mat', titulo: 'Resolución de problemas', dias: 6, hora: '14:00' },
    ];
    const curso = cursos.find((c) => c.id === g.curso);
    tutorias.forEach((t, j) => {
      const tid = `tut-${g.prefijo}${j + 1}`;
      out.tutorias.push({
        id: tid, titulo: t.titulo, asignaturaId: t.asg, docenteId: docenteDeCurso(curso), cursoId: g.curso,
        inicio: enDias(t.dias, t.hora), cupos: 30, estado: 'programada',
      });
      ids.filter((_, k) => (k + j) % 2 === 0).forEach((est) => {
        out.inscripciones.push({ id: `${tid}|${est}`, tutoriaId: tid, estudianteId: est, estado: 'inscrita' });
      });
    });
  }
  return out;
}

// Ocho sesiones de apoyo ya realizadas por curso. La asistencia de cada estudiante queda entre
// 50% y 100%, con una tasa fija por estudiante (así los datos son los mismos en cada carga).
const DIAS_SESIONES_PASADAS = [-56, -49, -42, -35, -28, -21, -14, -7];

function generarSesionesPasadas(estudiantes, cursos) {
  const out = { tutorias: [], inscripciones: [], asistencias: [] };
  const asignaturas = ['asg-len', 'asg-mat', 'asg-cie'];
  const sumaCaracteres = (texto) => [...texto].reduce((acc, c) => acc + c.charCodeAt(0), 0);
  cursos.forEach((curso, ci) => {
    const alumnos = estudiantes.filter((e) => e.cursoId === curso.id);
    DIAS_SESIONES_PASADAS.forEach((dias, s) => {
      const tid = `tut-${curso.id}-s${s + 1}`;
      out.tutorias.push({
        id: tid, titulo: `Sesión de apoyo ${s + 1}`, asignaturaId: asignaturas[(s + ci) % asignaturas.length],
        docenteId: docenteDeCurso(curso), cursoId: curso.id, inicio: enDias(dias, '15:00'), cupos: 40,
        estado: 'realizada',
      });
      alumnos.forEach((a) => {
        const semilla = sumaCaracteres(a.id);
        // Tasa entre 50% y 100%, concentrada en valores altos: pocos estudiantes quedan bajo 60%.
        const u = ((semilla * 37) % 100) / 100;
        const tasa = Math.round(50 + 50 * Math.pow(u, 0.4));
        out.inscripciones.push({ id: `${tid}|${a.id}`, tutoriaId: tid, estudianteId: a.id, estado: 'inscrita' });
        out.asistencias.push({
          id: `asi-${tid}-${a.id}`, tutoriaId: tid, estudianteId: a.id,
          presente: ((semilla + s * 37) % 100) < tasa, fecha: enDias(dias),
        });
      });
    });
  });
  return out;
}

export async function construirDatosDemo() {
  const establecimientos = [
    { id: 'est-urbano', nombre: 'Escuela Los Aromos', zona: 'urbana', comuna: 'Temuco' },
    { id: 'est-rural', nombre: 'Escuela Rural Cerro Negro', zona: 'rural', comuna: 'Freire' },
  ];

  const cursos = [
    { id: 'cur-4a', nombre: '4° A', nivel: '4° básico', establecimientoId: 'est-urbano', anioAcademico: 2026 },
    { id: 'cur-4b', nombre: '4° B', nivel: '4° básico', establecimientoId: 'est-urbano', anioAcademico: 2026 },
    { id: 'cur-4r', nombre: '4° único', nivel: '4° básico', establecimientoId: 'est-rural', anioAcademico: 2026 },
  ];

  const asignaturas = ASIGNATURAS_BASICA.map((a) => ({ ...a, nivel: '4° básico' }));

  // Cada docente dicta todas las asignaturas de sus cursos: una asignación por (curso, asignatura).
  const asignaciones = cursos.flatMap((curso) => ASIGNATURAS_BASICA.map((asg) => ({
    id: asignacionId(curso.id, asg.id),
    docenteId: docenteDeCurso(curso),
    cursoId: curso.id,
    asignaturaId: asg.id,
    periodoCodigo: PERIODO_DEMO,
    estado: 'activa',
  })));

  const directivos = [
    await cuenta('usr-directiva', { nombre: 'Carolina Soto', correo: 'directiva@edured.cl', establecimientoId: 'est-urbano' }),
  ];

  const docentes = [
    await cuenta('usr-docente', { nombre: 'Marcela Painemal', correo: 'docente@edured.cl', establecimientoId: 'est-urbano' }),
    await cuenta('usr-docente-rural', { nombre: 'Rodrigo Millaleo', correo: 'docente.rural@edured.cl', establecimientoId: 'est-rural' }),
  ];

  const demoEstudiantes = [
    await cuenta('usr-est-ana', { nombre: 'Ana Quilodrán', correo: 'ana@edured.cl', establecimientoId: 'est-urbano', cursoId: 'cur-4a' }),
    await cuenta('usr-est-benjamin', { nombre: 'Benjamín Caniupán', correo: 'benjamin@edured.cl', establecimientoId: 'est-urbano', cursoId: 'cur-4a' }),
    await cuenta('usr-est-camila', { nombre: 'Camila Huenchul', correo: 'camila@edured.cl', establecimientoId: 'est-urbano', cursoId: 'cur-4b' }),
    await cuenta('usr-est-valentina', { nombre: 'Valentina Llanquileo', correo: 'valentina@edured.cl', establecimientoId: 'est-rural', cursoId: 'cur-4r' }),
  ];

  const apoderados = [
    await cuenta('usr-apoderada-ana', { nombre: 'Patricia Quilodrán', correo: 'apoderada@edured.cl', estudianteIds: ['usr-est-ana'] }),
    await cuenta('usr-apoderado-valentina', { nombre: 'Jorge Llanquileo', correo: 'apoderado.rural@edured.cl', estudianteIds: ['usr-est-valentina'] }),
  ];

  const recursos = [
    { id: 'rec-1', titulo: 'Guía de comprensión lectora: el cuento corto', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len', creadoPorDocenteId: 'usr-docente', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "Lee el cuento en voz alta dos veces.\n\nPregunta 1: ¿Quién es el personaje principal?\nPregunta 2: ¿Qué problema enfrenta?\nPregunta 3: ¿Cómo termina la historia?\n\nRespondan con una frase completa cada pregunta." },
    { id: 'rec-2', titulo: 'Video: fracciones con material concreto', tipo: 'video', nivel: '4° básico', asignaturaId: 'asg-mat', creadoPorDocenteId: 'usr-docente', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "Video corto de 6 minutos. Muestra cómo repartir una pizza en partes iguales con material concreto, y luego representa 1/2, 1/4 y 3/4 con tiras de papel.\n\nAl final, el docente propone tres ejercicios para practicar en casa." },
    { id: 'rec-3', titulo: 'Ejercicios de multiplicación (nivel 1)', tipo: 'ejercicio', nivel: '4° básico', asignaturaId: 'asg-mat', creadoPorDocenteId: 'usr-docente', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "Nivel 1. Resuelve:\n\n3 x 2 =\n4 x 5 =\n6 x 3 =\n7 x 2 =\n5 x 5 =\n\nRevisa tus respuestas con la tabla de multiplicar." },
    { id: 'rec-5', titulo: 'Lectura: el ciclo de vida de la mariposa', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-cie', creadoPorDocenteId: 'usr-docente-rural', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "La mariposa pasa por cuatro etapas: huevo, oruga, crisálida y adulta.\n\nEn cada etapa, describe qué come y cómo se mueve." },
    { id: 'rec-6', titulo: 'Guía: los pueblos originarios de la Araucanía', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-his', creadoPorDocenteId: 'usr-docente', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "Los mapuche habitan el territorio de la Araucanía desde mucho antes de la llegada de los españoles.\n\nEn tu cuaderno, dibuja un mapa de la región y ubica tres lugares que conozcas.\n\nConversen en familia: ¿qué palabras en mapudungun usan en casa?" },
    { id: 'rec-7', titulo: 'Ejercicio: collage con texturas', tipo: 'ejercicio', nivel: '4° básico', asignaturaId: 'asg-art', creadoPorDocenteId: 'usr-docente-rural', aprobadoPorDocenteId: 'usr-docente', estado: 'aprobado', contenido: "Recoge tres materiales de la naturaleza o de reciclaje: hojas, papel, tela.\n\nCrea un collage que muestre contraste entre una textura suave y una áspera.\n\nEscribe una frase que explique tu elección." },
    { id: 'rec-4', titulo: 'Ciclo del agua: guía ilustrada', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-cie', creadoPorDocenteId: 'usr-docente-rural', aprobadoPorDocenteId: null, estado: 'pendiente', contenido: "El agua se evapora desde mares y lagos, se condensa en nubes, cae como lluvia y vuelve a escurrirse hacia los ríos.\n\nDibuja el ciclo con cuatro flechas y rotúlalas." },
  ];

  const tutorias = [
    { id: 'tut-1', titulo: 'Refuerzo de lectura', asignaturaId: 'asg-len', docenteId: 'usr-docente', cursoId: 'cur-4a', inicio: enDias(2), cupos: 10, estado: 'programada' },
    { id: 'tut-3', titulo: 'Ciencias: el agua en la naturaleza', asignaturaId: 'asg-cie', docenteId: 'usr-docente-rural', cursoId: 'cur-4r', inicio: enDias(5, '11:00'), cupos: 12, estado: 'programada' },
    { id: 'tut-2', titulo: 'Multiplicación en grupo', asignaturaId: 'asg-mat', docenteId: 'usr-docente-rural', cursoId: 'cur-4r', inicio: enDias(3, '10:00'), cupos: 8, estado: 'programada' },
  ];

  const inscripciones = [
    { id: 'tut-1|usr-est-ana', tutoriaId: 'tut-1', estudianteId: 'usr-est-ana', estado: 'inscrita' },
    { id: 'tut-1|usr-est-benjamin', tutoriaId: 'tut-1', estudianteId: 'usr-est-benjamin', estado: 'inscrita' },
    { id: 'tut-2|usr-est-valentina', tutoriaId: 'tut-2', estudianteId: 'usr-est-valentina', estado: 'inscrita' },
  ];

  // Notas de las cuentas demo: algunas asignaturas; el resto se completa más abajo.
  const demo = Object.fromEntries(demoEstudiantes.map((e) => [e.id, e]));
  const resultados = [
    resultadoDe(demo['usr-est-ana'], 'asg-len', 3.6),
    resultadoDe(demo['usr-est-ana'], 'asg-mat', 5.2),
    resultadoDe(demo['usr-est-benjamin'], 'asg-len', 4.8),
    resultadoDe(demo['usr-est-benjamin'], 'asg-mat', 3.4),
    resultadoDe(demo['usr-est-camila'], 'asg-len', 6.1),
    resultadoDe(demo['usr-est-valentina'], 'asg-mat', 3.9),
    resultadoDe(demo['usr-est-camila'], 'asg-mat', 5.5),
    resultadoDe(demo['usr-est-camila'], 'asg-cie', 5.0),
    resultadoDe(demo['usr-est-valentina'], 'asg-cie', 3.8),
  ];

  const reglas = [
    { id: 'reg-1', asignaturaId: 'asg-len', recursoId: 'rec-1', creadaPorDocenteId: 'usr-docente', aprobadaPorDocenteId: 'usr-docente', umbral: 4.0, activa: true },
    { id: 'reg-2', asignaturaId: 'asg-mat', recursoId: 'rec-3', creadaPorDocenteId: 'usr-docente', aprobadaPorDocenteId: 'usr-docente', umbral: 4.0, activa: true },
    { id: 'reg-3', asignaturaId: 'asg-cie', recursoId: 'rec-4', creadaPorDocenteId: 'usr-docente-rural', aprobadaPorDocenteId: null, umbral: 4.0, activa: true },
  ];

  const estudiantesGenerados = await generarCursos(cursos);
  const estudiantes = [...demoEstudiantes, ...estudiantesGenerados.estudiantes];
  resultados.push(...estudiantesGenerados.resultados);
  inscripciones.push(...estudiantesGenerados.inscripciones);
  tutorias.push(...estudiantesGenerados.tutorias);

  // Las notas de las cuentas demo cubren solo algunas asignaturas: se completan las demás
  // para que cada estudiante tenga notas en todo el currículo.
  estudiantes.forEach((est, k) => {
    ASIGNATURAS_BASICA.forEach((asg, a) => {
      if (resultados.some((r) => r.estudianteId === est.id && r.asignaturaId === asg.id)) return;
      resultados.push(resultadoDe(est, asg.id, notaDe(k + 1, a)));
    });
  });

  const asistencias = [];
  const sesiones = generarSesionesPasadas(estudiantes, cursos);
  tutorias.push(...sesiones.tutorias);
  inscripciones.push(...sesiones.inscripciones);
  asistencias.push(...sesiones.asistencias);

  return {
    establecimientos,
    cursos,
    asignaturas,
    asignaciones,
    estudiantes,
    apoderados,
    docentes,
    directivos,
    recursos,
    tutorias,
    inscripciones,
    asistencias,
    resultados,
    reglas,
    recomendaciones: [],
    historialNotas: [],
    planes: [],
  };
}

// Carga los datos demo en el servidor y en la caché local.
export async function cargarDemo(almacen) {
  const datos = await construirDatosDemo();
  Object.entries(datos).forEach(([coleccion, filas]) => {
    almacen.cache.reemplazarTodo(coleccion, filas);
    almacen.servidor.reemplazarTodo(coleccion, filas);
  });
  return datos;
}
