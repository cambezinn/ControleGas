<script setup>
import logoUrl from '@/assets/img/logo.jpg'

// Logo da marca (quadrada, com fundo azul próprio).
defineProps({ size: { type: Number, default: 36 } })
</script>

<template>
  <img :src="logoUrl" :width="size" :height="size" alt="" class="brand-logo" draggable="false" />
</template>

<style scoped>
.brand-logo {
  display: block;
  flex: none;
  object-fit: cover;
  border-radius: 22%;
  user-select: none;
}
</style>
