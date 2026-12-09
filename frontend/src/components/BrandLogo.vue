<script setup>
import logoUrl from '@/assets/img/logo-symbol.png'

// Símbolo da marca (branco, fundo transparente): usar sobre fundo azul marinho.
defineProps({ size: { type: Number, default: 36 } })
</script>

<template>
  <img :src="logoUrl" :width="size" :height="size" alt="" class="brand-logo" draggable="false" />
</template>

<style scoped>
.brand-logo {
  display: block;
  flex: none;
  object-fit: contain;
  user-select: none;
}
</style>
