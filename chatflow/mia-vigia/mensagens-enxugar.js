let p = payload;
if (typeof p === 'string') { try { p = JSON.parse(p); } catch (x) { p = null; } }
if (!p || !Array.isArray(p.data)) { return { n: -1, m: [] }; }
// Cabe em 20 mil caracteres: guarda as mais novas até o limite.
let saldo = 15000;
return { n: p.data.length, m: p.data.filter(function (x) {
  return x && Number(x.ts) && ['in', 'out', 'agent'].indexOf(x.type) >= 0;
}).map(function (x) {
  const texto = !x.msg_type || x.msg_type === 'text';
  return { i: Number(x.id) || 0, ts: Number(x.ts), q: x.type, x: texto && typeof x.content === 'string' ? x.content.slice(0, 700) : '', o: texto ? '' : String(x.msg_type) };
}).sort(function (a, b) { return b.ts - a.ts || b.i - a.i; }).filter(function (m) { saldo -= JSON.stringify(m).length; return saldo > 0; }) };
