'use strict';

// MIA (feature 008): regras puras de src/mia.js. Sem banco e sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const mia = require('../src/mia');

const SP = 'America/Sao_Paulo';
const conversa = (extra = {}) => ({ id: 'c1', canal: 'WhatsApp', inicio: '2026-12-20T15:00:00Z', mensagens: 4, desfecho: 'concluiu', contato: '+55 (11) 91234-5678', ...extra });

test('MIA: níveis de acesso por papel', () => {
  assert.deepEqual(['adm', 'integracao', 'gestor', 'cliente', 'equipe', 'chat'].map(mia.nivelMia), ['adm', 'adm', 'gestor', 'gestor', 'equipe', 'ingestao']);
  assert.equal(mia.miaPode('adm', 'ligar'), true);
  assert.equal(mia.miaPode('gestor', 'ligar'), false);
  assert.equal(mia.miaPode('equipe', 'conversas'), false);
  assert.equal(mia.miaPode('equipe', 'ver'), true);
  assert.equal(mia.miaPode('chat', 'enviar'), true);
  assert.equal(mia.miaPode('chat', 'ver'), false);
});

test('MIA: termos ignoram palavras vazias, números soltos e tamanhos fora do limite', () => {
  const t = mia.contarTermos(['Quero uma pizza de calabresa, a pizza veio fria! 123 ok', 'PIZZA do atendimento']);
  assert.deepEqual([...t], [['pizza', 3], ['calabresa', 1], ['veio', 1], ['fria', 1], ['atendimento', 1]]);
  assert.equal(mia.contarTermos(['x'.repeat(41)]).size, 0);
});

test('MIA: contato vira dígitos, final de 4 e máscara; o hash depende do sal e ignora a formatação', async () => {
  assert.equal(mia.normalizarContato('+55 (11) 91234-5678'), '5511912345678');
  assert.equal(mia.normalizarContato('Ana@X.com'), 'ana@x.com');
  assert.equal(mia.contatoFinal('+55 (11) 91234-5678'), '5678');
  assert.equal(mia.contatoMascarado('5678'), '…5678');
  const plat = { sha256Hex: async (t) => `h(${t})` };
  assert.equal(await mia.hashContato(plat, 's1', '+55 11 91234-5678'), await mia.hashContato(plat, 's1', '5511912345678'));
  assert.notEqual(await mia.hashContato(plat, 's1', '5511912345678'), await mia.hashContato(plat, 's2', '5511912345678'));
});

test('MIA: lote válido normaliza canal, dia no fuso da empresa e conta termos dos textos', () => {
  const r = mia.validarLote({ conversas: [conversa({ inicio: '2026-12-22T02:30:00Z', textos: ['pizza fria demorou muito'], termos: [{ termo: 'Pizza', n: 2 }] })] }, SP);
  assert.equal(r.erro, undefined);
  const c = r.conversas[0];
  assert.equal(c.canal, 'whatsapp');
  assert.equal(c.dia, '2026-12-21'); // 23:30 do dia 21 em São Paulo
  assert.deepEqual(c.termos, [{ termo: 'pizza', n: 3 }, { termo: 'demorou', n: 1 }, { termo: 'fria', n: 1 }]);
  assert.equal(c.textos, undefined, 'texto cru não passa adiante');
});

test('MIA: lote inválido aponta a posição e nada passa', () => {
  const erro = (c) => mia.validarLote({ conversas: [conversa(), c] }, SP).erro;
  assert.match(erro(conversa({ id: 'c2', canal: 'fax' })), /conversas\[1\]: canal inválido/);
  assert.match(erro(conversa({ id: 'c2', desfecho: 'sumiu' })), /desfecho inválido/);
  assert.match(erro(conversa({ id: 'c2', inicio: 'ontem' })), /inicio inválido/);
  assert.match(erro(conversa({ id: 'c2', fim: '2026-12-19T00:00:00Z' })), /fim antes do início/);
  assert.match(erro(conversa({ id: 'c2', motivo: 'm'.repeat(121) })), /motivo grande demais/);
  assert.match(erro(conversa({ id: 'c2', resumo: 'r'.repeat(501) })), /resumo grande demais/);
  assert.match(erro(conversa({ id: 'c2', contato: '  ' })), /contato obrigatório/);
  assert.match(erro(conversa({ id: 'c2', mensagens: -1 })), /mensagens inválido/);
  assert.match(erro(conversa({ id: 'c1' })), /id repetido/);
  assert.match(erro(conversa({ id: 'c2', textos: ['a'.repeat(2001)] })), /textos inválido/);
  assert.match(mia.validarLote({ conversas: [] }, SP).erro, /1 a 50/);
  assert.match(mia.validarLote({}, SP).erro, /conversas deve ser uma lista/);
  assert.match(mia.validarLote({ conversas: Array.from({ length: 51 }, (_, i) => conversa({ id: `x${i}` })) }, SP).erro, /1 a 50/);
});

test('MIA: período padrão de 30 dias, limites e datas impossíveis', () => {
  assert.deepEqual(mia.periodoDe({}, '2026-12-22'), { de: '2026-11-23', ate: '2026-12-22' });
  assert.match(mia.periodoDe({ de: '2026-02-30', ate: '2026-03-01' }, '2026-12-22').erro, /período inválido/);
  assert.match(mia.periodoDe({ de: '2026-12-22', ate: '2026-12-01' }, '2026-12-22').erro, /depois do fim/);
  assert.match(mia.periodoDe({ de: '2025-01-01', ate: '2026-12-22' }, '2026-12-22').erro, /grande demais/);
  assert.equal(mia.somarDias('2026-12-31', 1), '2027-01-01');
});

test('MIA: taxas do funil e série completada com zeros', () => {
  assert.deepEqual(mia.taxasDoFunil({ total: 0, concluiu: 0, desistiu: 0, reclamou: 0, emAndamento: 0 }), { concluiu: 0, desistiu: 0, reclamou: 0, emAndamento: 0 });
  assert.deepEqual(mia.taxasDoFunil({ total: 8, concluiu: 4, desistiu: 2, reclamou: 1, emAndamento: 1 }), { concluiu: 50, desistiu: 25, reclamou: 12.5, emAndamento: 12.5 });
  assert.deepEqual(mia.completarSerie([{ dia: '2026-12-21', conversas: 2, mensagens: 9 }], '2026-12-20', '2026-12-22'),
    [{ dia: '2026-12-20', conversas: 0, mensagens: 0 }, { dia: '2026-12-21', conversas: 2, mensagens: 9 }, { dia: '2026-12-22', conversas: 0, mensagens: 0 }]);
});

test('MIA: validação de acesso e de ações de melhoria', () => {
  assert.deepEqual(mia.validarAcesso({ ativo: true }), { ativo: true });
  assert.match(mia.validarAcesso({ ativo: 'sim' }).erro, /verdadeiro ou falso/);
  assert.match(mia.validarAcesso({ ativo: true, retencaoDias: 10 }).erro, /30 a 730/);
  assert.deepEqual(mia.validarAcao({ descricao: '  Revisar prazo  ', motivo: 'Demora', responsavel: '' }), { descricao: 'Revisar prazo', motivo: 'Demora', responsavel: null });
  assert.match(mia.validarAcao({ descricao: '' }).erro, /descricao obrigatória/);
  assert.match(mia.validarAcao({}, { parcial: true }).erro, /nenhum campo/);
  assert.deepEqual(mia.validarAcao({ status: 'feita' }, { parcial: true }), { status: 'feita' });
  assert.match(mia.validarAcao({ status: 'x' }, { parcial: true }).erro, /aberta ou feita/);
});
