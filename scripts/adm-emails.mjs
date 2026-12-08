// Cadastra em adm_emails (Postgres) os e-mails ADM lidos de CHATFLOW_ADM_EMAILS (separados por vírgula) NO MOMENTO da
// execução. Os e-mails não ficam em arquivo, código, argumento, log, saída nem teste: o script só imprime contagens.
//
//   CHATFLOW_POSTGRES_URL=... CHATFLOW_ADM_EMAILS=a@x.com,b@y.com node scripts/adm-emails.mjs [--gravar]
//
// Dry-run por padrão: faz as inserções numa transação e a desfaz. Só grava com --gravar. Idempotente (ON CONFLICT DO NOTHING).
import { pathToFileURL } from 'node:url';
import { emailValido, normalizarEmail } from '../src/usuarios.js';

class DryRun extends Error {}

// Devolve só contagens. Nunca devolve nem registra um endereço.
export async function cadastrarAdmEmails({ executor, lista, gravar = false }) {
  const bruto = String(lista ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  const normalizados = bruto.map(normalizarEmail);
  const validos = [...new Set(normalizados.filter(emailValido))];
  const relatorio = { modo: gravar ? 'gravado' : 'dry-run', recebidos: bruto.length, invalidos: normalizados.filter((e) => !emailValido(e)).length,
    duplicados: normalizados.filter(emailValido).length - validos.length, novos: 0, jaExistiam: 0 };
  if (!validos.length) return relatorio;
  try {
    await executor.transaction(async (cx) => {
      for (const email of validos) {
        const r = await cx.query('INSERT INTO adm_emails (email) VALUES ($1) ON CONFLICT DO NOTHING', [email]);
        if (r.rowCount) relatorio.novos++; else relatorio.jaExistiam++;
      }
      if (!gravar) throw new DryRun();
    });
  } catch (erro) {
    if (erro instanceof DryRun) return relatorio;
    // Mensagens do banco podem citar o valor da linha: não repassa o texto, só o código.
    throw new Error(`falha ao gravar em adm_emails${erro?.code ? ` (código ${erro.code})` : ''}`);
  }
  return relatorio;
}

export async function executar({ argv = [], env = process.env, executor, log = console.log } = {}) {
  if (argv.some((a) => a !== '--gravar')) throw new Error('uso: CHATFLOW_ADM_EMAILS=... node scripts/adm-emails.mjs [--gravar] (o banco vem de CHATFLOW_POSTGRES_URL)');
  if (!env.CHATFLOW_ADM_EMAILS || !env.CHATFLOW_ADM_EMAILS.trim()) throw new Error('CHATFLOW_ADM_EMAILS não está definida');
  let proprio = false;
  if (!executor) {
    const { criarExecutorPg } = await import('../src/postgres/driver-pg.js');
    executor = await criarExecutorPg({ url: env.CHATFLOW_POSTGRES_URL, max: 1 });
    proprio = true;
  }
  try {
    const r = await cadastrarAdmEmails({ executor, lista: env.CHATFLOW_ADM_EMAILS, gravar: argv.includes('--gravar') });
    log(`modo: ${r.modo}${r.modo === 'dry-run' ? ' (nada foi gravado; use --gravar)' : ''}`);
    log(`recebidos: ${r.recebidos}; inválidos: ${r.invalidos}; repetidos: ${r.duplicados}; novos: ${r.novos}; já existiam: ${r.jaExistiam}`);
    return r;
  } finally {
    if (proprio) await executor.fechar();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  executar({ argv: process.argv.slice(2) }).catch((erro) => {
    console.error(`adm-emails FALHOU: ${erro.message}`);
    process.exitCode = 1;
  });
}
