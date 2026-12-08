// Teste diferencial do acesso pelo iFrame (TASK-007): o mesmo roteiro contra o servidor JS e o binário Rust.
// Compara status, corpo e cabeçalhos de segurança. O token de convite só existe no Mailer (que não envia nada), então o roteiro
// cobre tudo o que é observável por HTTP; o fluxo completo com token é testado em tests/acesso-api.test.js e nos testes Rust.
// Uso: node tests/diferencial-acesso.js (precisa de cargo build --release -p one-node em rust/).
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const RUST = process.env.CHATFLOW_RUST || path.join(RAIZ, 'rust', 'target', 'release', process.platform === 'win32' ? 'one-node.exe' : 'one-node');
const SENHA = 'senha-forte-123';
const campos = ['nome', 'descricao', 'personalidade', 'habilidades', 'produtos', 'restricoes'];
const empresa = (id, nome, ws) => ({ id, nome, nicochatWorkspaceId: ws, ambientes: [{ nome: 'salao', mesas: [{ id: 'S1', capacidade: 4, reservavel: true }] }],
  agente: { ...Object.fromEntries(campos.map((c) => [c, ''])), nome: 'Agente ' + nome, editavelPor: Object.fromEntries(campos.map((c) => [c, ['cliente', 'integracao']])) } });
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'dif-acesso-'));
const semente = path.join(pasta, 'semente.json');
fs.writeFileSync(semente, JSON.stringify([empresa('e1', 'Alfa', 'ws-1'), empresa('e2', 'Beta', 'ws-2')]));

const livre = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
async function subir(cmd) {
  const porta = await livre();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(porta), CHATFLOW_TOKEN_CLIENTE: 'tcl', CHATFLOW_TOKEN_INTEGRACAO: 'ti', CHATFLOW_ADMIN_SENHA: 'admin-env',
    CHATFLOW_SEMENTE_ARQUIVO: semente, CHATFLOW_CONFIAR_PROXY: '1', CHATFLOW_FRAME_ANCESTORS: 'https://painel.exemplo.invalid http://ruim.invalid' };
  const f = spawn(cmd[0], cmd.slice(1), { env, cwd: RAIZ, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${porta}/saude`)).status === 200) break; } catch { /* subindo */ } await new Promise((r) => setTimeout(r, 25)); }
  return { base: `http://127.0.0.1:${porta}`, parar: () => f.kill() };
}
const norm = (v) => JSON.parse(JSON.stringify(v)
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<t>')
  .replace(/"boot":"[^"]*"/g, '"boot":"<b>"')
  .replace(/(tk|a1)_[A-Za-z0-9_-]+/g, '$1_<x>'));

async function roteiro(base) {
  const t = [];
  let n = 0;
  const chamar = async (rotulo, metodo, caminho, { token, corpo, headers } = {}) => {
    const r = await fetch(base + caminho, { method: metodo, headers: { 'x-forwarded-for': `10.1.${Math.floor(++n / 250)}.${n % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}), ...(headers || {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    let j = null; try { j = await r.json(); } catch { /* sem corpo */ }
    t.push([rotulo, r.status, norm(j), r.headers.get('retry-after') ? 'retry' : '']);
    return { status: r.status, corpo: j };
  };
  const su = { token: 'ti' };
  const ac = (rotulo, rota, corpo) => chamar(rotulo, 'POST', `/api/acesso/${rota}`, { corpo });
  const pagina = await fetch(base + '/app/');
  t.push(['página csp', pagina.status, pagina.headers.get('content-security-policy'), pagina.headers.get('x-frame-options')]);
  await chamar('contexto ws inexistente', 'POST', '/api/acesso/contexto', { corpo: { workspace_id: 'nada', email: 'a@t.invalid' } });
  await ac('contexto sem membro', 'contexto', { workspace_id: 'ws-1', email: 'a@t.invalid' });
  await ac('contexto e-mail ruim', 'contexto', { workspace_id: 'ws-1', email: 'ruim' });
  await ac('contexto vazio', 'contexto', {});
  const ana = (await chamar('criar ana', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'Ana@T.invalid', nome: 'Ana', papel: 'equipe' } })).corpo;
  await chamar('criar ana de novo', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'ana@t.invalid', nome: 'Ana', papel: 'equipe' } });
  await chamar('criar e-mail inválido', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'x', nome: 'Z', papel: 'equipe' } });
  await chamar('criar sem nome', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'z@t.invalid', nome: ' ', papel: 'equipe' } });
  await chamar('criar papel inválido', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'z@t.invalid', nome: 'Z', papel: 'dono' } });
  await chamar('criar em empresa inexistente', 'POST', '/workspaces/nada/membros', { ...su, corpo: { email: 'z@t.invalid', nome: 'Z' } });
  await chamar('criar papel antigo', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'g@t.invalid', nome: 'G', papel: 'admin' } });
  await chamar('criar sem credencial', 'POST', '/workspaces/ws-1/membros', { corpo: { email: 'z@t.invalid', nome: 'Z' } });
  await chamar('criar com equipe do env', 'POST', '/workspaces/ws-1/membros', { token: 'tcl', corpo: { email: 'c@t.invalid', nome: 'C', papel: 'adm' } });
  await ac('contexto convidado', 'contexto', { workspace_id: 'ws-1', email: 'ANA@t.invalid' });
  await ac('contexto convidado em outro workspace', 'contexto', { workspace_id: 'ws-2', email: 'ana@t.invalid' });
  await ac('entrar sem senha definida', 'entrar', { workspace_id: 'ws-1', email: 'ana@t.invalid', senha: SENHA });
  await ac('entrar inexistente', 'entrar', { workspace_id: 'ws-1', email: 'nunca@t.invalid', senha: SENHA });
  await ac('esqueci existe', 'esqueci', { workspace_id: 'ws-1', email: 'ana@t.invalid' });
  await ac('esqueci não existe', 'esqueci', { workspace_id: 'ws-1', email: 'nunca@t.invalid' });
  await ac('esqueci ws inexistente', 'esqueci', { workspace_id: 'nada', email: 'ana@t.invalid' });
  await ac('definir token falso', 'definir-senha', { workspace_id: 'ws-1', email: 'ana@t.invalid', token: 'tk_falso', senha: SENHA, nome: 'Ana' });
  await ac('definir senha curta', 'definir-senha', { workspace_id: 'ws-1', email: 'ana@t.invalid', token: 'tk_falso', senha: 'curta', nome: 'Ana' });
  await ac('definir sem nome', 'definir-senha', { workspace_id: 'ws-1', email: 'ana@t.invalid', token: 'tk_falso', senha: SENHA });
  await chamar('rota acesso inexistente', 'POST', '/api/acesso/nada', { corpo: {} });
  await chamar('acesso GET', 'GET', '/api/acesso/contexto');
  await chamar('nome sem sessão', 'PATCH', '/api/acesso/nome', { corpo: { nome: 'X' } });
  await chamar('nome com token do env', 'PATCH', '/api/acesso/nome', { ...su, corpo: { nome: 'X' } });
  await chamar('cookie sem cabeçalho', 'GET', '/eu', { headers: { cookie: 'k1_acesso=a1_falso' } });
  await chamar('cookie com cabeçalho', 'GET', '/eu', { headers: { cookie: 'k1_acesso=a1_falso', 'x-chatflow-acesso': '1' } });
  await chamar('lista', 'GET', '/workspaces/ws-1/membros', su);
  await chamar('patch nome', 'PATCH', `/workspaces/ws-1/membros/${ana.id}`, { ...su, corpo: { nome: 'Ana B', papel: 'gestor' } });
  await chamar('patch inválido', 'PATCH', `/workspaces/ws-1/membros/${ana.id}`, { ...su, corpo: { ativo: 'sim' } });
  await chamar('patch papel inválido', 'PATCH', `/workspaces/ws-1/membros/${ana.id}`, { ...su, corpo: { papel: 'dono' } });
  await chamar('patch membro de outra empresa', 'PATCH', `/workspaces/ws-2/membros/${ana.id}`, { ...su, corpo: { nome: 'x' } });
  await chamar('desativar', 'PATCH', `/workspaces/ws-1/membros/${ana.id}`, { ...su, corpo: { ativo: false } });
  await ac('contexto inativo', 'contexto', { workspace_id: 'ws-1', email: 'ana@t.invalid' });
  await chamar('reativar', 'PATCH', `/workspaces/ws-1/membros/${ana.id}`, { ...su, corpo: { ativo: true } });
  await chamar('histórico', 'GET', '/empresas/e1/historico', su);
  await chamar('criar bia', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'bia@t.invalid', nome: 'Bia', papel: 'equipe' } });
  for (let i = 0; i < 7; i++) await ac('tentativa ' + i, 'entrar', { workspace_id: 'ws-1', email: 'bia@t.invalid', senha: 'errada-' + i });
  // TASK-008: código do convite uma vez, reemissão, fluxo completo e vínculo com o NicoChat
  const cris = (await chamar('criar cris com código', 'POST', '/workspaces/ws-1/membros', { ...su, corpo: { email: 'cris@t.invalid', nome: 'Cris', papel: 'gestor' } })).corpo;
  const cod1 = cris.codigoConvite;
  await chamar('lista sem código', 'GET', '/workspaces/ws-1/membros', su);
  const re = (await chamar('reemitir convite', 'POST', `/workspaces/ws-1/membros/${cris.id}/convite`, su)).corpo;
  await chamar('reemitir de membro inexistente', 'POST', '/workspaces/ws-1/membros/nada/convite', su);
  await chamar('reemitir sem credencial', 'POST', `/workspaces/ws-1/membros/${cris.id}/convite`, {});
  await ac('definir com código velho', 'definir-senha', { workspace_id: 'ws-1', email: 'cris@t.invalid', token: cod1, senha: SENHA, nome: 'Cris' });
  await ac('definir com código novo', 'definir-senha', { workspace_id: 'ws-1', email: 'cris@t.invalid', token: re.codigoConvite, senha: SENHA, nome: 'Cris' });
  await ac('definir de novo (uso único)', 'definir-senha', { workspace_id: 'ws-1', email: 'cris@t.invalid', token: re.codigoConvite, senha: SENHA, nome: 'Cris' });
  const sessao = (await ac('entrar cris', 'entrar', { workspace_id: 'ws-1', email: 'cris@t.invalid', senha: SENHA })).corpo;
  const cr = { token: sessao.token };
  await chamar('gestor cria membro com código', 'POST', '/workspaces/ws-1/membros', { ...cr, corpo: { email: 'duda@t.invalid', nome: 'Duda', papel: 'equipe' } });
  await chamar('gestor reemite para adm', 'POST', `/workspaces/ws-1/membros/${cris.id}/convite`, cr);
  // TASK-009: workspace com várias empresas, empresas permitidas e criação pelo ADM
  await chamar('workspaces lista', 'GET', '/workspaces', su);
  await chamar('workspaces lista gestor', 'GET', '/workspaces', cr);
  await chamar('workspace id inválido', 'POST', '/workspaces', { ...su, corpo: { id: 'com espaco', nome: 'X' } });
  await chamar('workspace sem nome', 'POST', '/workspaces', { ...su, corpo: { id: 'w9', nome: ' ' } });
  await chamar('workspace gestor cria', 'POST', '/workspaces', { ...cr, corpo: { id: 'w9', nome: 'W' } });
  await chamar('workspace cliente cria', 'POST', '/workspaces', { token: 'tcl', corpo: { id: 'w9', nome: 'W' } });
  await chamar('workspace cria', 'POST', '/workspaces', { ...su, corpo: { id: 119255, nome: 'Unnica Flow' } });
  await chamar('workspace repetido', 'POST', '/workspaces', { ...su, corpo: { id: '119255', nome: 'Outro' } });
  await chamar('workspace renomeia', 'PATCH', '/workspaces/119255', { ...su, corpo: { nome: 'Unnica' } });
  await chamar('workspace renomeia vazio', 'PATCH', '/workspaces/119255', { ...su, corpo: { nome: '' } });
  await chamar('workspace renomeia inexistente', 'PATCH', '/workspaces/nada', { ...su, corpo: { nome: 'X' } });
  const fa = (await chamar('empresa no workspace', 'POST', '/workspaces/119255/empresas', { ...su, corpo: { nome: 'Filial A' } })).corpo;
  const fb = (await chamar('empresa por /empresas', 'POST', '/empresas', { ...su, corpo: { nome: 'Filial B', workspace_id: 119255 } })).corpo;
  await chamar('empresa em workspace inexistente', 'POST', '/workspaces/nada/empresas', { ...su, corpo: { nome: 'Z' } });
  await chamar('empresa com workspace inexistente', 'POST', '/empresas', { ...su, corpo: { nome: 'Z', workspace_id: 'nada' } });
  await chamar('empresa gestor cria', 'POST', '/workspaces/ws-1/empresas', { ...cr, corpo: { nome: 'Nova' } });
  await chamar('workspace não remove com empresas', 'DELETE', '/workspaces/119255', su);
  await chamar('empresas lista com workspace', 'GET', '/empresas', su);
  const mw = (await chamar('membro com empresas', 'POST', '/workspaces/119255/membros', { ...su, corpo: { email: 'eli@t.invalid', nome: 'Eli', papel: 'gestor', empresas: [fa.id] } })).corpo;
  await chamar('membro com empresa de outro workspace', 'POST', '/workspaces/119255/membros', { ...su, corpo: { email: 'fim@t.invalid', nome: 'Fim', papel: 'equipe', empresas: ['e1'] } });
  await chamar('membro empresas inválido', 'POST', '/workspaces/119255/membros', { ...su, corpo: { email: 'fim@t.invalid', nome: 'Fim', papel: 'equipe', empresas: 'x' } });
  await chamar('membro adm ignora empresas', 'POST', '/workspaces/119255/membros', { ...su, corpo: { email: 'adm9@t.invalid', nome: 'Adm', papel: 'adm', empresas: [fa.id] } });
  await ac('definir membro do workspace', 'definir-senha', { workspace_id: '119255', email: 'eli@t.invalid', token: mw.codigoConvite, senha: SENHA, nome: 'Eli' });
  const eli = (await ac('entrar membro do workspace', 'entrar', { workspace_id: '119255', email: 'eli@t.invalid', senha: SENHA })).corpo;
  const el = { token: eli.token };
  await chamar('empresas do membro', 'GET', '/empresas', el);
  await chamar('empresa liberada', 'GET', `/empresas/${fa.id}/agente`, el);
  await chamar('empresa não liberada', 'GET', `/empresas/${fb.id}/agente`, el);
  await chamar('membros vistos pelo gestor', 'GET', '/workspaces/119255/membros', el);
  await chamar('gestor concede além do que tem', 'POST', '/workspaces/119255/membros', { ...el, corpo: { email: 'zed@t.invalid', nome: 'Zed', papel: 'equipe', empresas: [fa.id, fb.id] } });
  await chamar('gestor concede o que tem', 'POST', '/workspaces/119255/membros', { ...el, corpo: { email: 'zed@t.invalid', nome: 'Zed', papel: 'equipe', empresas: [fa.id] } });
  await chamar('gestor em outro workspace', 'GET', '/workspaces/ws-1/membros', el);
  await chamar('workspace inexistente gestor', 'GET', '/workspaces/nada/membros', el);
  await chamar('workspace inexistente adm', 'GET', '/workspaces/nada/membros', su);
  await chamar('troca empresas do membro', 'PATCH', `/workspaces/119255/membros/${mw.id}`, { ...su, corpo: { empresas: [fa.id, fb.id] } });
  await chamar('empresas do membro depois', 'GET', '/empresas', el);
  await chamar('troca empresas inválido', 'PATCH', `/workspaces/119255/membros/${mw.id}`, { ...su, corpo: { empresas: [1] } });
  await chamar('histórico da filial', 'GET', `/empresas/${fa.id}/historico`, su);
  await chamar('vínculo antigo removido', 'PUT', '/empresas/e1/nicochat', { ...su, corpo: { workspace_id: 'x' } });
  await chamar('remover', 'DELETE', `/workspaces/ws-1/membros/${ana.id}`, su);
  await chamar('remover de novo', 'DELETE', `/workspaces/ws-1/membros/${ana.id}`, su);
  await ac('contexto removido', 'contexto', { workspace_id: 'ws-1', email: 'ana@t.invalid' });
  await chamar('histórico final', 'GET', '/empresas/e1/historico', su);
  return t;
}

(async () => {
  const js = await subir(['node', 'src/server.js']);
  const rs = await subir([RUST]);
  let a, b;
  try { a = await roteiro(js.base); b = await roteiro(rs.base); } finally { js.parar(); rs.parar(); fs.rmSync(pasta, { recursive: true, force: true }); }
  if (process.env.DIF_VER) for (const l of b) console.log(JSON.stringify(l).slice(0, 150));
  let dif = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = JSON.stringify(a[i]), y = JSON.stringify(b[i]);
    if (x !== y) { dif++; console.log('DIFERENÇA', i, '\n  JS  :', x, '\n  Rust:', y); }
  }
  console.log(`${a.length} chamadas comparadas, ${dif} diferença(s).`);
  process.exit(dif ? 1 : 0);
})();
