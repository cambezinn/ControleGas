<script setup>
import { computed } from 'vue'
import { useBackupStore } from '@/stores/backup'
import { formatThousands } from '@/utils/format'
import AppIcon from './AppIcon.vue'

// Área "Backup" de Configurações (só administradores). O trabalho fica na store:
// continua mesmo que a pessoa abra outra tela do app.
const backup = useBackupStore()

const andamento = computed(() => {
  if (backup.etapa === 'dados') return 'Lendo os dados…'
  if (backup.etapa === 'assinaturas')
    return `Baixando assinaturas: ${formatThousands(backup.feitas)} de ${formatThousands(backup.total)}…`
  return 'Montando o arquivo…'
})

const contar = (n, um, varios) => `${formatThousands(n)} ${n === 1 ? um : varios}`
const resumo = computed(() => {
  const t = backup.arquivo.totais
  return [
    contar(t.operacoes, 'operação', 'operações'),
    contar(t.assinaturas, 'assinatura', 'assinaturas'),
    contar(t.historico, 'registro de histórico', 'registros de histórico'),
    contar(t.clientes, 'cliente', 'clientes'),
  ].join(' · ')
})

function tamanho(bytes) {
  const mb = bytes / 1024 / 1024
  return mb >= 1 ? `${mb.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.ceil(bytes / 1024)} KB`
}
</script>

<template>
  <section class="card backup" aria-label="Backup">
    <p>
      Gera um arquivo com as operações, o histórico, os clientes e as assinaturas, para guardar fora do sistema. Nada é alterado
      nem excluído.
    </p>

    <div v-if="backup.gerando" class="andamento" role="status">
      <span>{{ andamento }}</span>
      <progress v-if="backup.etapa === 'assinaturas' && backup.total" :value="backup.feitas" :max="backup.total" aria-label="Assinaturas baixadas" />
      <progress v-else aria-label="Gerando backup" />
      <small class="muted">Mantenha o aplicativo aberto até terminar.</small>
    </div>

    <p v-else-if="backup.etapa === 'erro'" class="alert alert-error" role="alert">
      <strong>O backup não foi gerado.</strong> {{ backup.erro }}
    </p>

    <div v-else-if="backup.etapa === 'pronto'" class="pronto" role="status">
      <strong>Backup pronto. Baixe o arquivo para guardá-lo.</strong>
      <span class="nome">{{ backup.arquivo.nome }} ({{ tamanho(backup.arquivo.blob.size) }})</span>
      <span class="muted">{{ resumo }}</span>
      <span v-if="backup.arquivo.ausentes" class="alert alert-warning">
        {{ contar(backup.arquivo.ausentes, 'assinatura já não existia', 'assinaturas já não existiam') }} no servidor e não
        {{ backup.arquivo.ausentes === 1 ? 'está' : 'estão' }} no arquivo. Avise o suporte.
      </span>
    </div>

    <div class="acoes">
      <button v-if="backup.etapa === 'pronto'" type="button" class="btn btn-primary" @click="backup.baixar()">
        <AppIcon name="download" /><span>Baixar arquivo</span>
      </button>
      <button
        type="button"
        class="btn"
        :class="backup.etapa === 'pronto' ? 'btn-outline' : 'btn-primary'"
        :disabled="backup.gerando"
        @click="backup.gerar()"
      >
        <AppIcon name="save" />
        <span>{{ backup.gerando ? 'Gerando…' : backup.etapa === 'pronto' ? 'Gerar outro' : 'Gerar backup' }}</span>
      </button>
    </div>

    <p class="muted nota">
      O arquivo tem dados de clientes e assinaturas: guarde em local protegido. As senhas não entram; em uma recuperação, as contas
      precisam de senhas novas.
    </p>
  </section>
</template>

<style scoped>
.backup {
  display: grid;
  gap: 14px;
  padding: 20px 24px;
}

.backup p {
  margin: 0;
}

.andamento,
.pronto {
  display: grid;
  gap: 6px;
}

progress {
  width: 100%;
  height: 10px;
  accent-color: var(--navy-700);
}

.nome {
  overflow-wrap: anywhere;
}

.acoes {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.nota {
  font-size: 0.85rem;
}

@media (max-width: 767px) {
  .backup {
    padding: 16px;
  }

  .acoes .btn {
    flex: 1 1 auto;
    min-height: 48px;
  }
}
</style>
