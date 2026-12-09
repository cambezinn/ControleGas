// Persistência simples em localStorage para a demonstração (sem backend).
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
