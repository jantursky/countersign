<script setup lang="ts">
import { snippets } from '../snippets'
</script>

<template>
  <section class="wired" aria-labelledby="wired-title">
    <h2 id="wired-title" class="pane__title">How it's wired</h2>
    <p class="wired__intro">
      Guard the tool, mount the router, render the queue. These lines are read from the source of this demo.
    </p>
    <div class="wired__grid">
      <figure v-for="snippet in snippets" :key="snippet.file">
        <figcaption>{{ snippet.file }}</figcaption>
        <!-- Focusable, so a keyboard can scroll long lines. -->
        <!-- The HTML is this demo's own source code, escaped by highlight.js. -->
        <!-- eslint-disable-next-line vue/no-v-html -->
        <pre tabindex="0"><code v-html="snippet.html" /></pre>
      </figure>
    </div>
  </section>
</template>

<style scoped>
.wired {
  padding-top: 24px;
  border-top: 1px solid var(--cs-border);
}

.wired__intro {
  margin: 0 0 16px;
  color: var(--cs-text-muted);
}

.wired__grid {
  display: grid;
  gap: 16px;
}

figure {
  min-width: 0;
  margin: 0;
}

figcaption {
  margin-bottom: 8px;
  color: var(--cs-text-muted);
  font-size: 13px;
  font-weight: 500;
}

pre {
  margin: 0;
  padding: 16px;
  overflow-x: auto;
  border: 1px solid var(--cs-border);
  border-radius: 4px;
  background: var(--cs-surface-muted);
  font-size: 13px;
  line-height: 1.5;
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

code :deep(:is(.hljs-keyword, .hljs-name, .hljs-selector-tag)) {
  color: var(--demo-code-keyword);
}

code :deep(:is(.hljs-string, .hljs-regexp)) {
  color: var(--demo-code-string);
}

code :deep(:is(.hljs-number, .hljs-literal, .hljs-attr)) {
  color: var(--demo-code-number);
}

code :deep(:is(.hljs-title, .hljs-meta, .hljs-built_in)) {
  color: var(--demo-code-title);
}

code :deep(.hljs-comment) {
  color: var(--cs-text-muted);
}

@media (min-width: 900px) {
  .wired__grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  figure:first-child {
    grid-row: span 2;
  }
}
</style>
