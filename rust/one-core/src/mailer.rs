//! Entrega de convite e redefinição de senha (espelha `src/mailer.js`).
//!
//! O padrão (`MailerNulo`) não envia nada e nunca registra token nem e-mail. Nenhuma implementação pode gravar
//! token, senha ou e-mail em log.

use std::sync::Mutex;

#[derive(Debug, Clone)]
pub struct EntregaAcesso {
    pub para: String,
    pub nome: String,
    pub workspace_id: String,
    /// `convite` ou `redefinicao`.
    pub tipo: String,
    pub token: String,
    pub expira_em: String,
}

pub trait Mailer: Send + Sync {
    fn enviar_acesso(&self, e: EntregaAcesso);
}

pub struct MailerNulo;

impl Mailer for MailerNulo {
    fn enviar_acesso(&self, _e: EntregaAcesso) {}
}

/// Para testes: guarda as entregas na memória do processo.
#[derive(Default)]
pub struct MailerDeTeste {
    pub entregas: Mutex<Vec<EntregaAcesso>>,
}

impl Mailer for MailerDeTeste {
    fn enviar_acesso(&self, e: EntregaAcesso) {
        self.entregas
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .push(e);
    }
}
