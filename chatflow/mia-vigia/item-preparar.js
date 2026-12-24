function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const it = ler(item) || {};
const r = ler(conversa) || {};
if (typeof r.n !== 'number' || r.n < 0 || !Array.isArray(r.m)) { return { acao: 'falha', dados: {}, textos: [] }; }
const fuso = e.fusoMs || 0;
const diaDe = function (ts) { return new Date(ts * 1000 + fuso - 5 * 3600000).toISOString().slice(0, 10); };
const fala = function (m) { return m.q === 'in' && !/^#(one|park)$/i.test(m.x.trim()); };
const todas = r.m.slice().sort(function (a, b) { return a.ts - b.ts || a.i - b.i; });
const novas = todas.filter(function (m) { return fala(m) && m.ts >= it.d; });
if (!novas.length) { return { acao: 'nada', dados: {}, textos: [] }; }
const dia = diaDe(novas[0].ts);
const outra = novas.find(function (m) { return diaDe(m.ts) !== dia; });
const doDia = todas.filter(function (m) { return diaDe(m.ts) === dia; });
const linhas = doDia.map(function (m) {
  return (m.q === 'in' ? 'Cliente: ' : 'Atendimento: ') + (m.x.replace(/\s+/g, ' ').trim() || '[' + (m.o || 'sem texto') + ']');
}).join('\n');
const textos = doDia.filter(function (m) { return fala(m) && m.x.trim(); }).slice(-20).map(function (m) { return m.x.trim(); });
return { acao: 'analisar', textos: textos, dados: {
  id: 'vigia-' + it.u + '-' + dia, inicio: new Date(doDia[0].ts * 1000).toISOString(), fim: new Date(doDia[doDia.length - 1].ts * 1000).toISOString(),
  mensagens: doDia.length, resto: outra ? outra.ts : 0,
  entrada: linhas
} };
