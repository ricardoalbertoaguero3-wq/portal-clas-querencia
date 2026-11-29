// Accesos al portal creados desde el panel de administración (además de las variables de Cloudflare).
// Se guardan en KV bajo la clave "users": { rev, lista: [{ email, nombre, cargo, rol, activo, ... }] }.
//   rol: "usuario" (solo consulta) o "admin" (puede administrar documentos y accesos).
//   activo: false bloquea el ingreso sin borrar el registro; quien tenga la sesión abierta la pierde
//           en su siguiente acción.
// Los correos de ALLOWED_EMAILS / ADMIN_EMAILS son accesos "fijos": no se editan desde el panel,
// así el portal nunca se queda sin administrador. Solo sus permisos de descarga e impresión se
// guardan aparte, en users.permisos[correo].
//
// Permisos de descarga e impresión de cada persona (descarga / impresion):
//   "documento" (por defecto): puede en los documentos que el administrador habilitó;
//   "todos": puede en todos los documentos;  "no": no puede, aunque el documento lo permita.

const USERS_KEY = 'users';
export const ROLES = ['usuario', 'admin'];
export const PERMISOS = ['documento', 'todos', 'no'];

function perm(value) {
  return PERMISOS.includes(value) ? value : 'documento';
}

function splitList(value) {
  return String(value || '').split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
}

export function configAllowed(env) {
  return splitList(env.ALLOWED_EMAILS);
}

export function configAdmins(env) {
  return splitList(env.ADMIN_EMAILS);
}

export function isConfigEmail(email, env) {
  return configAllowed(env).includes(email) || configAdmins(env).includes(email);
}

export async function getUsers(env) {
  const stored = await env.AUTH_KV.get(USERS_KEY, { type: 'json' });
  if (!stored || !Array.isArray(stored.lista)) return { rev: 0, lista: [], permisos: {} };
  if (!stored.permisos || typeof stored.permisos !== 'object') stored.permisos = {};
  return stored;
}

export async function saveUsers(env, users) {
  await env.AUTH_KV.put(USERS_KEY, JSON.stringify(users));
}

async function panelUser(email, env) {
  const { lista } = await getUsers(env);
  return lista.find(u => u.email === email && u.activo) || null;
}

// ¿Puede ingresar? Correo de las variables de Cloudflare o acceso activo creado en el panel.
export async function canAccess(email, env) {
  if (!email) return false;
  if (isConfigEmail(email, env)) return true;
  return !!(await panelUser(email, env));
}

// ¿Puede administrar? Correo de ADMIN_EMAILS o acceso activo con rol "admin".
export async function canAdmin(email, env) {
  if (!email) return false;
  if (configAdmins(env).includes(email)) return true;
  const u = await panelUser(email, env);
  return !!(u && u.rol === 'admin');
}

function text(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Permisos de descarga e impresión de una persona (para el portal y para validar en el servidor)
export async function getPermisos(email, env) {
  const users = await getUsers(env);
  const src = isConfigEmail(email, env)
    ? users.permisos[email] || {}
    : users.lista.find(u => u.email === email) || {};
  return { descarga: perm(src.descarga), impresion: perm(src.impresion) };
}

// ¿Puede esta persona hacer la acción ("descarga" | "impresion") sobre el documento?
export function puede(permisos, doc, accion) {
  const p = permisos[accion];
  return p === 'todos' || (p === 'documento' && !!doc[accion]);
}

// Lista para el panel: accesos fijos (variables) + accesos del panel, con el último ingreso de cada uno.
export function toClient(users, env, lastLogin) {
  const admins = configAdmins(env);
  const fijos = [...new Set([...admins, ...configAllowed(env)])].map(email => {
    const pf = users.permisos[email] || {};
    return {
      email, nombre: '', cargo: '', rol: admins.includes(email) ? 'admin' : 'usuario',
      activo: true, fijo: true, ultimoIngreso: lastLogin[email] || null,
      descarga: perm(pf.descarga), impresion: perm(pf.impresion),
    };
  });
  const panel = users.lista
    .filter(u => !isConfigEmail(u.email, env))
    .map(u => ({ ...u, descarga: perm(u.descarga), impresion: perm(u.impresion), fijo: false, ultimoIngreso: lastLogin[u.email] || null }));
  return { rev: users.rev, usuarios: [...panel, ...fijos] };
}

// Aplica un cambio del administrador. Lanza Error(código) si no procede.
export function applyChange(users, input, actor, env, isValidEmail) {
  const email = text(input.email, 254).toLowerCase();
  if (!isValidEmail(email)) throw new Error('correo');
  if (email === actor) throw new Error('propio');

  // Accesos fijos: solo se cambian sus permisos de descarga e impresión
  if (input.accion === 'permisos') {
    if (!isConfigEmail(email, env)) throw new Error('formato');
    const permisos = { ...users.permisos, [email]: { descarga: perm(input.descarga), impresion: perm(input.impresion) } };
    return { rev: users.rev + 1, lista: users.lista, permisos };
  }
  if (isConfigEmail(email, env)) throw new Error('fijo');

  const lista = users.lista.slice();
  const i = lista.findIndex(u => u.email === email);
  const stamp = new Date().toISOString();

  if (input.accion === 'eliminar') {
    if (i < 0) throw new Error('no-existe');
    lista.splice(i, 1);
  } else if (input.accion === 'crear' || input.accion === 'editar') {
    if (input.accion === 'crear' && i >= 0) throw new Error('existe');
    if (input.accion === 'editar' && i < 0) throw new Error('no-existe');
    if (input.accion === 'crear' && lista.length >= 300) throw new Error('lleno');
    const rol = ROLES.includes(input.rol) ? input.rol : 'usuario';
    const base = i >= 0 ? lista[i] : { email, creado: stamp, creadoPor: actor };
    const item = {
      ...base,
      nombre: text(input.nombre, 120),
      cargo: text(input.cargo, 80),
      rol,
      activo: input.activo !== false,
      descarga: perm(input.descarga),
      impresion: perm(input.impresion),
      actualizado: stamp,
      actualizadoPor: actor,
    };
    if (i >= 0) lista[i] = item; else lista.unshift(item);
  } else {
    throw new Error('formato');
  }
  return { rev: users.rev + 1, lista, permisos: users.permisos };
}
