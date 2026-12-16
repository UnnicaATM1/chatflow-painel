//! Tipos de dados do ONE (espelham os objetos de `src/repositorio.js`).

use serde_json::Value as Json;

#[derive(Debug, Clone, PartialEq)]
pub struct Mesa {
    pub id: String,
    pub capacidade: i64,
    pub reservavel: bool,
    /// Descrição do local da mesa; vazio = sem descrição.
    pub descricao: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Ambiente {
    pub nome: String,
    pub mesas: Vec<Mesa>,
}

/// Chave de API de uma empresa: só o hash SHA-256 é guardado.
#[derive(Debug, Clone, PartialEq)]
pub struct Chave {
    pub hash: String,
    pub prefixo: String,
    pub criada_em: String,
}

/// Recursos ligados da empresa (padrão: tudo ligado).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Modulos {
    pub reservas: bool,
    pub conhecimento: bool,
}

impl Default for Modulos {
    fn default() -> Self {
        Self {
            reservas: true,
            conhecimento: true,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Empresa {
    pub id: String,
    pub nome: String,
    /// Objeto com `nome`, `descricao`, `personalidade`, `habilidades`, `produtos`, `restricoes` e `editavelPor`.
    pub agente: Json,
    pub ambientes: Vec<Ambiente>,
    pub modulos: Modulos,
    pub formatos: Json,
    pub chave: Option<Chave>,
    /// Workspace do NicoChat a que a empresa pertence (`None` só no legado).
    pub workspace_id: Option<String>,
}

impl Empresa {
    pub fn nova(
        id: &str,
        nome: &str,
        agente: Json,
        ambientes: Vec<Ambiente>,
        modulos: Modulos,
    ) -> Self {
        Self {
            id: id.to_string(),
            nome: nome.to_string(),
            agente,
            ambientes,
            modulos,
            formatos: serde_json::json!({ "data": "dd/mm/aaaa", "hora": "24h" }),
            chave: None,
            workspace_id: None,
        }
    }

    /// Lê uma empresa de um objeto JSON (semente de testes e dados de demonstração): `{ id, nome, ambientes, agente, modulos? }`.
    pub fn de_json(v: &Json) -> Result<Self, String> {
        let texto = |k: &str| {
            v.get(k)
                .and_then(Json::as_str)
                .map(str::to_string)
                .ok_or_else(|| format!("empresa sem {k}"))
        };
        let mut ambientes = Vec::new();
        for a in v
            .get("ambientes")
            .and_then(Json::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            let mut mesas = Vec::new();
            for m in a
                .get("mesas")
                .and_then(Json::as_array)
                .map_or(&[][..], Vec::as_slice)
            {
                mesas.push(Mesa {
                    id: m
                        .get("id")
                        .and_then(Json::as_str)
                        .ok_or("mesa sem id")?
                        .to_string(),
                    capacidade: m
                        .get("capacidade")
                        .and_then(Json::as_i64)
                        .ok_or("mesa sem capacidade")?,
                    reservavel: m.get("reservavel").and_then(Json::as_bool).unwrap_or(false),
                    descricao: m
                        .get("descricao")
                        .and_then(Json::as_str)
                        .unwrap_or("")
                        .to_string(),
                });
            }
            ambientes.push(Ambiente {
                nome: a
                    .get("nome")
                    .and_then(Json::as_str)
                    .ok_or("ambiente sem nome")?
                    .to_string(),
                mesas,
            });
        }
        let mut modulos = Modulos::default();
        if let Some(m) = v.get("modulos") {
            if let Some(b) = m.get("reservas").and_then(Json::as_bool) {
                modulos.reservas = b;
            }
            if let Some(b) = m.get("conhecimento").and_then(Json::as_bool) {
                modulos.conhecimento = b;
            }
        }
        let agente = v
            .get("agente")
            .cloned()
            .unwrap_or_else(|| Json::Object(serde_json::Map::new()));
        let mut e = Self::nova(&texto("id")?, &texto("nome")?, agente, ambientes, modulos);
        e.workspace_id = v
            .get("workspaceId")
            .and_then(Json::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        Ok(e)
    }
}

/// Reserva. `inicio` e `fim` são minutos absolutos (ver `one-core::tempo`).
#[derive(Debug, Clone, PartialEq)]
pub struct Reserva {
    /// Código curto da reserva (8 caracteres): é o `reservaId` que sai pela API.
    pub id: String,
    /// UUID v4 interno (chave primária). Nunca sai pela API.
    pub uuid: String,
    pub empresa_id: String,
    pub mesa_id: Option<String>,
    pub ambiente: String,
    pub data: String,
    pub horario: String,
    pub pessoas: i64,
    pub inicio: i64,
    pub fim: i64,
    pub status: String,
    pub nome_cliente: Option<String>,
    pub contato: Option<String>,
    pub observacao: Option<String>,
    pub criada_em: Option<String>,
}

/// Usuário com login próprio. `senha_hash`, `salt` e `iteracoes` nunca saem pela API.
#[derive(Debug, Clone, PartialEq)]
pub struct Usuario {
    pub id: String,
    pub nome: String,
    pub email: String,
    pub papel: String,
    pub ativo: bool,
    pub empresas: Vec<String>,
    pub senha_hash: String,
    pub salt: String,
    pub iteracoes: u32,
    pub criado_em: String,
    pub ultimo_login: Option<String>,
}

/// Sessão de usuário: só o hash do token fica guardado (no repositório, a chave).
#[derive(Debug, Clone, PartialEq)]
pub struct Sessao {
    pub usuario_id: String,
    pub criada_em: String,
    pub expira_em: String,
    pub reautenticado_em: Option<String>,
}

/// Credencial derivada (PBKDF2): hash e sal em hexadecimal.
#[derive(Debug, Clone, PartialEq)]
pub struct Credencial {
    pub senha_hash: String,
    pub salt: String,
    pub iteracoes: u32,
}

/// Membro de um workspace (pré-cadastro por gestor ou adm). Sem senha = convidado. As credenciais nunca saem pela API.
#[derive(Debug, Clone, PartialEq)]
pub struct Membro {
    pub id: String,
    pub email: String,
    pub nome: String,
    pub papel: String,
    pub ativo: bool,
    pub senha_hash: Option<String>,
    pub salt: Option<String>,
    pub iteracoes: Option<u32>,
    pub ultimo_login: Option<String>,
    /// Empresas que o membro pode ver (vazio para adm: ele vê todas as do workspace).
    pub empresas: Vec<String>,
}

/// Workspace do NicoChat: unidade de login (o id é o `workspace_id` que o NicoChat envia).
#[derive(Debug, Clone, PartialEq)]
pub struct Workspace {
    pub id: String,
    pub nome: String,
}

impl Membro {
    pub fn tem_senha(&self) -> bool {
        self.senha_hash.is_some()
    }

    /// Visão pública: sem credenciais.
    pub fn publico(&self) -> crate::Json {
        serde_json::json!({
            "id": self.id, "email": self.email, "nome": self.nome, "papel": self.papel,
            "ativo": self.ativo, "temSenha": self.tem_senha(), "empresas": self.empresas,
        })
    }
}

/// Sessão de acesso pelo iFrame: só o hash do token fica guardado (no repositório, a chave).
#[derive(Debug, Clone, PartialEq)]
pub struct SessaoAcesso {
    pub workspace_id: String,
    pub membro_id: Option<String>,
    pub email: String,
    pub papel: String,
    pub criada_em: String,
    pub expira_em: String,
    pub reautenticado_em: Option<String>,
    /// Empresas permitidas, resolvidas na hora da leitura (adm = todas do workspace). Ao criar, vai vazio.
    pub empresas: Vec<String>,
}

/// O que um token de convite ou redefinição consumido revela.
#[derive(Debug, Clone, PartialEq)]
pub struct TokenConsumido {
    pub workspace_id: String,
    pub membro_id: String,
    pub tipo: String,
}
