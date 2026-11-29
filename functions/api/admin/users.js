import { json, readJson, isValidEmail } from '../../../lib/auth.js';
import { getUsers, saveUsers, toClient, applyChange } from '../../../lib/users.js';

// Último ingreso de cada correo, según el registro de ingresos (los más recientes primero).
async function lastLogins(env) {
  const out = {};
  const list = await env.AUTH_KV.list({ prefix: 'acc:', limit: 1000 });
  list.keys.forEach(k => {
    const m = k.metadata;
    if (m && m.correo && !m.accion && !out[m.correo]) out[m.correo] = m.fecha;
  });
  return out;
}

// Lista de accesos (fijos y creados en el panel).
export async function onRequestGet({ env, data }) {
  const users = await getUsers(env);
  return json({ ok: true, yo: data.email, ...toClient(users, env, await lastLogins(env)) });
}

// Crear, editar, activar/desactivar o eliminar un acceso.
// Cuerpo: { rev, accion: "crear"|"editar"|"eliminar", email, nombre, cargo, rol, activo }
export async function onRequestPut({ request, env, data }) {
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: 'formato' }, 400);

  const current = await getUsers(env);
  // Evita pisar cambios hechos al mismo tiempo desde otro equipo
  if (Number(body.rev) !== current.rev) return json({ ok: false, error: 'conflicto' }, 409);

  let next;
  try {
    next = applyChange(current, body, data.email, env, isValidEmail);
  } catch (e) {
    return json({ ok: false, error: e.message }, 400);
  }
  await saveUsers(env, next);
  return json({ ok: true, yo: data.email, ...toClient(next, env, await lastLogins(env)) });
}
