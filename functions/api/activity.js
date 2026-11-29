import { isConfigured, getCookieEmail, clientIp, hit, json, readJson } from '../../lib/auth.js';
import { getCatalog, findDoc } from '../../lib/catalog.js';
import { getPermisos, puede } from '../../lib/users.js';

// Registra una descarga o impresión antes de realizarla. Solo procede si la persona puede hacerla:
// según su permiso (todos / según el documento / no) y, en el caso por defecto, el del documento.
// Queda en el mismo registro que los ingresos (se ve en el panel; se conserva 90 días).
const PERMISO = { descarga: 'descarga', impresion: 'impresion' };

export async function onRequestPost({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'config' }, 503);
  const email = await getCookieEmail(request, 'session', env);
  if (!email) return json({ ok: false, error: 'sesion' }, 401);

  const body = await readJson(request);
  const accion = body && PERMISO[body.accion] ? body.accion : null;
  if (!accion) return json({ ok: false, error: 'formato' }, 400);

  const doc = findDoc(await getCatalog(env), String(body.docId || ''));
  if (!doc) return json({ ok: false, error: 'no-doc' }, 404);
  if (!puede(await getPermisos(email, env), doc, PERMISO[accion])) return json({ ok: false, error: 'no-permitido' }, 403);

  if (!(await hit(env, `rl:act:${email}`, 60, 3600))) return json({ ok: false, error: 'limite' }, 429);

  const ts = Date.now();
  await env.AUTH_KV.put(`acc:${String(9999999999999 - ts).padStart(13, '0')}:${email}`, '', {
    expirationTtl: 90 * 86400,
    metadata: { fecha: new Date(ts).toISOString(), correo: email, ip: clientIp(request), accion, doc: String(doc.titulo).slice(0, 120) },
  });
  return json({ ok: true });
}
