function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const item = e.pausa ? null : (e.fila || []).shift() || null;
e.atual = item;
if (!item) { return { acao: 'nada', estado: e, item: {} }; }
// Dia de atendimento: das 5h às 5h, no fuso da empresa. Assim a noite que passa da meia-noite é uma conversa só.
const local = item.d * 1000 + (e.fusoMs || 0) - 5 * 3600000;
item.ini = Math.floor((Math.floor(local / 86400000) * 86400000 + 5 * 3600000 - (e.fusoMs || 0)) / 1000);
return { acao: 'ler', estado: e, item: item };
