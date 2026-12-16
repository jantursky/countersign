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
      <button
        type="button"
        class="icon theme"
        :aria-label="theme === 'dark' ? 'Light theme' : 'Dark theme'"
        :title="theme === 'dark' ? 'Light theme' : 'Dark theme'"
        @click="toggle"
      >
        <svg class="theme__moon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
        <svg class="theme__sun" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path
            d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
          />
        </svg>
      </button>
      <a
        class="icon"
        href="https://github.com/jantursky/countersign"
        target="_blank"
        rel="noopener"
        aria-label="GitHub"
        title="GitHub"
      >
        <svg class="github" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
          />
        </svg>
      </a>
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

button,
.icon {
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

.icon {
  display: grid;
  place-items: center;
  width: 36px;
  padding: 0;
}

.icon svg {
  grid-area: 1 / 1;
  width: 18px;
  height: 18px;
}

.github {
  fill: currentColor;
}

.theme svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition:
    opacity 240ms ease,
    transform 420ms cubic-bezier(0.2, 0, 0, 1);
}

/* Light theme offers the moon, dark theme offers the sun. */
.theme__sun,
:root[data-theme='dark'] .theme__moon {
  opacity: 0;
  transform: rotate(-90deg) scale(0.4);
}

:root[data-theme='dark'] .theme__sun {
  opacity: 1;
  transform: none;
}

@media (prefers-reduced-motion: reduce) {
  .theme svg {
    transition: none;
  }
}

button:hover:not(:disabled),
.icon:hover {
  border-color: var(--cs-border);
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (pointer: coarse) {
  button,
  .icon {
    min-height: 44px;
  }

  .icon {
    width: 44px;
  }
}
</style>
