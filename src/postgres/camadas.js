// Ponto único de conversão entre os papéis do código (src/usuarios.js) e as camadas gravadas no Postgres
// (membros.camada e sessoes.camada: adm, gestor, equipe). Hoje os nomes coincidem; quando um deles mudar de
// novo, só este arquivo muda. Nomes antigos (superadmin, admin) continuam aceitos na entrada.
import { normalizarPapel } from '../usuarios.js';

export const CAMADAS = Object.freeze(['adm', 'gestor', 'equipe']);

export function camadaDoPapel(papel) {
  const camada = normalizarPapel(papel);
  if (!CAMADAS.includes(camada)) throw new Error(`papel sem camada correspondente: ${String(papel)}`);
  return camada;
}

export const papelDaCamada = (camada) => camadaDoPapel(camada);
