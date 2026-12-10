<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 18 });
</script>

<template>
  <!-- 用酒馆原生的 Font Awesome 印章，避免自绘图标和宿主图标风格不一致 -->
  <i class="fa-solid fa-stamp bba-seal-icon" :style="{ fontSize: `${size}px`, lineHeight: 1 }" aria-hidden="true" />
</template>

<style scoped>
.bba-seal-icon {
  display: inline-block;
  font-style: normal;
}
</style>
