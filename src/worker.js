const json = (d, s = 200) => Response.json(d, { status: s, headers: { 'cache-control': 'no-store' } });
const fail = (m, s = 400) => json({ error: m }, s);
const isDate = v => /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v));
const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 60 && v !== '__proto__';

export default {
  async fetch(req, env) {
    const [api, groups, gid, kind, eid] = new URL(req.url).pathname.split('/').slice(1);
    if (api !== 'api' || groups !== 'groups') return env.ASSETS.fetch(req);
    if (!env.DB) return fail('Falta la base de datos D1 (binding DB).', 503);
    const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
    try {
      const m = req.method;
      const b = m === 'POST' || m === 'PUT' ? await req.json() : {};
      if (!gid && m === 'POST') {
        if (!text(b.name)) return fail('Pon un nombre al grupo.');
        const id = crypto.randomUUID();
        await q('INSERT INTO groups VALUES (?,?,?)', id, b.name.trim(), b.currency || 'EUR').run();
        return json({ id });
      }
      const g = await q('SELECT * FROM groups WHERE id=?', gid).first();
      if (!g) return fail('Ese grupo no existe. Revisa el enlace.', 404);
      const members = async () => (await q('SELECT name FROM members WHERE gid=? ORDER BY rowid', gid).all()).results.map(r => r.name);
      if (!kind && m === 'PUT' && b.start) {
        if (!isDate(b.start) || !isDate(b.finish) || b.finish < b.start) return fail('Fechas no válidas.');
        await q('INSERT OR REPLACE INTO trips VALUES (?,?,?)', gid, b.start, b.finish).run();
      } else if (kind === 'budget' && m === 'PUT') {
        if (!(await members()).includes(b.name) || !Number.isInteger(b.cents) || b.cents < 0 || b.cents > 1e11) return fail('Presupuesto no válido.');
        await q('INSERT OR REPLACE INTO budgets VALUES (?,?,?)', gid, b.name, b.cents).run();
      } else if (!kind && m === 'PUT') {
        if (!['EUR','USD','GBP','CHF','MXN','ARS','COP'].includes(b.currency)) return fail('Moneda no válida.');
        await q('UPDATE groups SET currency=? WHERE id=?', b.currency, gid).run();
      } else if (kind === 'members' && m === 'POST') {
        if (!text(b.name)) return fail('Escribe un nombre.');
        await q('INSERT OR IGNORE INTO members VALUES (?,?)', gid, b.name.trim()).run();
      } else if (kind === 'expenses' && m === 'PUT') {
        const names = await members(), s = Object.entries(b.shares || {});
        if (!text(b.concept) || !Number.isInteger(b.cents) || b.cents <= 0 || b.cents > 1e11 || !names.includes(b.payer) ||
            !s.every(([n, v]) => names.includes(n) && Number.isInteger(v) && v >= 0) ||
            s.reduce((t, [, v]) => t + v, 0) !== b.cents) return fail('Datos del gasto no válidos.');
        const data = JSON.stringify({ concept: b.concept.trim(), cents: b.cents, payer: b.payer, type: b.type, mode: b.mode, date: isDate(b.date) ? b.date : '', shares: b.shares });
        await q('INSERT INTO expenses VALUES (?,?,?) ON CONFLICT(gid,id) DO UPDATE SET data=excluded.data', gid, eid, data).run();
      } else if (kind === 'expenses' && m === 'DELETE') {
        await q('DELETE FROM expenses WHERE gid=? AND id=?', gid, eid).run();
      } else if (m !== 'GET') return fail('Ruta no válida.', 404);
      const cur = await q('SELECT currency FROM groups WHERE id=?', gid).first();
      const ex = (await q('SELECT id,data FROM expenses WHERE gid=? ORDER BY rowid DESC', gid).all()).results;
      const trip = await q('SELECT start,finish FROM trips WHERE gid=?', gid).first();
      const bud = (await q('SELECT name,cents FROM budgets WHERE gid=?', gid).all()).results;
      return json({ ...trip, budgets: Object.fromEntries(bud.map(r => [r.name, r.cents])), name: g.name, currency: cur.currency, members: await members(), expenses: ex.map(r => ({ ...JSON.parse(r.data), id: r.id })) });
    } catch (e) {
      console.error(e);
      return fail('Error del servidor. ¿Has creado las tablas con schema.sql?', 500);
    }
  }
};
