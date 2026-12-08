'use strict';

// Acesso pelo iFrame do NicoChat (TASK-007, docs/contrato-acesso.md): login por workspace e e-mail, senha por workspace,
// convite e redefinição de uso único, camadas, isolamento, limite de tentativas, frame-ancestors e histórico com autor.
// Os e-mails abaixo são fictícios (domínio .invalid) e nada é enviado: o Mailer de teste só guarda na memória.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar, cabecalhosPagina, fontesDeFrame } = require('../src/nucleo');
const { mailerDeTeste, mailerNulo } = require('../src/mailer');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { abrirD1 } = require('./auxiliar/d1.cjs');

const SENHA = 'senha-forte-123';
const WS1 = 'ws-nico-1';
const WS2 = 'ws-nico-2';

async function preparar(modo, t, extra = {}) {
  const relogio = { agora: Date.parse('2026-12-07T12:00:00Z') };
  const plat = { ...plataformaWeb(), agora: () => relogio.agora };
  let store;
  if (modo === 'd1') store = (await abrirD1(t)).abrir({ plat });
  else if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'chatflow-acesso-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  const mailer = mailerDeTeste();
  const ctx = criarContexto({ store, plat, tokens: { cliente: 'tcl', integracao: 'ti' }, adminSenha: 'admin-env', mailer, ...extra });
  let ip = 1;
  const chamar = async (metodo, caminho, { token, corpo, headers, mesmoIp } = {}) => {
    const bytes = corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo));
    const r = await tratar({ metodo, url: caminho, ip: mesmoIp ? '10.0.0.1' : `10.0.${ip++ % 250}.${ip % 250}`, corpo: bytes,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(headers || {}) } }, ctx);
    return { status: r.status, corpo: r.corpo, headers: r.headers };
  };
  const su = { token: 'ti' };
  const e1 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Alfa' } })).corpo.id;
  const e2 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Beta' } })).corpo.id;
  assert.deepEqual(await store.empresaNicochatDefinir(e1, WS1), { ok: true });
  assert.deepEqual(await store.empresaNicochatDefinir(e2, WS2), { ok: true });
  const acesso = (rota, corpo, opcoes) => chamar('POST', `/api/acesso/${rota}`, { corpo, ...(opcoes || {}) });
  // Cadastra o membro (como gestor/adm faria), pede o convite, define a senha e entra. Devolve o token de sessão.
  const cadastrar = async (ws, empresa, email, nome, papel) => {
    const r = await chamar('POST', `/empresas/${empresa}/membros`, { ...su, corpo: { email, nome, papel } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo;
  };
  const ultimaEntrega = () => mailer.entregas[mailer.entregas.length - 1];
  const ativar = async (ws, empresa, email, nome, papel) => {
    await cadastrar(ws, empresa, email, nome, papel);
    assert.equal((await acesso('esqueci', { workspace_id: ws, email })).status, 200);
    const tk = ultimaEntrega();
    assert.equal(tk.tipo, 'convite');
    const d = await acesso('definir-senha', { workspace_id: ws, email, token: tk.token, senha: SENHA, nome });
    assert.equal(d.status, 200, JSON.stringify(d.corpo));
    const e = await acesso('entrar', { workspace_id: ws, email, senha: SENHA });
    assert.equal(e.status, 200, JSON.stringify(e.corpo));
    return e.corpo.token;
  };
  return { chamar, relogio, e1, e2, su, store, ctx, mailer, acesso, cadastrar, ativar, ultimaEntrega };
}

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`sem_acesso é uma resposta só: workspace inexistente, e-mail não cadastrado e membro inativo (${modo})`, async (t) => {
    const { acesso, cadastrar, e1, chamar, su } = await preparar(modo, t);
    const m = await cadastrar(WS1, e1, 'ana@teste.invalid', 'Ana', 'equipe');
    await chamar('PATCH', `/empresas/${e1}/membros/${m.id}`, { ...su, corpo: { ativo: false } });
    const casos = [
      { workspace_id: 'nao-existe', email: 'ana@teste.invalid' },
      { workspace_id: WS1, email: 'ninguem@teste.invalid' },
      { workspace_id: WS1, email: 'ana@teste.invalid' },
      { workspace_id: WS1, email: 'isto nao e email' },
      { workspace_id: '', email: '' },
    ];
    const respostas = [];
    for (const c of casos) respostas.push(await acesso('contexto', c));
    for (const r of respostas) {
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      assert.deepEqual(r.corpo, { estado: 'sem_acesso', nome: null });
    }
  });

  test(`primeiro acesso: convite de uso único, estados convidado e ativo, sessão por cookie e por cabeçalho (${modo})`, async (t) => {
    const { acesso, cadastrar, ultimaEntrega, chamar, e1 } = await preparar(modo, t);
    await cadastrar(WS1, e1, 'Bia@Teste.invalid', 'Bia', 'equipe');
    assert.deepEqual((await acesso('contexto', { workspace_id: WS1, email: 'bia@teste.invalid' })).corpo, { estado: 'convidado', nome: 'Bia' });
    { const r0 = await acesso('entrar', { workspace_id: WS1, email: 'bia@teste.invalid', senha: SENHA }); assert.equal(r0.status, 401, JSON.stringify(r0.corpo)); }
    assert.deepEqual((await acesso('esqueci', { workspace_id: WS1, email: 'bia@teste.invalid' })).corpo, { ok: true });
    const tk = ultimaEntrega();
    assert.equal(tk.tipo, 'convite');
    assert.equal(tk.workspaceId, WS1);
    assert.match(tk.token, /^tk_/);
    // senha curta não gasta o token
    assert.equal((await acesso('definir-senha', { workspace_id: WS1, email: 'bia@teste.invalid', token: tk.token, senha: 'curta', nome: 'Bia' })).status, 400);
    const ok = await acesso('definir-senha', { workspace_id: WS1, email: 'bia@teste.invalid', token: tk.token, senha: SENHA, nome: 'Beatriz' });
    assert.equal(ok.status, 200);
    const reuso = await acesso('definir-senha', { workspace_id: WS1, email: 'bia@teste.invalid', token: tk.token, senha: SENHA + 'x', nome: 'Beatriz' });
    assert.equal(reuso.status, 400, 'uso único');
    assert.deepEqual((await acesso('contexto', { workspace_id: WS1, email: 'bia@teste.invalid' })).corpo, { estado: 'ativo', nome: 'Beatriz' });

    const e = await acesso('entrar', { workspace_id: WS1, email: 'bia@teste.invalid', senha: SENHA });
    assert.equal(e.status, 200);
    assert.equal(e.corpo.usuario.papel, 'equipe');
    assert.deepEqual(e.corpo.usuario.empresas, [e1]);
    const cookie = e.headers['Set-Cookie'];
    assert.match(cookie, /^k1_acesso=a1_/);
    for (const parte of ['HttpOnly', 'Secure', 'SameSite=None']) assert.ok(cookie.includes(parte), parte);
    // Authorization (plano B) e cookie com o cabeçalho de proteção
    assert.equal((await chamar('GET', '/eu', { token: e.corpo.token })).corpo.email, 'bia@teste.invalid');
    const pelaCookie = await chamar('GET', '/eu', { headers: { cookie: `k1_acesso=${e.corpo.token}`, 'x-chatflow-acesso': '1' } });
    assert.equal(pelaCookie.status, 200);
    assert.equal((await chamar('GET', '/eu', { headers: { cookie: `k1_acesso=${e.corpo.token}` } })).status, 401, 'cookie sem o cabeçalho não vale (CSRF)');
    // logout encerra
    assert.equal((await chamar('POST', '/logout', { token: e.corpo.token })).status, 200);
    assert.equal((await chamar('GET', '/eu', { token: e.corpo.token })).status, 401);
  });

  test(`convite vencido não vale e a senha falha igual a e-mail inexistente (${modo})`, async (t) => {
    const { acesso, cadastrar, ultimaEntrega, relogio, e1 } = await preparar(modo, t);
    await cadastrar(WS1, e1, 'cris@teste.invalid', 'Cris', 'equipe');
    await acesso('esqueci', { workspace_id: WS1, email: 'cris@teste.invalid' });
    const tk = ultimaEntrega();
    relogio.agora += 73 * 60 * 60 * 1000;
    const r = await acesso('definir-senha', { workspace_id: WS1, email: 'cris@teste.invalid', token: tk.token, senha: SENHA, nome: 'Cris' });
    assert.equal(r.status, 400);
    assert.deepEqual(r.corpo, { erro: 'link inválido ou expirado' });
    const errada = await acesso('entrar', { workspace_id: WS1, email: 'cris@teste.invalid', senha: SENHA });
    const inexistente = await acesso('entrar', { workspace_id: WS1, email: 'nunca@teste.invalid', senha: SENHA });
    assert.equal(errada.status, 401);
    assert.deepEqual(errada.corpo, inexistente.corpo);
  });

  test(`esqueci minha senha: resposta igual para quem existe e para quem não existe, redefinição derruba sessões (${modo})`, async (t) => {
    const { acesso, ativar, mailer, ultimaEntrega, chamar } = await preparar(modo, t);
    const e1 = (await chamar('GET', '/empresas', { token: 'ti' })).corpo[0].id;
    const sessao = await ativar(WS1, e1, 'davi@teste.invalid', 'Davi', 'gestor');
    const antes = mailer.entregas.length;
    const existe = await acesso('esqueci', { workspace_id: WS1, email: 'davi@teste.invalid' });
    const naoExiste = await acesso('esqueci', { workspace_id: WS1, email: 'x@teste.invalid' });
    const semWs = await acesso('esqueci', { workspace_id: 'nao-existe', email: 'davi@teste.invalid' });
    assert.deepEqual([existe.status, naoExiste.status, semWs.status], [200, 200, 200]);
    assert.deepEqual(existe.corpo, naoExiste.corpo);
    assert.deepEqual(existe.corpo, semWs.corpo);
    assert.equal(mailer.entregas.length, antes + 1, 'só o membro existente recebe');
    const tk = ultimaEntrega();
    assert.equal(tk.tipo, 'redefinicao');
    assert.equal((await acesso('definir-senha', { workspace_id: WS1, email: 'davi@teste.invalid', token: tk.token, senha: 'outra-senha-456', nome: 'Davi' })).status, 200);
    assert.equal((await chamar('GET', '/eu', { token: sessao })).status, 401, 'a sessão antiga caiu');
    assert.equal((await acesso('entrar', { workspace_id: WS1, email: 'davi@teste.invalid', senha: SENHA })).status, 401);
    assert.equal((await acesso('entrar', { workspace_id: WS1, email: 'davi@teste.invalid', senha: 'outra-senha-456' })).status, 200);
  });

  test(`isolamento: senha, convite e sessão de um workspace não valem em outro (${modo})`, async (t) => {
    const { acesso, ativar, cadastrar, ultimaEntrega, chamar, e1, e2 } = await preparar(modo, t);
    const sessao1 = await ativar(WS1, e1, 'eva@teste.invalid', 'Eva', 'gestor');
    assert.equal((await acesso('entrar', { workspace_id: WS2, email: 'eva@teste.invalid', senha: SENHA })).status, 401);
    assert.deepEqual((await acesso('contexto', { workspace_id: WS2, email: 'eva@teste.invalid' })).corpo, { estado: 'sem_acesso', nome: null });
    assert.equal((await chamar('GET', `/empresas/${e2}/agente`, { token: sessao1 })).status, 403);
    assert.deepEqual((await chamar('GET', '/empresas', { token: sessao1 })).corpo.map((x) => x.id), [e1]);
    assert.equal((await chamar('GET', `/empresas/${e2}/membros`, { token: sessao1 })).status, 403);
    // mesmo e-mail nos dois workspaces: pessoas e senhas independentes
    await cadastrar(WS2, e2, 'eva@teste.invalid', 'Eva Dois', 'equipe');
    await acesso('esqueci', { workspace_id: WS2, email: 'eva@teste.invalid' });
    const tk2 = ultimaEntrega();
    // o token do WS2 não define senha no WS1
    assert.equal((await acesso('definir-senha', { workspace_id: WS1, email: 'eva@teste.invalid', token: tk2.token, senha: 'senha-nova-789', nome: 'Eva' })).status, 400);
  });

  test(`limite de tentativas por workspace e e-mail (${modo})`, async (t) => {
    const { acesso, ativar, chamar, e1 } = await preparar(modo, t);
    await ativar(WS1, e1, 'fabio@teste.invalid', 'Fábio', 'equipe');
    for (let i = 0; i < 5; i++) assert.equal((await acesso('entrar', { workspace_id: WS1, email: 'fabio@teste.invalid', senha: 'errada-' + i })).status, 401);
    const bloqueada = await acesso('entrar', { workspace_id: WS1, email: 'fabio@teste.invalid', senha: SENHA });
    assert.equal(bloqueada.status, 429);
    assert.ok(Number(bloqueada.headers['Retry-After']) > 0);
    // outro workspace e outra pessoa não são afetados
    assert.equal((await acesso('entrar', { workspace_id: WS2, email: 'fabio@teste.invalid', senha: 'qualquer' })).status, 401);
    void chamar;
  });

  test(`e-mail ADM entra em qualquer workspace, define senha por workspace e só alcança o próprio (${modo})`, async (t) => {
    const { acesso, store, ultimaEntrega, chamar, e1, e2 } = await preparar(modo, t);
    await store.admEmailAdicionar('root@teste.invalid');
    for (const [ws, empresa, outra] of [[WS1, e1, e2], [WS2, e2, e1]]) {
      assert.deepEqual((await acesso('contexto', { workspace_id: ws, email: 'root@teste.invalid' })).corpo, { estado: 'convidado', nome: null });
      assert.equal((await acesso('entrar', { workspace_id: ws, email: 'root@teste.invalid', senha: SENHA })).status, 401);
      await acesso('esqueci', { workspace_id: ws, email: 'root@teste.invalid' });
      const tk = ultimaEntrega();
      assert.equal((await acesso('definir-senha', { workspace_id: ws, email: 'root@teste.invalid', token: tk.token, senha: SENHA, nome: 'Raiz' })).status, 200);
      const e = await acesso('entrar', { workspace_id: ws, email: 'root@teste.invalid', senha: SENHA });
      assert.equal(e.status, 200);
      assert.equal(e.corpo.usuario.papel, 'adm');
      assert.equal((await chamar('GET', `/empresas/${empresa}/agente`, { token: e.corpo.token })).status, 200);
      assert.equal((await chamar('GET', `/empresas/${outra}/agente`, { token: e.corpo.token })).status, 403, 'sessão vale só para o workspace do login');
      assert.equal((await chamar('GET', '/usuarios', { token: e.corpo.token })).status, 403, 'sem gestão de usuários globais');
      assert.equal((await chamar('POST', '/empresas', { token: e.corpo.token, corpo: { nome: 'Nova' } })).status, 403);
    }
  });

  test(`camadas: equipe, gestor e adm no pré-cadastro e nas rotas (${modo})`, async (t) => {
    const { acesso, ativar, chamar, e1, su } = await preparar(modo, t);
    const equipe = await ativar(WS1, e1, 'gil@teste.invalid', 'Gil', 'equipe');
    const gestor = await ativar(WS1, e1, 'hana@teste.invalid', 'Hana', 'gestor');
    assert.equal((await chamar('GET', `/empresas/${e1}/historico`, { token: equipe })).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e1}/membros`, { token: equipe })).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e1}/historico`, { token: gestor })).status, 200);
    const lista = await chamar('GET', `/empresas/${e1}/membros`, { token: gestor });
    assert.equal(lista.status, 200);
    assert.ok(lista.corpo.every((m) => !('senhaHash' in m) && !('salt' in m)));
    assert.equal((await chamar('POST', `/empresas/${e1}/membros`, { token: gestor, corpo: { email: 'ivo@teste.invalid', nome: 'Ivo', papel: 'equipe' } })).status, 201);
    assert.equal((await chamar('POST', `/empresas/${e1}/membros`, { token: gestor, corpo: { email: 'jade@teste.invalid', nome: 'Jade', papel: 'adm' } })).status, 403, 'gestor não cria adm');
    assert.equal((await chamar('POST', `/empresas/${e1}/membros`, { ...su, corpo: { email: 'jade@teste.invalid', nome: 'Jade', papel: 'adm' } })).status, 201);
    assert.equal((await chamar('POST', `/empresas/${e1}/membros`, { token: gestor, corpo: { email: 'ivo@teste.invalid', nome: 'Ivo', papel: 'equipe' } })).status, 409);
    assert.equal((await chamar('POST', `/empresas/${e1}/membros`, { token: gestor, corpo: { email: 'x', nome: 'Z', papel: 'equipe' } })).status, 400);
    // desativar derruba a sessão na hora
    const gil = (lista.corpo.find((m) => m.email === 'gil@teste.invalid')).id;
    assert.equal((await chamar('PATCH', `/empresas/${e1}/membros/${gil}`, { token: gestor, corpo: { ativo: false } })).status, 200);
    assert.equal((await chamar('GET', '/eu', { token: equipe })).status, 401);
    assert.deepEqual((await acesso('contexto', { workspace_id: WS1, email: 'gil@teste.invalid' })).corpo, { estado: 'sem_acesso', nome: null });
  });

  test(`nome de tratamento editável e histórico com autor (e-mail e nome) (${modo})`, async (t) => {
    const { acesso, ativar, chamar, e1 } = await preparar(modo, t);
    const gestor = await ativar(WS1, e1, 'kai@teste.invalid', 'Kai', 'gestor');
    const n = await chamar('PATCH', '/api/acesso/nome', { token: gestor, corpo: { nome: 'Kaique' } });
    assert.deepEqual([n.status, n.corpo], [200, { nome: 'Kaique' }]);
    assert.equal((await chamar('PATCH', '/api/acesso/nome', { token: gestor, corpo: { nome: '  ' } })).status, 400);
    assert.deepEqual((await acesso('contexto', { workspace_id: WS1, email: 'kai@teste.invalid' })).corpo, { estado: 'ativo', nome: 'Kaique' });
    // Configuração pede a senha de novo para gestor
    assert.equal((await chamar('PATCH', `/empresas/${e1}`, { token: gestor, corpo: { nome: 'Alfa Dois' } })).status, 403);
    assert.equal((await chamar('POST', '/eu/reautenticar', { token: gestor, corpo: { senha: SENHA } })).status, 200);
    assert.equal((await chamar('PATCH', `/empresas/${e1}`, { token: gestor, corpo: { nome: 'Alfa Dois' } })).status, 200);
    const hist = (await chamar('GET', `/empresas/${e1}/historico`, { token: gestor })).corpo;
    const ev = hist.find((e) => e.entidade === 'empresa' && e.acao === 'editada');
    assert.equal(ev.usuarioEmail, 'kai@teste.invalid');
    assert.equal(ev.usuarioNome, 'Kaique');
    assert.equal(ev.papel, 'gestor');
    const criado = hist.find((e) => e.entidade === 'membro' && e.acao === 'senha_criada');
    assert.equal(criado.usuarioEmail, 'kai@teste.invalid');
    // nenhum evento guarda senha ou token
    assert.ok(!JSON.stringify(hist).match(/tk_|a1_|senha-forte|senhaHash/));
  });

  test(`TASK-008: o código do convite sai uma vez só, reemitir invalida o anterior e nada vaza (${modo})`, async (t) => {
    const { acesso, ativar, chamar, e1, su, mailer } = await preparar(modo, t);
    const gestor = await ativar(WS1, e1, 'lia@teste.invalid', 'Lia', 'gestor');
    const equipe = await ativar(WS1, e1, 'maz@teste.invalid', 'Maz', 'equipe');
    const novo = await chamar('POST', `/empresas/${e1}/membros`, { token: gestor, corpo: { email: 'nel@teste.invalid', nome: 'Nel', papel: 'equipe' } });
    assert.equal(novo.status, 201);
    assert.match(novo.corpo.codigoConvite, /^tk_/);
    assert.ok(novo.corpo.codigoExpiraEm);
    // listagem, histórico e leitura do próprio membro nunca trazem o código
    const lista = await chamar('GET', `/empresas/${e1}/membros`, { token: gestor });
    assert.ok(!JSON.stringify(lista.corpo).includes(novo.corpo.codigoConvite));
    assert.ok(!JSON.stringify((await chamar('GET', `/empresas/${e1}/historico`, { token: gestor })).corpo).match(/tk_|codigo/i));
    // reemitir invalida o anterior; só o novo vale
    const re = await chamar('POST', `/empresas/${e1}/membros/${novo.corpo.id}/convite`, { token: gestor });
    assert.equal(re.status, 200);
    assert.notEqual(re.corpo.codigoConvite, novo.corpo.codigoConvite);
    const velho = await acesso('definir-senha', { workspace_id: WS1, email: 'nel@teste.invalid', token: novo.corpo.codigoConvite, senha: SENHA, nome: 'Nel' });
    assert.equal(velho.status, 400, 'o código anterior deixou de valer');
    const bom = await acesso('definir-senha', { workspace_id: WS1, email: 'nel@teste.invalid', token: re.corpo.codigoConvite, senha: SENHA, nome: 'Nel' });
    assert.equal(bom.status, 200, JSON.stringify(bom.corpo));
    assert.equal((await acesso('entrar', { workspace_id: WS1, email: 'nel@teste.invalid', senha: SENHA })).status, 200);
    // o histórico registra a reemissão sem o código; o Mailer de teste recebeu o mesmo código
    const hist = (await chamar('GET', `/empresas/${e1}/historico`, { token: gestor })).corpo;
    assert.ok(hist.some((e) => e.acao === 'convite_reemitido' && e.usuarioEmail === 'lia@teste.invalid'));
    assert.ok(mailer.entregas.some((e) => e.token === re.corpo.codigoConvite));
    // equipe não recebe código; gestor não reemite para adm; membro inexistente e desativado
    assert.equal((await chamar('POST', `/empresas/${e1}/membros/${novo.corpo.id}/convite`, { token: equipe })).status, 403);
    const adm = (await chamar('POST', `/empresas/${e1}/membros`, { ...su, corpo: { email: 'ola@teste.invalid', nome: 'Ola', papel: 'adm' } })).corpo;
    assert.equal((await chamar('POST', `/empresas/${e1}/membros/${adm.id}/convite`, { token: gestor })).status, 403);
    assert.equal((await chamar('POST', `/empresas/${e1}/membros/nao-existe/convite`, { token: gestor })).status, 404);
    await chamar('PATCH', `/empresas/${e1}/membros/${novo.corpo.id}`, { token: gestor, corpo: { ativo: false } });
    assert.equal((await chamar('POST', `/empresas/${e1}/membros/${novo.corpo.id}/convite`, { token: gestor })).status, 409);
  });

  test(`TASK-008: PUT /empresas/ID/nicochat vincula, recusa duplicado, valida e registra o autor (${modo})`, async (t) => {
    const { acesso, ativar, chamar, e1, e2, su, store } = await preparar(modo, t);
    const gestor = await ativar(WS1, e1, 'pia@teste.invalid', 'Pia', 'gestor');
    assert.deepEqual((await chamar('GET', `/empresas/${e1}/nicochat`, su)).corpo, { workspace_id: WS1 });
    // só adm: gestor, equipe do painel e sessão do iFrame ficam de fora; cliente (chave do painel) também não
    assert.equal((await chamar('PUT', `/empresas/${e1}/nicochat`, { token: gestor, corpo: { workspace_id: '1' } })).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e1}/nicochat`, { token: gestor })).status, 403);
    assert.equal((await chamar('PUT', `/empresas/${e1}/nicochat`, { corpo: { workspace_id: '1' } })).status, 401);
    // validação
    for (const ruim of ['com espaco', 'a/b', 'x'.repeat(65), { a: 1 }]) {
      assert.equal((await chamar('PUT', `/empresas/${e1}/nicochat`, { ...su, corpo: { workspace_id: ruim } })).status, 400, JSON.stringify(ruim));
    }
    // vincula (número vira texto), duplicado dá 409, empresa inexistente dá 404
    const ok = await chamar('PUT', `/empresas/${e1}/nicochat`, { ...su, corpo: { workspace_id: 119255 } });
    assert.deepEqual([ok.status, ok.corpo], [200, { workspace_id: '119255' }]);
    assert.equal(await store.workspaceIdPorNicochat('119255'), e1);
    assert.equal((await chamar('PUT', `/empresas/${e2}/nicochat`, { ...su, corpo: { workspace_id: '119255' } })).status, 409);
    assert.equal((await chamar('PUT', `/empresas/nao-existe/nicochat`, { ...su, corpo: { workspace_id: '7' } })).status, 404);
    // o novo vínculo já vale para o login; o antigo deixa de valer
    assert.equal((await acesso('contexto', { workspace_id: '119255', email: 'pia@teste.invalid' })).corpo.estado, 'ativo');
    assert.equal((await acesso('contexto', { workspace_id: WS1, email: 'pia@teste.invalid' })).corpo.estado, 'sem_acesso');
    // vazio ou nulo desvincula
    assert.deepEqual((await chamar('PUT', `/empresas/${e1}/nicochat`, { ...su, corpo: { workspace_id: null } })).corpo, { workspace_id: null });
    assert.equal(await store.workspaceIdPorNicochat('119255'), null);
    // histórico com o ator (chave de integração) e sem segredo
    await chamar('PUT', `/empresas/${e1}/nicochat`, { ...su, corpo: { workspace_id: WS1 } });
    const hist = (await chamar('GET', `/empresas/${e1}/historico`, su)).corpo;
    const ev = hist.filter((e) => e.acao === 'nicochat_vinculado');
    assert.equal(ev.length, 3);
    assert.deepEqual(ev[0].depois, { workspace_id: WS1 });
  });
}

test('Mailer nulo é o padrão: esqueci responde igual e nada é entregue', async (t) => {
  const { chamar, store, e1 } = await (async () => {
    const plat = plataformaWeb();
    const store = criarRepositorioMemoria({ plat });
    const ctx = criarContexto({ store, plat, tokens: { integracao: 'ti' } });
    const chamar = async (metodo, caminho, corpo) => {
      const r = await tratar({ metodo, url: caminho, ip: '1.1.1.1', corpo: new TextEncoder().encode(JSON.stringify(corpo || {})), headers: { authorization: 'Bearer ti' } }, ctx);
      return r;
    };
    const e1 = (await chamar('POST', '/empresas', { nome: 'Alfa' })).corpo.id;
    await store.empresaNicochatDefinir(e1, WS1);
    return { chamar, store, e1 };
  })();
  void t;
  await chamar('POST', `/empresas/${e1}/membros`, { email: 'lia@teste.invalid', nome: 'Lia', papel: 'equipe' });
  const r = await chamar('POST', '/api/acesso/esqueci', { workspace_id: WS1, email: 'lia@teste.invalid' });
  assert.deepEqual([r.status, r.corpo], [200, { ok: true }]);
  assert.deepEqual(Object.keys(mailerNulo()).sort(), ['enviarAcesso', 'nome']);
  assert.equal(await mailerNulo().enviarAcesso({ token: 'tk_x' }), undefined);
  void store;
});

test('frame-ancestors lê CHATFLOW_FRAME_ANCESTORS, nunca usa X-Frame-Options e recusa fontes malformadas', () => {
  assert.deepEqual(fontesDeFrame('https://a.exemplo.invalid https://*.b.exemplo.invalid, https://c.exemplo.invalid:8443'),
    ['https://a.exemplo.invalid', 'https://*.b.exemplo.invalid', 'https://c.exemplo.invalid:8443']);
  assert.deepEqual(fontesDeFrame("http://inseguro.invalid; script-src * https://x.invalid/caminho *"), []);
  assert.equal(cabecalhosPagina({ frameAncestors: fontesDeFrame('https://a.exemplo.invalid') })['Content-Security-Policy'], 'frame-ancestors https://a.exemplo.invalid');
  assert.equal(cabecalhosPagina({ frameAncestors: [] })['Content-Security-Policy'], "frame-ancestors 'self'", 'sem a variável, só o próprio site');
  const h = cabecalhosPagina({ frameAncestors: ['https://a.exemplo.invalid'] });
  assert.ok(!Object.keys(h).some((k) => k.toLowerCase() === 'x-frame-options'));
});

test('o servidor Node envia frame-ancestors na página do painel e nunca X-Frame-Options', async (t) => {
  const http = require('node:http');
  const { criarServidor } = require('../src/node/servidor');
  const store = criarRepositorioMemoria({ plat: plataformaWeb() });
  const servidor = criarServidor(store, { integracao: 'ti' }, { frameAncestors: 'https://painel.exemplo.invalid' });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => servidor.close(r)));
  const { port } = servidor.address();
  const h = await new Promise((resolve, reject) => http.get({ port, path: '/app/' }, (res) => { res.resume(); resolve(res.headers); }).on('error', reject));
  assert.equal(h['content-security-policy'], 'frame-ancestors https://painel.exemplo.invalid');
  assert.equal(h['x-frame-options'], undefined);
});
