function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
function limpo(v, max) {
  return String(v || '').replace(/\S+@\S+/g, '').replace(/\+?\d(?:[\s.()-]*\d){7,}/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
const d = ler(dados) || {};
const it = ler(item) || {};
const final = String(desfecho || '').trim().toLowerCase();
const res = limpo(resumo, 500);
if (!d.id || !res || ['concluiu', 'desistiu', 'reclamou', 'em_andamento'].indexOf(final) < 0) { return { acao: 'falha', envio: {} }; }
const canais = { whatsapp: 'whatsapp', waapi: 'whatsapp', whatsapp_cloud: 'whatsapp', instagram: 'instagram', facebook: 'messenger', web: 'web' };
const c = { id: d.id, canal: canais[String(it.c || '').toLowerCase()] || 'outro', inicio: d.inicio, fim: d.fim, mensagens: d.mensagens,
  desfecho: final, resumo: res, contato: it.p || it.u, textos: ler(textos) || [] };
const m = limpo(motivo, 120);
if (m && (final === 'desistiu' || final === 'reclamou')) { c.motivo = m; }
let a = respostas;
if (typeof a === 'string') { const g = /^\s*```\w*([\s\S]*)```\s*$/.exec(a); a = ler(g ? g[1] : a); }
if (typeof a === 'string') { a = ler(a); }
if (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).length) { c.respostas = a; }
return { acao: 'enviar', envio: { conversas: [c] } };
