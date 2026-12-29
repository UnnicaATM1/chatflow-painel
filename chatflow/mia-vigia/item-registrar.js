function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const d = ler(dados) || {};
const r = ler(resposta) || {};
const it = e.atual;
e.fila = e.fila || [];
if (it) {
  if (acao === 'nada' || (acao === 'enviar' && typeof r.recebidas === 'number')) {
    e.seguidas = 0;
    if (acao === 'enviar') { e.feitos = (e.feitos || 0) + 1; e.total = (e.total || 0) + 1; }
    if (d.resto) { e.fila.push({ u: it.u, p: it.p, c: it.c, d: d.resto, k: 0, t: d.resto * 1000 }); }
  } else {
    e.falhas = (e.falhas || 0) + 1;
    e.seguidas = (e.seguidas || 0) + 1;
    // Painel fora do ar ou chave recusada: a culpa não é da conversa. Ela não gasta tentativa e a fila espera a próxima rodada.
    const recusou = /conversa|inválid|grande demais/.test(String(r.erro || ''));
    const fora = acao === 'enviar' && !recusou;
    if (fora || e.seguidas >= 3) { e.pausa = true; }
    // A leitura e a IA também caem para todos. A falha só conta contra a conversa se outra deu certo desde a falha anterior dela.
    const conta = recusou || (!fora && it.s !== undefined && (e.total || 0) > it.s);
    if (!fora) { it.s = e.total || 0; }
    if (conta && (it.k || 0) >= 2) { e.descartados = (e.descartados || 0) + 1; }
    else { if (conta) { it.k = (it.k || 0) + 1; } e.fila.push(it); }
  }
}
e.atual = null;
return { estado: e };
