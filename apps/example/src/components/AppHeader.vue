<script setup lang="ts">
import { useTheme } from '../composables/useTheme'

defineProps<{ connected: boolean; busy: boolean }>()
defineEmits<{ reset: [] }>()

const { theme, toggle } = useTheme()
</script>

<template>
  <header class="header">
    <div class="header__name">
      <h1><img src="/favicon.svg" alt="" width="24" height="24" />countersign</h1>
      <p>
        Support desk demo.
        {{ connected ? 'Connected to LangGraph and FastAPI.' : 'Runs entirely in your browser.' }}
      </p>
    </div>
    <div class="header__controls">
      <button type="button" :disabled="busy" @click="$emit('reset')">Start over</button>
      <button type="button" @click="toggle">{{ theme === 'dark' ? 'Light theme' : 'Dark theme' }}</button>
    </div>
  </header>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--cs-border);
}

.header__name h1 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 20px;
  font-weight: 500;
  line-height: 1.3;
}

.header__name p {
  margin: 4px 0 0;
  color: var(--cs-text-muted);
  font-size: 13px;
}

.header__controls {
  display: flex;
  gap: 8px;
}

button {
  min-height: 36px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: var(--cs-surface-muted);
  transition: border-color var(--demo-ease);
  color: var(--cs-text);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

button:hover:not(:disabled) {
  border-color: var(--cs-border);
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (pointer: coarse) {
  button {
    min-height: 44px;
  }
}
</style>
