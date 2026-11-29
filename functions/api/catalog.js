import { isConfigured, getCookieEmail, json } from '../../lib/auth.js';
import { getCatalog, toClient, isAdmin } from '../../lib/catalog.js';
import { getPermisos } from '../../lib/users.js';

// Lista de documentos y jefes de servicio, solo para quien tiene sesión abierta,
// con los permisos de descarga e impresión de esa persona.
export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'config' }, 503);
  const email = await getCookieEmail(request, 'session', env);
  if (!email) return json({ ok: false, error: 'sesion' }, 401);
  return json({
    ok: true, admin: await isAdmin(email, env), permisos: await getPermisos(email, env),
    catalog: toClient(await getCatalog(env)),
  });
}
