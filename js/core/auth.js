// Autenticación con contraseñas derivadas con PBKDF2 (SHA-256). Nunca se guarda la contraseña.

import { cuentaPorCorreo } from './usuarios.js';

export const ITERACIONES = 100000;

const encoder = new TextEncoder();

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function generarSalt() {
  return toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
}

export async function derivarHash(password, salt, iteraciones = ITERACIONES) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: iteraciones },
    base,
    256,
  );
  return toHex(bits);
}

export class CredencialesInvalidasError extends Error {
  constructor() {
    super('Correo o contraseña incorrectos.');
    this.name = 'CredencialesInvalidasError';
  }
}

// Sal de relleno para cuentas que no existen: así el tiempo de respuesta no revela si el correo está registrado.
const SAL_RELLENO = '0000000000000000';

export async function iniciarSesion(almacen, correo, password) {
  const cuenta = cuentaPorCorreo(almacen, correo);
  const usuario = cuenta?.usuario;
  if (!usuario || !usuario.activo) {
    await derivarHash(password, SAL_RELLENO);
    throw new CredencialesInvalidasError();
  }
  const hash = await derivarHash(password, usuario.salt);
  if (hash !== usuario.passwordHash) throw new CredencialesInvalidasError();
  return usuario;
}

export const LARGO_MINIMO_PASSWORD = 8;

// Devuelve el motivo por el que una contraseña no sirve, o null si cumple.
export function errorFortaleza(password, correo = '') {
  if (password.length < LARGO_MINIMO_PASSWORD) {
    return `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`;
  }
  if (!/[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(password) || !/\d/.test(password)) {
    return 'La contraseña debe combinar letras y números.';
  }
  const parteLocal = String(correo).split('@')[0].toLowerCase();
  if (parteLocal.length >= 3 && password.toLowerCase().includes(parteLocal)) {
    return 'La contraseña no puede contener la parte inicial de tu correo.';
  }
  return null;
}

const LETRAS = 'abcdefghjkmnpqrstuvwxyz';
const NUMEROS = '23456789';

function aleatorio(caracteres, largo) {
  const bytes = crypto.getRandomValues(new Uint32Array(largo));
  return [...bytes].map((n) => caracteres[n % caracteres.length]).join('');
}

// Contraseña temporal de 10 caracteres que siempre combina letras y números.
export function generarPasswordTemporal() {
  return `${aleatorio(LETRAS, 1)}${aleatorio(NUMEROS, 1)}${aleatorio(LETRAS + NUMEROS, 8)}`;
}

// Código numérico de 6 dígitos para recuperar la contraseña (un solo uso y con vencimiento).
export function generarCodigo() {
  const numero = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(numero).padStart(6, '0');
}
