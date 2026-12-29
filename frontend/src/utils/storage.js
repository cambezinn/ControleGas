// Dados guardados no navegador (localStorage): cópia da lista de clientes e, até a etapa 5 do
// plano Supabase, as operações de demonstração.
const PREFIX = 'controlegas:v1:'

export function loadState(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

export function saveState(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* armazenamento indisponível (ex.: aba privada) — segue só em memória */
  }
}

export function removeState(key) {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    /* ignora */
  }
}

/** Apaga chaves de versões anteriores do protótipo que não são mais usadas. */
export function removeOldState() {
  ;['session', 'users', 'gas-types', 'items', 'seed-n2', 'deliveries-v2', 'deliveries-v3'].forEach(removeState)
}
