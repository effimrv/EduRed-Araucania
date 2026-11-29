// Datos de demostración. Todas las cuentas usan la contraseña "demo1234".
// Son ficticias: los nombres de establecimientos y personas no corresponden a colegios reales.

import { derivarHash, generarSalt } from '../core/auth.js';

export const PASSWORD_DEMO = 'demo1234';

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

async function usuario(id, datos) {
  const salt = await generarSalt();
  const passwordHash = await derivarHash(PASSWORD_DEMO, salt);
  return { id, activo: true, salt, passwordHash, ...datos };
}

const NOMBRES = ['Sofía', 'Matías', 'Isidora', 'Vicente', 'Florencia', 'Joaquín', 'Antonella', 'Benjamín', 'Catalina', 'Martín', 'Javiera', 'Tomás', 'Trinidad', 'Agustín', 'Renata', 'Lucas', 'Emilia', 'Felipe', 'Constanza', 'Gabriel', 'Francisca', 'Ignacio', 'Amanda', 'Maximiliano'];
const APELLIDOS = ['Muñoz', 'Rojas', 'Díaz', 'Pérez', 'Soto', 'Contreras', 'Silva', 'Martínez', 'Sepúlveda', 'Morales', 'Vergara', 'Fuentes', 'Hernández', 'Torres', 'Araya', 'Flores', 'Espinoza', 'Valenzuela', 'Castillo', 'Reyes', 'Millaleo', 'Painemal', 'Huenchul', 'Caniupán'];
const SIN_TILDES = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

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

// Notas deterministas entre 2,5 y 6,5 (sin azar, para que las pruebas sean estables)
// Notas repartidas de forma pareja entre 3,6 y 7,0: cerca de un 10% bajo 4,0, un 60% entre 4,0 y 5,9
// y un 30% sobre 6,0. Es determinista (sin azar) para que las pruebas sean estables.
function notaDe(i, asignatura) {
  const u = (((i + 1) * 37 + (asignatura + 1) * 53) % 100) / 100;
  const valor = 3.6 + 3.6 * u;
  return Math.round(Math.min(7, Math.max(1, valor)) * 10) / 10;
}

// Crea un curso completo: estudiantes, notas por asignatura, tutorías, inscripciones y asistencia.
async function generarCursos() {
  const grupos = [
    { curso: 'cur-4a', establecimiento: 'est-urbano', cantidad: 28, prefijo: 'a' },
    { curso: 'cur-4b', establecimiento: 'est-urbano', cantidad: 26, prefijo: 'b' },
    { curso: 'cur-4r', establecimiento: 'est-rural', cantidad: 14, prefijo: 'r' },
  ];
  const asignaturas = ['asg-len', 'asg-mat', 'asg-cie'];
  const out = { usuarios: [], resultados: [], inscripciones: [], asistencias: [], tutorias: [] };
  let n = 0;
  for (const g of grupos) {
    const ids = [];
    for (let k = 0; k < g.cantidad; k++) {
      n += 1;
      const k = n - 1; // combinación única de nombre y primer apellido
      const nombre = `${NOMBRES[k % NOMBRES.length]} ${APELLIDOS[Math.floor(k / NOMBRES.length) % APELLIDOS.length]} ${APELLIDOS[(k * 5 + 1) % APELLIDOS.length]}`;
      const id = `usr-est-${g.prefijo}${String(k + 1).padStart(2, '0')}`;
      ids.push(id);
      out.usuarios.push(await usuario(id, {
        nombre, correo: `${SIN_TILDES(nombre.split(' ')[0])}.${g.prefijo}${k + 1}@edured.cl`,
        rol: 'estudiante', establecimientoId: g.establecimiento, cursoIds: [g.curso],
      }));
      const alto = n % 2 === 0; // la mitad de los estudiantes generados tiene rendimiento alto
      // Dos estudiantes con dificultades en casi todo el currículo: su promedio queda bajo 4,0.
      const enRiesgo = n === 7 || n === 22;
      ASIGNATURAS_BASICA.forEach((asg, a) => out.resultados.push({
        id: `res-${id}-${a}`, estudianteId: id, asignaturaId: asg.id, periodo: '2026-1',
        nota: enRiesgo ? Math.round((3.0 + ((a * 3) % 5) * 0.2) * 10) / 10
          : alto ? Math.round(Math.min(7, notaDe(n, a) + 1.0) * 10) / 10 : notaDe(n, a),
      }));
    }
    // Dos tutorías por curso (una por asignatura de apoyo), con inscripción de la mitad del curso
    const tutorias = [
      { asg: 'asg-len', titulo: 'Refuerzo de comprensión lectora', dias: 4, hora: '15:00' },
      { asg: 'asg-mat', titulo: 'Resolución de problemas', dias: 6, hora: '14:00' },
    ];
    const docente = g.establecimiento === 'est-rural' ? 'usr-docente-rural' : 'usr-docente';
    tutorias.forEach((t, j) => {
      const tid = `tut-${g.prefijo}${j + 1}`;
      out.tutorias.push({
        id: tid, titulo: t.titulo, asignaturaId: t.asg, docenteId: docente, cursoId: g.curso,
        inicio: enDias(t.dias, t.hora), cupos: 30, establecimientoId: g.establecimiento,
      });
      ids.filter((_, k) => (k + j) % 2 === 0).forEach((est, k) => {
        out.inscripciones.push({ id: `ins-${tid}-${k}`, tutoriaId: tid, estudianteId: est });
      });
    });
  }
  return out;
}

// Ocho sesiones de apoyo ya realizadas por curso. La asistencia de cada estudiante queda entre
// 50% y 100%, con una tasa fija por estudiante (así los datos son los mismos en cada carga).
const DIAS_SESIONES_PASADAS = [-56, -49, -42, -35, -28, -21, -14, -7];

function generarSesionesPasadas(usuarios, cursos) {
  const out = { tutorias: [], inscripciones: [], asistencias: [] };
  const asignaturas = ['asg-len', 'asg-mat', 'asg-cie'];
  const sumaCaracteres = (texto) => [...texto].reduce((acc, c) => acc + c.charCodeAt(0), 0);
  cursos.forEach((curso, ci) => {
    const alumnos = usuarios.filter((u) => u.rol === 'estudiante' && u.cursoIds.includes(curso.id));
    const docente = curso.establecimientoId === 'est-rural' ? 'usr-docente-rural' : 'usr-docente';
    DIAS_SESIONES_PASADAS.forEach((dias, s) => {
      const tid = `tut-${curso.id}-s${s + 1}`;
      out.tutorias.push({
        id: tid, titulo: `Sesión de apoyo ${s + 1}`, asignaturaId: asignaturas[(s + ci) % asignaturas.length],
        docenteId: docente, cursoId: curso.id, inicio: enDias(dias, '15:00'), cupos: 40,
        establecimientoId: curso.establecimientoId,
      });
      alumnos.forEach((a) => {
        const semilla = sumaCaracteres(a.id);
        // Tasa entre 50% y 100%, concentrada en valores altos: pocos estudiantes quedan bajo 60%.
        const u = ((semilla * 37) % 100) / 100;
        const tasa = Math.round(50 + 50 * Math.pow(u, 0.4));
        out.inscripciones.push({ id: `ins-${tid}-${a.id}`, tutoriaId: tid, estudianteId: a.id });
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
    { id: 'cur-4a', nombre: '4° A', nivel: '4° básico', establecimientoId: 'est-urbano' },
    { id: 'cur-4b', nombre: '4° B', nivel: '4° básico', establecimientoId: 'est-urbano' },
    { id: 'cur-4r', nombre: '4° único', nivel: '4° básico', establecimientoId: 'est-rural' },
  ];

  const asignaturas = ASIGNATURAS_BASICA.map((a) => ({ ...a, nivel: '4° básico' }));

  const usuarios = [
    await usuario('usr-directiva', {
      nombre: 'Carolina Soto', correo: 'directiva@edured.cl', rol: 'directivo', establecimientoId: 'est-urbano',
    }),
    await usuario('usr-docente', {
      nombre: 'Marcela Painemal', correo: 'docente@edured.cl', rol: 'docente',
      establecimientoId: 'est-urbano', cursoIds: ['cur-4a', 'cur-4b'],
    }),
    await usuario('usr-docente-rural', {
      nombre: 'Rodrigo Millaleo', correo: 'docente.rural@edured.cl', rol: 'docente',
      establecimientoId: 'est-rural', cursoIds: ['cur-4r'],
    }),
    await usuario('usr-est-ana', {
      nombre: 'Ana Quilodrán', correo: 'ana@edured.cl', rol: 'estudiante',
      establecimientoId: 'est-urbano', cursoIds: ['cur-4a'],
    }),
    await usuario('usr-est-benjamin', {
      nombre: 'Benjamín Caniupán', correo: 'benjamin@edured.cl', rol: 'estudiante',
      establecimientoId: 'est-urbano', cursoIds: ['cur-4a'],
    }),
    await usuario('usr-est-camila', {
      nombre: 'Camila Huenchul', correo: 'camila@edured.cl', rol: 'estudiante',
      establecimientoId: 'est-urbano', cursoIds: ['cur-4b'],
    }),
    await usuario('usr-est-valentina', {
      nombre: 'Valentina Llanquileo', correo: 'valentina@edured.cl', rol: 'estudiante',
      establecimientoId: 'est-rural', cursoIds: ['cur-4r'],
    }),
    await usuario('usr-apoderada-ana', {
      nombre: 'Patricia Quilodrán', correo: 'apoderada@edured.cl', rol: 'apoderado',
      establecimientoId: 'est-urbano', estudianteIds: ['usr-est-ana'],
    }),
    await usuario('usr-apoderado-valentina', {
      nombre: 'Jorge Llanquileo', correo: 'apoderado.rural@edured.cl', rol: 'apoderado',
      establecimientoId: 'est-rural', estudianteIds: ['usr-est-valentina'],
    }),
  ];

  const recursos = [
    { id: 'rec-1', titulo: 'Guía de comprensión lectora: el cuento corto', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-len', creadoPor: 'usr-docente', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 180, contenido: "Lee el cuento en voz alta dos veces.\n\nPregunta 1: ¿Quién es el personaje principal?\nPregunta 2: ¿Qué problema enfrenta?\nPregunta 3: ¿Cómo termina la historia?\n\nRespondan con una frase completa cada pregunta." },
    { id: 'rec-2', titulo: 'Video: fracciones con material concreto', tipo: 'video', nivel: '4° básico', asignaturaId: 'asg-mat', creadoPor: 'usr-docente', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 2400, contenido: "Video corto de 6 minutos. Muestra cómo repartir una pizza en partes iguales con material concreto, y luego representa 1/2, 1/4 y 3/4 con tiras de papel.\n\nAl final, el docente propone tres ejercicios para practicar en casa." },
    { id: 'rec-3', titulo: 'Ejercicios de multiplicación (nivel 1)', tipo: 'ejercicio', nivel: '4° básico', asignaturaId: 'asg-mat', creadoPor: 'usr-docente', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 95, contenido: "Nivel 1. Resuelve:\n\n3 x 2 =\n4 x 5 =\n6 x 3 =\n7 x 2 =\n5 x 5 =\n\nRevisa tus respuestas con la tabla de multiplicar." },
    { id: 'rec-5', titulo: 'Lectura: el ciclo de vida de la mariposa', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-cie', creadoPor: 'usr-docente-rural', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 210, contenido: "La mariposa pasa por cuatro etapas: huevo, oruga, crisálida y adulta.\n\nEn cada etapa, describe qué come y cómo se mueve." },
    { id: 'rec-6', titulo: 'Guía: los pueblos originarios de la Araucanía', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-his', creadoPor: 'usr-docente', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 240, contenido: "Los mapuche habitan el territorio de la Araucanía desde mucho antes de la llegada de los españoles.\n\nEn tu cuaderno, dibuja un mapa de la región y ubica tres lugares que conozcas.\n\nConversen en familia: ¿qué palabras en mapudungun usan en casa?" },
    { id: 'rec-7', titulo: 'Ejercicio: collage con texturas', tipo: 'ejercicio', nivel: '4° básico', asignaturaId: 'asg-art', creadoPor: 'usr-docente-rural', aprobadoPor: 'usr-docente', estado: 'aprobado', tamanoKb: 130, contenido: "Recoge tres materiales de la naturaleza o de reciclaje: hojas, papel, tela.\n\nCrea un collage que muestre contraste entre una textura suave y una áspera.\n\nEscribe una frase que explique tu elección." },
    { id: 'rec-4', titulo: 'Ciclo del agua: guía ilustrada', tipo: 'guia', nivel: '4° básico', asignaturaId: 'asg-cie', creadoPor: 'usr-docente-rural', aprobadoPor: null, estado: 'pendiente', tamanoKb: 320, contenido: "El agua se evapora desde mares y lagos, se condensa en nubes, cae como lluvia y vuelve a escurrirse hacia los ríos.\n\nDibuja el ciclo con cuatro flechas y rotúlalas." },
  ];

  const tutorias = [
    { id: 'tut-1', titulo: 'Refuerzo de lectura', asignaturaId: 'asg-len', docenteId: 'usr-docente', cursoId: 'cur-4a', inicio: enDias(2), cupos: 10, establecimientoId: 'est-urbano' },
    { id: 'tut-3', titulo: 'Ciencias: el agua en la naturaleza', asignaturaId: 'asg-cie', docenteId: 'usr-docente-rural', cursoId: 'cur-4r', inicio: enDias(5, '11:00'), cupos: 12, establecimientoId: 'est-rural' },
    { id: 'tut-2', titulo: 'Multiplicación en grupo', asignaturaId: 'asg-mat', docenteId: 'usr-docente-rural', cursoId: 'cur-4r', inicio: enDias(3, '10:00'), cupos: 8, establecimientoId: 'est-rural' },
  ];

  const inscripciones = [
    { id: 'ins-1', tutoriaId: 'tut-1', estudianteId: 'usr-est-ana' },
    { id: 'ins-2', tutoriaId: 'tut-1', estudianteId: 'usr-est-benjamin' },
    { id: 'ins-3', tutoriaId: 'tut-2', estudianteId: 'usr-est-valentina' },
  ];

  const asistencias = []; // la asistencia se registra en las sesiones ya realizadas (ver generarSesionesPasadas)

  const resultados = [
    { id: 'res-1', estudianteId: 'usr-est-ana', asignaturaId: 'asg-len', periodo: '2026-1', nota: 3.6 },
    { id: 'res-2', estudianteId: 'usr-est-ana', asignaturaId: 'asg-mat', periodo: '2026-1', nota: 5.2 },
    { id: 'res-3', estudianteId: 'usr-est-benjamin', asignaturaId: 'asg-len', periodo: '2026-1', nota: 4.8 },
    { id: 'res-4', estudianteId: 'usr-est-benjamin', asignaturaId: 'asg-mat', periodo: '2026-1', nota: 3.4 },
    { id: 'res-5', estudianteId: 'usr-est-camila', asignaturaId: 'asg-len', periodo: '2026-1', nota: 6.1 },
    { id: 'res-6', estudianteId: 'usr-est-valentina', asignaturaId: 'asg-mat', periodo: '2026-1', nota: 3.9 },
    { id: 'res-7', estudianteId: 'usr-est-camila', asignaturaId: 'asg-mat', periodo: '2026-1', nota: 5.5 },
    { id: 'res-8', estudianteId: 'usr-est-camila', asignaturaId: 'asg-cie', periodo: '2026-1', nota: 5.0 },
    { id: 'res-9', estudianteId: 'usr-est-valentina', asignaturaId: 'asg-cie', periodo: '2026-1', nota: 3.8 },
  ];

  const reglas = [
    { id: 'reg-1', nombre: 'Comprensión lectora bajo 4,0', asignaturaId: 'asg-len', umbral: 4.0, recursoId: 'rec-1', aprobadaPor: 'usr-docente', activa: true },
    { id: 'reg-2', nombre: 'Matemática bajo 4,0', asignaturaId: 'asg-mat', umbral: 4.0, recursoId: 'rec-3', aprobadaPor: 'usr-docente', activa: true },
    { id: 'reg-3', nombre: 'Ciencias bajo 4,0 (sin aprobar)', asignaturaId: 'asg-cie', umbral: 4.0, recursoId: 'rec-4', aprobadaPor: null, activa: true },
  ];

  const cursoCompleto = await generarCursos();
  usuarios.push(...cursoCompleto.usuarios);
  resultados.push(...cursoCompleto.resultados);

  // Las notas de las cuentas demo cubren solo algunas asignaturas: se completan las demás
  // para que cada estudiante tenga notas en todo el currículo.
  usuarios.filter((u) => u.rol === 'estudiante').forEach((est, k) => {
    ASIGNATURAS_BASICA.forEach((asg, a) => {
      if (resultados.some((r) => r.estudianteId === est.id && r.asignaturaId === asg.id)) return;
      resultados.push({ id: `res-${est.id}-${asg.id}`, estudianteId: est.id, asignaturaId: asg.id, periodo: '2026-1', nota: notaDe(k + 1, a) });
    });
  });
  inscripciones.push(...cursoCompleto.inscripciones);
  asistencias.push(...cursoCompleto.asistencias);
  tutorias.push(...cursoCompleto.tutorias);

  const sesiones = generarSesionesPasadas(usuarios, cursos);
  tutorias.push(...sesiones.tutorias);
  inscripciones.push(...sesiones.inscripciones);
  asistencias.push(...sesiones.asistencias);

  return {
    establecimientos, cursos, asignaturas, usuarios, recursos, tutorias,
    inscripciones, asistencias, resultados, reglas, recomendaciones: [], historialNotas: [], planes: [],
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
