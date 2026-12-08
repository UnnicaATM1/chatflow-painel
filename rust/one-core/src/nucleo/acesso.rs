//! Acesso pelo iFrame do NicoChat (espelha `src/rotas-acesso.js`, contrato em `docs/contrato-acesso.md`).
//!
//! Públicas: `POST /api/acesso/contexto|entrar|definir-senha|esqueci`. Autenticadas: `PATCH /api/acesso/nome` e a gestão
//! de membros em `/empresas/:id/membros`. `sem_acesso` é uma resposta só; token e senha nunca vão para log.

use super::*;
use crate::mailer::EntregaAcesso;
use crate::util::slice16;
use one_store::Membro;
use one_store::SessaoAcesso;

pub(super) const SESSAO_ACESSO_MS: i64 = 12 * 60 * 60 * 1000;
const CONVITE_MS: i64 = 72 * 60 * 60 * 1000;
const REDEFINICAO_MS: i64 = 60 * 60 * 1000;
const TENTATIVAS_MAX: u32 = 5;
const BLOQUEIO_MS: i64 = 15 * 60 * 1000;
pub(super) const PREFIXO_SESSAO_ACESSO: &str = "a1_";
pub(super) const COOKIE_ACESSO: &str = "k1_acesso";
const LINK_INVALIDO: &str = "link inválido ou expirado";

pub(super) fn cookie_de_sessao(token: &str, max_age_s: i64) -> String {
    format!("{COOKIE_ACESSO}={token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age={max_age_s}")
}

/// `String(v ?? '')` do JavaScript.
fn txt(v: Option<&Json>) -> String {
    match v {
        None | Some(Json::Null) => String::new(),
        o => js_string(o),
    }
}

/// `typeof v === 'string' && v.length <= max ? v.trim() : ''`.
fn texto_curto(v: Option<&Json>, max: usize) -> String {
    match v {
        Some(Json::String(s)) if s.encode_utf16().count() <= max => s.trim().to_string(),
        _ => String::new(),
    }
}

fn com_cabecalho(mut r: Resp, k: &str, v: String) -> Resp {
    r.headers.push((k.into(), v));
    r
}

struct Ident {
    ws: String,
    email: String,
    valido: bool,
    empresa: Option<String>,
}

async fn identificar<R: Repositorio>(ctx: &Contexto<R>, b: &Json) -> Ident {
    let ws = texto_curto(Some(&Json::from(txt(b.get("workspace_id")))), 100);
    let email = normalizar_email(&txt(b.get("email")));
    let valido = !ws.is_empty() && crate::usuarios::email_valido(&email);
    let empresa = if valido {
        ctx.repo.workspace_id_por_nicochat(&ws).await
    } else {
        None
    };
    Ident {
        ws,
        email,
        valido,
        empresa,
    }
}

/// `(estado, membro, adm sem cadastro)`; estado é `sem_acesso`, `convidado` ou `ativo`.
async fn situacao<R: Repositorio>(ctx: &Contexto<R>, id: &Ident) -> (&'static str, Option<Membro>) {
    let Some(emp) = &id.empresa else {
        return ("sem_acesso", None);
    };
    if let Some(m) = ctx.repo.membro_por_email(emp, &id.email).await {
        return if m.ativo {
            (if m.tem_senha() { "ativo" } else { "convidado" }, Some(m))
        } else {
            ("sem_acesso", None)
        };
    }
    if ctx.repo.adm_email_existe(&id.email).await {
        ("convidado", None)
    } else {
        ("sem_acesso", None)
    }
}

/// Emite o token, entrega ao Mailer e devolve `(token, expira_em, tipo)`.
async fn emitir_token<R: Repositorio>(
    ctx: &Contexto<R>,
    ws: &str,
    email: &str,
    empresa: &str,
    m: &Membro,
) -> (String, String, &'static str) {
    let tipo = if m.tem_senha() {
        "redefinicao"
    } else {
        "convite"
    };
    let agora = ctx.plat.agora_ms();
    let token = format!("tk_{}", URL_SAFE_NO_PAD.encode(ctx.plat.aleatorio(32)));
    let expira = iso_ms(
        agora
            + if tipo == "convite" {
                CONVITE_MS
            } else {
                REDEFINICAO_MS
            },
    );
    ctx.repo.tokens_senha_invalidar(empresa, &m.id).await;
    ctx.repo
        .token_senha_criar(empresa, &m.id, tipo, &sha256_hex(&token), &expira)
        .await;
    ctx.mailer.enviar_acesso(EntregaAcesso {
        para: email.to_string(),
        nome: m.nome.clone(),
        workspace_id: ws.to_string(),
        tipo: tipo.into(),
        token: token.clone(),
        expira_em: expira.clone(),
    });
    (token, expira, tipo)
}

async fn falha_de_login<R: Repositorio>(ctx: &Contexto<R>, empresa: Option<&str>, email: &str) {
    let Some(e) = empresa else { return };
    let agora = ctx.plat.agora_ms();
    let n = match ctx.repo.tentativas_login_obter(e, email).await {
        Some((n, ate)) if ate > agora => n,
        _ => 0,
    } + 1;
    ctx.repo
        .tentativas_login_registrar(e, email, n, agora + BLOQUEIO_MS)
        .await;
}

pub(super) async fn publicas<R: Repositorio>(
    ctx: &Contexto<R>,
    req: &mut Req,
    cors: &[(String, String)],
    caminho: &str,
) -> Res<Option<Resp>> {
    let Some(rota) = caminho.strip_prefix("/api/acesso/") else {
        return Ok(None);
    };
    if req.metodo != "POST" || !["contexto", "entrar", "definir-senha", "esqueci"].contains(&rota) {
        return Ok(None);
    }
    let repo = &ctx.repo;
    let b = ler_corpo(req, LIMITE_CORPO).await?;
    let id = identificar(ctx, &b).await;
    let agora = ctx.plat.agora_ms();
    let (r1, r2) = {
        let mut l = ctx.login.lock().unwrap_or_else(|e| e.into_inner());
        (
            l.contar(
                &format!("acesso-ip:{}", ip_de(&ctx.cfg, req)),
                agora,
                ctx.cfg.limite_login,
            ),
            l.contar(
                &format!("acesso:{}:{}", id.ws, id.email),
                agora,
                ctx.cfg.limite_login,
            ),
        )
    };
    if let Err(retry) = r1.and(r2) {
        let r = resp(
            429,
            json!({ "erro": "muitas tentativas; tente novamente em instantes" }),
            cors,
        );
        return Ok(Some(com_cabecalho(r, "Retry-After", retry.to_string())));
    }
    let sem_acesso = json!({ "estado": "sem_acesso", "nome": null });

    if rota == "contexto" {
        if !id.valido {
            return Ok(Some(resp(200, sem_acesso, cors)));
        }
        let (estado, m) = situacao(ctx, &id).await;
        let corpo = if estado == "sem_acesso" {
            sem_acesso
        } else {
            json!({ "estado": estado, "nome": m.map(|m| m.nome) })
        };
        return Ok(Some(resp(200, corpo, cors)));
    }

    if rota == "entrar" {
        let m = match (&id.empresa, id.valido) {
            (Some(e), true) => repo.membro_por_email(e, &id.email).await,
            _ => None,
        };
        let t = match &id.empresa {
            Some(e) => repo.tentativas_login_obter(e, &id.email).await,
            None => None,
        };
        if let Some((n, ate)) = t
            && ate > agora
            && n >= TENTATIVAS_MAX
        {
            let r = resp(
                429,
                json!({ "erro": "muitas tentativas; tente novamente em instantes" }),
                cors,
            );
            return Ok(Some(com_cabecalho(
                r,
                "Retry-After",
                ((ate - agora + 999) / 1000).to_string(),
            )));
        }
        let senha = b.get("senha").and_then(Json::as_str).unwrap_or("");
        let apto = m.as_ref().is_some_and(|m| m.ativo && m.tem_senha());
        let ok = match (&m, apto) {
            (Some(m), true) => conferir_senha(
                senha,
                m.salt.as_deref().unwrap_or(""),
                m.iteracoes.unwrap_or(0),
                m.senha_hash.as_deref().unwrap_or(""),
            ),
            _ => {
                // sem membro, gasta o mesmo tempo de derivação para não revelar se o e-mail existe
                let _ = conferir_senha(
                    senha,
                    &"00".repeat(16),
                    crate::usuarios::ITERACOES_PBKDF2,
                    &"0".repeat(64),
                );
                false
            }
        };
        let (Some(m), true, Some(emp)) = (m, apto && ok, id.empresa.clone()) else {
            falha_de_login(ctx, id.empresa.as_deref(), &id.email).await;
            return Ok(Some(resp(
                401,
                json!({ "erro": "e-mail ou senha inválidos" }),
                cors,
            )));
        };
        repo.tentativas_login_limpar(&emp, &id.email).await;
        let papel = if repo.adm_email_existe(&id.email).await {
            "adm".to_string()
        } else {
            m.papel.clone()
        };
        let token = format!(
            "{PREFIXO_SESSAO_ACESSO}{}",
            URL_SAFE_NO_PAD.encode(ctx.plat.aleatorio(32))
        );
        repo.acesso_sessao_criar(
            &sha256_hex(&token),
            SessaoAcesso {
                workspace_id: emp.clone(),
                membro_id: Some(m.id.clone()),
                email: id.email.clone(),
                papel: papel.clone(),
                criada_em: iso_ms(agora),
                expira_em: iso_ms(agora + SESSAO_ACESSO_MS),
                reautenticado_em: None,
            },
        )
        .await;
        repo.membro_login_marcar(&emp, &m.id, &iso_ms(agora)).await;
        let r = resp(
            200,
            json!({ "token": token, "usuario": { "id": m.id, "nome": m.nome, "email": id.email, "papel": papel, "workspaceId": emp, "empresas": [emp] } }),
            cors,
        );
        return Ok(Some(com_cabecalho(
            r,
            "Set-Cookie",
            cookie_de_sessao(&token, SESSAO_ACESSO_MS / 1000),
        )));
    }

    if rota == "definir-senha" {
        if let Some(e) = validar_senha_nova(b.get("senha")) {
            return Ok(Some(resp(400, json!({ "erro": e }), cors)));
        }
        let nome = texto_curto(b.get("nome"), 80);
        if nome.is_empty() {
            return Ok(Some(resp(
                400,
                json!({ "erro": "nome de 1 a 80 caracteres" }),
                cors,
            )));
        }
        let invalido = || Ok(Some(resp(400, json!({ "erro": LINK_INVALIDO }), cors)));
        let token = texto_curto(b.get("token"), 200);
        if token.is_empty() || !id.valido {
            return invalido();
        }
        let consumido = repo
            .token_senha_consumir(&sha256_hex(&token), &iso_ms(agora))
            .await;
        let m = match (&consumido, &id.empresa) {
            (Some(_), Some(e)) => repo.membro_por_email(e, &id.email).await,
            _ => None,
        };
        let (Some(c), Some(m), Some(emp)) = (consumido, m, id.empresa.clone()) else {
            return invalido();
        };
        if !m.ativo || c.workspace_id != emp || c.membro_id != m.id {
            return invalido();
        }
        let senha = b.get("senha").and_then(Json::as_str).unwrap_or("");
        let cred = criar_credencial(senha, ctx.plat.aleatorio(16));
        if !repo
            .membro_senha_definir(&emp, &m.id, cred, Some(nome.clone()))
            .await
        {
            return invalido();
        }
        repo.acesso_sessoes_remover_do_membro(&emp, &m.id).await;
        repo.tentativas_login_limpar(&emp, &id.email).await;
        registrar(
            repo,
            evento(vec![
                ("empresaId", emp.clone().into()),
                ("entidade", "membro".into()),
                ("entidadeId", m.id.clone().into()),
                (
                    "acao",
                    (if c.tipo == "convite" {
                        "senha_criada"
                    } else {
                        "senha_redefinida"
                    })
                    .into(),
                ),
                ("papel", m.papel.clone().into()),
                ("operador", nome.clone().into()),
                ("usuarioId", m.id.clone().into()),
                ("usuarioNome", nome.into()),
                ("usuarioEmail", id.email.clone().into()),
            ]),
        )
        .await;
        return Ok(Some(resp(200, json!({ "ok": true }), cors)));
    }

    // esqueci: resposta sempre igual; o token vai só ao Mailer.
    let (estado, membro) = if id.valido {
        situacao(ctx, &id).await
    } else {
        ("sem_acesso", None)
    };
    if estado != "sem_acesso"
        && let Some(emp) = id.empresa.clone()
    {
        let membro = match membro {
            Some(m) => Some(m),
            None => {
                let nome: String = slice16(id.email.split('@').next().unwrap_or(""), 0, 80);
                match repo.membro_criar(&emp, &id.email, &nome, "adm").await {
                    Ok(m) => Some(m),
                    Err(()) => repo.membro_por_email(&emp, &id.email).await,
                }
            }
        };
        if let Some(m) = membro.filter(|m| m.ativo) {
            emitir_token(ctx, &id.ws, &id.email, &emp, &m).await;
        }
    }
    Ok(Some(resp(200, json!({ "ok": true }), cors)))
}

const MSG_WORKSPACE_INVALIDO: &str =
    "workspace_id: só letras, números, ponto, hífen e sublinhado, sem espaços (até 64)";

fn papel_valido(v: Option<&Json>) -> Option<String> {
    let p = normalizar_papel(v.and_then(Json::as_str).unwrap_or(""));
    PAPEIS_USUARIO.contains(&p).then(|| p.to_string())
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) async fn autenticadas<R: Repositorio>(
    ctx: &Contexto<R>,
    req: &mut Req,
    cors: &[(String, String)],
    partes: &[&str],
    auth: &Auth,
    papel: &str,
    ator: &Ator,
    pode: &(dyn Fn(&str) -> bool + Sync),
) -> Res<Option<Resp>> {
    let repo = &ctx.repo;
    let m = req.metodo.clone();
    let m = m.as_str();
    if partes.len() == 3 && partes[0] == "api" && partes[1] == "acesso" && partes[2] == "nome" {
        if m != "PATCH" {
            return Ok(Some(resp(
                405,
                json!({ "erro": "método não permitido" }),
                cors,
            )));
        }
        let Some(a) = &auth.acesso else {
            return erro(403, "sem permissão");
        };
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        let nome = texto_curto(b.get("nome"), 80);
        if nome.is_empty() {
            return erro(400, "nome de 1 a 80 caracteres");
        }
        return match repo.membro_nome_definir(&a.empresa, &a.membro, &nome).await {
            Some(x) => Ok(Some(resp(200, json!({ "nome": x.nome }), cors))),
            None => erro(404, "membro inexistente"),
        };
    }
    // GET/PUT /empresas/:id/nicochat: vínculo da empresa com o workspace_id do NicoChat. Só adm (como a chave de API)
    // e só por login do painel: quem entrou pelo iFrame não troca o próprio vínculo.
    if partes.len() == 3 && partes[0] == "empresas" && partes[2] == "nicochat" {
        if m != "GET" && m != "PUT" {
            return erro(405, "método não permitido");
        }
        if auth.acesso.is_some() || !pode("api.gerir") {
            return erro(403, "sem permissão");
        }
        let empresa = dec(partes[1])?;
        if repo.empresa_obter(&empresa).await.is_none() {
            return erro(404, "empresa inexistente");
        }
        let atual = repo.empresa_nicochat_obter(&empresa).await;
        if m == "GET" {
            return Ok(Some(resp(200, json!({ "workspace_id": atual }), cors)));
        }
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        let valor: Option<String> = match b.get("workspace_id") {
            None | Some(Json::Null) => None,
            Some(Json::String(s)) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
            Some(Json::Number(n)) => Some(n.to_string()),
            Some(_) => return erro(400, MSG_WORKSPACE_INVALIDO),
        };
        if let Some(v) = &valor
            && !(v.len() <= 64
                && v.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-')))
        {
            return erro(400, MSG_WORKSPACE_INVALIDO);
        }
        match repo
            .empresa_nicochat_definir(&empresa, valor.as_deref())
            .await
        {
            Err("nicochat_em_uso") => {
                return erro(
                    409,
                    "este workspace do NicoChat já está ligado a outra empresa",
                );
            }
            Err(_) => return erro(404, "empresa inexistente"),
            Ok(()) => {}
        }
        if atual != valor {
            let mut v: Vec<(&str, Json)> = vec![
                ("empresaId", empresa.clone().into()),
                ("entidade", "empresa".into()),
                ("entidadeId", empresa.clone().into()),
                ("acao", "nicochat_vinculado".into()),
            ];
            v.extend(ator.pares());
            v.push(("antes", json!({ "workspace_id": atual })));
            v.push(("depois", json!({ "workspace_id": valor })));
            registrar(repo, evento(v)).await;
        }
        return Ok(Some(resp(200, json!({ "workspace_id": valor }), cors)));
    }
    if !(partes.first() == Some(&"empresas") && partes.get(2) == Some(&"membros")) {
        return Ok(None);
    }
    if !pode("membros.gerir") {
        return erro(403, "sem permissão");
    }
    let empresa = dec(partes.get(1).copied().unwrap_or(""))?;
    if repo.empresa_obter(&empresa).await.is_none() {
        return erro(404, "empresa inexistente");
    }
    let adm_sessao = ["adm", "integracao", "cliente"].contains(&papel);
    let pode_nesse = |p: &str| adm_sessao || p != "adm";
    let ev = |id: &str, acao: &str, extra: Vec<(&'static str, Json)>| {
        let mut v: Vec<(&str, Json)> = vec![
            ("empresaId", empresa.clone().into()),
            ("entidade", "membro".into()),
            ("entidadeId", id.to_string().into()),
            ("acao", acao.into()),
        ];
        v.extend(ator.pares());
        v.extend(extra);
        evento(v)
    };

    if partes.len() == 3 && m == "GET" {
        let l: Vec<Json> = repo
            .membro_listar(&empresa)
            .await
            .iter()
            .map(Membro::publico)
            .collect();
        return Ok(Some(resp(200, Json::Array(l), cors)));
    }
    if partes.len() == 3 && m == "POST" {
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        let email = normalizar_email(&txt(b.get("email")));
        let nome = texto_curto(b.get("nome"), 80);
        let papel_n = match b.get("papel") {
            None => papel_valido(Some(&Json::from("equipe"))),
            v => papel_valido(v),
        };
        if !crate::usuarios::email_valido(&email) {
            return erro(400, "e-mail inválido");
        }
        if nome.is_empty() {
            return erro(400, "nome de 1 a 80 caracteres");
        }
        let Some(papel_n) = papel_n else {
            return erro(400, "papel deve ser equipe, gestor ou adm");
        };
        if !pode_nesse(&papel_n) {
            return erro(403, "sem permissão");
        }
        let Ok(novo) = repo.membro_criar(&empresa, &email, &nome, &papel_n).await else {
            return erro(409, "e-mail já cadastrado neste workspace");
        };
        registrar(
            repo,
            ev(
                &novo.id,
                "criado",
                vec![("depois", json!({ "nome": novo.nome, "papel": novo.papel }))],
            ),
        )
        .await;
        // Solução temporária enquanto o Mailer real não existe: o código sai UMA vez, só para quem tem membros.gerir.
        let ws = repo
            .empresa_nicochat_obter(&empresa)
            .await
            .unwrap_or_default();
        let (token, expira, _) = emitir_token(ctx, &ws, &email, &empresa, &novo).await;
        let mut corpo = novo.publico();
        corpo["codigoConvite"] = token.into();
        corpo["codigoExpiraEm"] = expira.into();
        return Ok(Some(resp(201, corpo, cors)));
    }
    if partes.len() == 5 && partes[4] == "convite" && m == "POST" {
        // Reemite o código (o anterior deixa de valer) e o devolve uma única vez.
        let mid = dec(partes[3])?;
        let Some(alvo) = repo.membro_obter(&empresa, &mid).await else {
            return erro(404, "membro inexistente");
        };
        if !pode_nesse(&alvo.papel) {
            return erro(403, "sem permissão");
        }
        if !alvo.ativo {
            return erro(409, "membro desativado");
        }
        let ws = repo
            .empresa_nicochat_obter(&empresa)
            .await
            .unwrap_or_default();
        let (token, expira, tipo) = emitir_token(ctx, &ws, &alvo.email, &empresa, &alvo).await;
        registrar(
            repo,
            ev(
                &alvo.id,
                "convite_reemitido",
                vec![("depois", json!({ "tipo": tipo }))],
            ),
        )
        .await;
        return Ok(Some(resp(
            200,
            json!({ "codigoConvite": token, "codigoExpiraEm": expira, "tipo": tipo }),
            cors,
        )));
    }
    if partes.len() == 4 {
        let mid = dec(partes[3])?;
        let Some(alvo) = repo.membro_obter(&empresa, &mid).await else {
            return erro(404, "membro inexistente");
        };
        if !pode_nesse(&alvo.papel) {
            return erro(403, "sem permissão");
        }
        if m == "PATCH" {
            let b = ler_corpo(req, LIMITE_CORPO).await?;
            let (mut nome, mut papel_m, mut ativo) = (None, None, None);
            if let Some(v) = b.get("nome") {
                let n = texto_curto(Some(v), 80);
                if n.is_empty() {
                    return erro(400, "nome de 1 a 80 caracteres");
                }
                nome = Some(n);
            }
            if let Some(v) = b.get("papel") {
                let Some(p) = papel_valido(Some(v)) else {
                    return erro(400, "papel deve ser equipe, gestor ou adm");
                };
                if !pode_nesse(&p) {
                    return erro(403, "sem permissão");
                }
                papel_m = Some(p);
            }
            if let Some(v) = b.get("ativo") {
                let Some(a) = v.as_bool() else {
                    return erro(400, "ativo deve ser verdadeiro ou falso");
                };
                ativo = Some(a);
            }
            let (mut antes, mut depois) = (Map::new(), Map::new());
            if let Some(n) = &nome {
                antes.insert("nome".into(), alvo.nome.clone().into());
                depois.insert("nome".into(), n.clone().into());
            }
            if let Some(p) = &papel_m {
                antes.insert("papel".into(), alvo.papel.clone().into());
                depois.insert("papel".into(), p.clone().into());
            }
            if let Some(a) = ativo {
                antes.insert("ativo".into(), alvo.ativo.into());
                depois.insert("ativo".into(), a.into());
            }
            let muda_papel = papel_m.as_deref().is_some_and(|p| p != alvo.papel);
            let Some(novo) = repo
                .membro_atualizar(&empresa, &alvo.id, nome, papel_m, ativo)
                .await
            else {
                return erro(404, "membro inexistente");
            };
            if ativo == Some(false) || muda_papel {
                repo.acesso_sessoes_remover_do_membro(&empresa, &alvo.id)
                    .await;
            }
            registrar(
                repo,
                ev(
                    &alvo.id,
                    "editado",
                    vec![
                        ("antes", Json::Object(antes)),
                        ("depois", Json::Object(depois)),
                    ],
                ),
            )
            .await;
            return Ok(Some(resp(200, novo.publico(), cors)));
        }
        if m == "DELETE" {
            repo.membro_remover(&empresa, &alvo.id).await;
            registrar(
                repo,
                ev(
                    &alvo.id,
                    "removido",
                    vec![("antes", json!({ "nome": alvo.nome, "papel": alvo.papel }))],
                ),
            )
            .await;
            return Ok(Some(resp(200, json!({ "ok": true }), cors)));
        }
    }
    Ok(None)
}

#[cfg(test)]
#[allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::cast_possible_truncation
)]
mod testes {
    use super::*;
    use crate::mailer::MailerDeTeste;
    use one_store::{Memoria, Plataforma};
    use std::future::Future;
    use std::pin::pin;
    use std::sync::atomic::{AtomicI64, AtomicU8, Ordering};
    use std::task::{Context, Poll, Waker};

    struct Plat(AtomicI64, AtomicU8);
    impl Plataforma for Plat {
        fn agora_ms(&self) -> i64 {
            self.0.load(Ordering::SeqCst)
        }
        fn aleatorio(&self, n: usize) -> Vec<u8> {
            vec![self.1.fetch_add(1, Ordering::SeqCst); n]
        }
    }

    fn bloquear<F: Future>(f: F) -> F::Output {
        let mut f = pin!(f);
        let mut cx = Context::from_waker(Waker::noop());
        loop {
            if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
                return v;
            }
        }
    }

    struct Mundo {
        ctx: Contexto<Memoria>,
        plat: Arc<Plat>,
        mailer: Arc<MailerDeTeste>,
        ip: std::cell::Cell<u32>,
    }

    impl Mundo {
        fn novo() -> Self {
            let plat = Arc::new(Plat(AtomicI64::new(1_800_000_000_000), AtomicU8::new(1)));
            let repo = Memoria::nova(plat.clone(), None);
            let mailer = Arc::new(MailerDeTeste::default());
            let mut cfg = Config::nova(Tokens {
                integracao: Some("ti".into()),
                ..Tokens::default()
            });
            cfg.confiar_proxy = true;
            let ctx = Contexto::novo(repo, plat.clone(), cfg)
                .unwrap_or_else(|_| unreachable!())
                .com_mailer(mailer.clone());
            let m = Self {
                ctx,
                plat,
                mailer,
                ip: std::cell::Cell::new(0),
            };
            for (id, ws) in [("e1", "ws-1"), ("e2", "ws-2")] {
                let e = Empresa::de_json(
                    &json!({ "id": id, "nome": id, "ambientes": [], "agente": {} }),
                )
                .unwrap_or_else(|_| unreachable!());
                bloquear(m.ctx.repo.empresa_criar(e));
                assert!(bloquear(m.ctx.repo.empresa_nicochat_definir(id, Some(ws))).is_ok());
            }
            m
        }

        fn chamar(
            &self,
            metodo: &str,
            url: &str,
            token: Option<&str>,
            corpo: Json,
            extra: &[(&str, &str)],
        ) -> (u16, Json, Vec<(String, String)>) {
            self.ip.set(self.ip.get() + 1);
            let mut headers = HashMap::new();
            headers.insert(
                "x-forwarded-for".to_string(),
                format!("10.0.{}.{}", self.ip.get() / 250, self.ip.get() % 250),
            );
            if let Some(t) = token {
                headers.insert("authorization".into(), format!("Bearer {t}"));
            }
            for (k, v) in extra {
                headers.insert((*k).into(), (*v).into());
            }
            let mut req = Req {
                metodo: metodo.into(),
                url: url.into(),
                headers,
                ip: "1.1.1.1".into(),
                fonte: Box::new(crate::nucleo::CorpoPronto(Some(
                    corpo.to_string().into_bytes(),
                ))),
            };
            let r = bloquear(crate::nucleo::tratar(&self.ctx, &mut req));
            let j = match r.corpo {
                CorpoResp::Json(j) => j,
                _ => Json::Null,
            };
            (r.status, j, r.headers)
        }

        fn acesso(&self, rota: &str, corpo: Json) -> (u16, Json, Vec<(String, String)>) {
            self.chamar("POST", &format!("/api/acesso/{rota}"), None, corpo, &[])
        }

        fn ultimo_token(&self) -> crate::mailer::EntregaAcesso {
            self.mailer
                .entregas
                .lock()
                .unwrap()
                .last()
                .cloned()
                .unwrap()
        }
    }

    #[test]
    fn convite_de_uso_unico_sessao_isolamento_e_vencimento() {
        let w = Mundo::novo();
        let senha = "senha-forte-123";
        let (s, m, _) = w.chamar(
            "POST",
            "/empresas/e1/membros",
            Some("ti"),
            json!({ "email": "Bia@T.invalid", "nome": "Bia", "papel": "gestor" }),
            &[],
        );
        assert_eq!(s, 201, "{m}");
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "estado": "convidado", "nome": "Bia" })
        );
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-2", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "estado": "sem_acesso", "nome": null })
        );
        assert_eq!(
            w.acesso(
                "esqueci",
                json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "ok": true })
        );
        let tk = w.ultimo_token();
        assert_eq!(
            (tk.tipo.as_str(), tk.workspace_id.as_str()),
            ("convite", "ws-1")
        );
        let base = json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk.token, "senha": senha, "nome": "Beatriz" });
        assert_eq!(w.acesso("definir-senha", base.clone()).0, 200);
        assert_eq!(w.acesso("definir-senha", base).0, 400, "uso único");
        let (s, e, h) = w.acesso(
            "entrar",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "senha": senha }),
        );
        assert_eq!(s, 200, "{e}");
        let cookie = h
            .iter()
            .find(|(k, _)| k == "Set-Cookie")
            .map(|(_, v)| v.clone())
            .unwrap();
        for parte in ["HttpOnly", "Secure", "SameSite=None"] {
            assert!(cookie.contains(parte));
        }
        let token = e["token"].as_str().unwrap().to_string();
        assert_eq!(
            w.chamar("GET", "/eu", Some(&token), json!({}), &[]).1["email"],
            "bia@t.invalid"
        );
        let pelo_cookie = format!("k1_acesso={token}");
        assert_eq!(
            w.chamar(
                "GET",
                "/eu",
                None,
                json!({}),
                &[("cookie", &pelo_cookie), ("x-chatflow-acesso", "1")]
            )
            .0,
            200
        );
        assert_eq!(
            w.chamar("GET", "/eu", None, json!({}), &[("cookie", &pelo_cookie)])
                .0,
            401,
            "cookie sem o cabeçalho não vale"
        );
        assert_eq!(
            w.chamar("GET", "/empresas/e2/agente", Some(&token), json!({}), &[])
                .0,
            403,
            "isolamento"
        );
        assert_eq!(
            w.chamar("GET", "/usuarios", Some(&token), json!({}), &[]).0,
            403
        );
        assert_eq!(
            w.chamar(
                "PATCH",
                "/api/acesso/nome",
                Some(&token),
                json!({ "nome": "Bea" }),
                &[]
            )
            .1,
            json!({ "nome": "Bea" })
        );
        let (_, hist, _) = w.chamar("GET", "/empresas/e1/historico", Some("ti"), json!({}), &[]);
        let ev = hist
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["acao"] == "senha_criada")
            .unwrap();
        assert_eq!(ev["usuarioEmail"], "bia@t.invalid");
        assert!(!hist.to_string().contains("tk_"));
        // redefinição derruba a sessão
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" }),
        );
        let tk2 = w.ultimo_token();
        assert_eq!(tk2.tipo, "redefinicao");
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk2.token, "senha": "outra-senha-456", "nome": "Bea" })).0, 200);
        assert_eq!(w.chamar("GET", "/eu", Some(&token), json!({}), &[]).0, 401);
        // convite vencido
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" }),
        );
        let tk3 = w.ultimo_token();
        w.plat.0.fetch_add(2 * 60 * 60 * 1000, Ordering::SeqCst);
        let r = w.acesso("definir-senha", json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk3.token, "senha": senha, "nome": "Bea" }));
        assert_eq!(
            (r.0, r.1),
            (400, json!({ "erro": "link inválido ou expirado" }))
        );
    }

    #[test]
    fn codigo_do_convite_sai_uma_vez_e_vinculo_do_nicochat() {
        let w = Mundo::novo();
        let senha = "senha-forte-123";
        let (s, n, _) = w.chamar(
            "POST",
            "/empresas/e1/membros",
            Some("ti"),
            json!({ "email": "nel@t.invalid", "nome": "Nel", "papel": "equipe" }),
            &[],
        );
        assert_eq!(s, 201, "{n}");
        let velho = n["codigoConvite"].as_str().unwrap().to_string();
        assert!(velho.starts_with("tk_"));
        let id = n["id"].as_str().unwrap().to_string();
        // a listagem e o histórico nunca trazem o código
        let lista = w.chamar("GET", "/empresas/e1/membros", Some("ti"), Json::Null, &[]);
        assert!(!lista.1.to_string().contains(&velho));
        // reemitir invalida o anterior
        let (s, re, _) = w.chamar(
            "POST",
            &format!("/empresas/e1/membros/{id}/convite"),
            Some("ti"),
            Json::Null,
            &[],
        );
        assert_eq!(s, 200, "{re}");
        let novo = re["codigoConvite"].as_str().unwrap().to_string();
        assert_ne!(novo, velho);
        let corpo = |t: &str| json!({ "workspace_id": "ws-1", "email": "nel@t.invalid", "token": t, "senha": senha, "nome": "Nel" });
        assert_eq!(w.acesso("definir-senha", corpo(&velho)).0, 400);
        assert_eq!(w.acesso("definir-senha", corpo(&novo)).0, 200);
        let hist = w
            .chamar("GET", "/empresas/e1/historico", Some("ti"), Json::Null, &[])
            .1
            .to_string();
        assert!(hist.contains("convite_reemitido") && !hist.contains("tk_"));
        assert_eq!(
            w.chamar(
                "POST",
                "/empresas/e1/membros/nao-existe/convite",
                Some("ti"),
                Json::Null,
                &[]
            )
            .0,
            404
        );
        w.chamar(
            "PATCH",
            &format!("/empresas/e1/membros/{id}"),
            Some("ti"),
            json!({ "ativo": false }),
            &[],
        );
        assert_eq!(
            w.chamar(
                "POST",
                &format!("/empresas/e1/membros/{id}/convite"),
                Some("ti"),
                Json::Null,
                &[]
            )
            .0,
            409
        );

        // vínculo: GET, PUT, validação, duplicado, desvincular e histórico
        assert_eq!(
            w.chamar("GET", "/empresas/e1/nicochat", Some("ti"), Json::Null, &[])
                .1,
            json!({ "workspace_id": "ws-1" })
        );
        assert_eq!(
            w.chamar(
                "PUT",
                "/empresas/e1/nicochat",
                None,
                json!({ "workspace_id": "1" }),
                &[]
            )
            .0,
            401
        );
        for ruim in [
            json!("com espaco"),
            json!("a/b"),
            json!("x".repeat(65)),
            json!({ "a": 1 }),
        ] {
            assert_eq!(
                w.chamar(
                    "PUT",
                    "/empresas/e1/nicochat",
                    Some("ti"),
                    json!({ "workspace_id": ruim }),
                    &[]
                )
                .0,
                400
            );
        }
        let (s, ok, _) = w.chamar(
            "PUT",
            "/empresas/e1/nicochat",
            Some("ti"),
            json!({ "workspace_id": 119255 }),
            &[],
        );
        assert_eq!((s, ok), (200, json!({ "workspace_id": "119255" })));
        assert_eq!(
            w.chamar(
                "PUT",
                "/empresas/e2/nicochat",
                Some("ti"),
                json!({ "workspace_id": "119255" }),
                &[]
            )
            .0,
            409
        );
        assert_eq!(
            w.chamar(
                "PUT",
                "/empresas/nao/nicochat",
                Some("ti"),
                json!({ "workspace_id": "7" }),
                &[]
            )
            .0,
            404
        );
        assert_eq!(
            w.chamar(
                "PUT",
                "/empresas/e1/nicochat",
                Some("ti"),
                json!({ "workspace_id": null }),
                &[]
            )
            .1,
            json!({ "workspace_id": null })
        );
        w.chamar(
            "PUT",
            "/empresas/e1/nicochat",
            Some("ti"),
            json!({ "workspace_id": "ws-1" }),
            &[],
        );
        let h = w
            .chamar("GET", "/empresas/e1/historico", Some("ti"), Json::Null, &[])
            .1;
        let n = h
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["acao"] == "nicochat_vinculado")
            .count();
        assert_eq!(n, 3);
    }

    #[test]
    fn adm_sem_pre_cadastro_e_limite_de_tentativas() {
        let w = Mundo::novo();
        bloquear(w.ctx.repo.adm_email_adicionar("root@t.invalid"));
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-2", "email": "root@t.invalid" })
            )
            .1,
            json!({ "estado": "convidado", "nome": null })
        );
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-2", "email": "root@t.invalid" }),
        );
        let tk = w.ultimo_token();
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "token": tk.token, "senha": "senha-forte-123", "nome": "Raiz" })).0, 200);
        let (s, e, _) = w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": "senha-forte-123" }));
        assert_eq!((s, e["usuario"]["papel"].as_str()), (200, Some("adm")));
        let t = e["token"].as_str().unwrap();
        assert_eq!(
            w.chamar("GET", "/empresas/e2/agente", Some(t), json!({}), &[])
                .0,
            200
        );
        assert_eq!(
            w.chamar("GET", "/empresas/e1/agente", Some(t), json!({}), &[])
                .0,
            403
        );
        // limite: 5 erradas e a próxima, mesmo certa, é 429
        for i in 0..5 {
            assert_eq!(w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": format!("errada-{i}") })).0, 401);
        }
        assert_eq!(w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": "senha-forte-123" })).0, 429);
    }

    #[test]
    fn frame_ancestors_recusa_fontes_malformadas() {
        assert_eq!(
            fontes_de_frame(
                "https://a.exemplo.invalid https://*.b.exemplo.invalid, https://c.exemplo.invalid:8443"
            ),
            [
                "https://a.exemplo.invalid",
                "https://*.b.exemplo.invalid",
                "https://c.exemplo.invalid:8443"
            ]
        );
        assert!(
            fontes_de_frame("http://inseguro.invalid; script-src * https://x.invalid/caminho *")
                .is_empty()
        );
        let mut cfg = Config::nova(Tokens::default());
        assert_eq!(cabecalhos_pagina(&cfg)[0].1, "frame-ancestors 'self'");
        cfg.frame_ancestors = fontes_de_frame("https://a.exemplo.invalid");
        assert_eq!(
            cabecalhos_pagina(&cfg)[0].1,
            "frame-ancestors https://a.exemplo.invalid"
        );
    }
}
