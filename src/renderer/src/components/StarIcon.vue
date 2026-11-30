<script setup lang="ts">
/**
 * The gold five-point star before every "Star on GitHub" (Catzoid #102), the same as the site's button. CatStar stays
 * for ratings (#96): a GitHub star is GitHub's plain star.
 */
withDefaults(defineProps<{ size?: number }>(), { size: 15 });
</script>

<template>
  <svg class="shrink-0" :width="size" :height="size" viewBox="0 0 24 24" fill="#f5b63c" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" /></svg>
</template>
