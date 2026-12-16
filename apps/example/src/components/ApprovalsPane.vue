<script setup lang="ts">
import { ApprovalQueue, type ApprovalsClient, type Status } from 'vue-countersign'

defineProps<{ client: ApprovalsClient }>()

const decided: Status[] = ['approved', 'executing', 'done', 'rejected', 'failed']
</script>

<template>
  <aside id="approvals" class="pane approvals" aria-labelledby="approvals-title" tabindex="-1">
    <section aria-labelledby="approvals-title">
      <h2 id="approvals-title" class="pane__title">Waiting for you</h2>
      <!-- [wiring] -->
      <ApprovalQueue :client="client">
        <template #empty>
          <p class="approvals__empty">Nothing needs your approval right now.</p>
        </template>
      </ApprovalQueue>
      <!-- [/wiring] -->
    </section>
    <section aria-labelledby="decided-title">
      <h2 id="decided-title" class="pane__title">Decided</h2>
      <ApprovalQueue :client="client" :status="decided">
        <template #empty>
          <p class="approvals__empty">Decisions appear here, with their history.</p>
        </template>
      </ApprovalQueue>
    </section>
  </aside>
</template>

<style scoped>
.approvals {
  display: grid;
  gap: 24px;
  align-content: start;
  min-width: 0;
  scroll-margin-top: 16px;
}

.approvals:focus {
  outline: none;
}

.approvals__empty {
  margin: 0;
  padding: 16px;
  border: 1px solid var(--cs-border);
  border-radius: 10px;
  color: var(--cs-text-muted);
  font-size: 14px;
}
</style>
