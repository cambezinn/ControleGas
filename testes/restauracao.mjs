// Projeto "novo" para ensaiar a restauração: migrações aplicadas, sem dados e com contas de outros identificadores.
import { randomUUID } from 'node:crypto'

export async function esvaziar(db, logins) {
  await db.exec('delete from public.perfis where true; delete from auth.users where true')
  const ids = {}
  for (const login of logins) {
    ids[login] = randomUUID()
    await db.query('insert into auth.users (id, email) values ($1, $2)', [ids[login], `${login}@controlegas.invalid`])
  }
  return ids
}

/** Os dois backups têm o mesmo conteúdo? Troca os identificadores das contas (menos no histórico, que guarda os antigos) por login. */
export function comparavel(dados) {
  const login = new Map(dados.contas.map((c) => [c.id, c.login]))
  const trocar = (campo) => (x) => ({ ...x, [campo]: login.get(x[campo]) ?? null })
  return {
    ...dados,
    gerado_em: null,
    contas: dados.contas.map(trocar('id')),
    operacoes: dados.operacoes.map(trocar('criado_por')),
    etapas: dados.etapas.map(trocar('registrado_por')),
    historico: dados.historico.map(trocar('alterado_por')),
  }
}
