// Compila o app em uma pasta temporária, apontando para o servidor de mentira. Não toca em frontend/dist.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ENDERECO_NO_APP, PASTA_APP } from '../servidor.mjs'

const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url))
execFileSync(
  process.execPath,
  [`${frontend}node_modules/vite/bin/vite.js`, 'build', '--outDir', PASTA_APP, '--emptyOutDir', '--logLevel', 'warn'],
  { cwd: frontend, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: ENDERECO_NO_APP, VITE_SUPABASE_PUBLISHABLE_KEY: 'teste' } },
)
