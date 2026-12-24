function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const d = ler(dados) || {};
const r = ler(resposta) || {};
const it = e.atual;
e.fila = e.fila || [];
if (it) {
  if (acao === 'nada' || (acao === 'enviar' && typeof r.recebidas === 'number')) {
    if (acao === 'enviar') { e.feitos = (e.feitos || 0) + 1; }
    if (d.resto) { e.fila.push({ u: it.u, p: it.p, c: it.c, d: d.resto, k: 0, t: d.resto * 1000 }); }
  } else {
    e.falhas = (e.falhas || 0) + 1;
    if ((it.k || 0) < 2) { it.k = (it.k || 0) + 1; e.fila.push(it); }
  }
}
e.atual = null;
return { estado: e };
