<script setup lang="ts">
import { computed, nextTick, reactive, ref, useTemplateRef, watch } from 'vue'

import { CountersignRequestError, toError } from '../client'
import { type Labels, resolveLabels } from '../labels'
import type { Approval, ApprovalsClient, Edits, Status } from '../types'
import { useApprovals } from '../useApprovals'
import ApprovalCard from './ApprovalCard.vue'

const props = withDefaults(
  defineProps<{
    endpoint?: string
    client?: ApprovalsClient
    status?: Status[]
    labels?: Partial<Labels>
    locale?: string
  }>(),
  { status: () => ['pending'] },
)
const emit = defineEmits<{
  decided: [approval: Approval]
  error: [error: Error]
}>()
defineSlots<{
  empty?(): unknown
  context?(props: { approval: Approval }): unknown
}>()

const text = computed(() => resolveLabels(props.labels))
const root = useTemplateRef<HTMLElement>('root')
const { approvals, loading, error, approve, reject } = useApprovals({
  endpoint: props.endpoint,
  client: props.client,
  status: () => props.status,
  live: true,
})

const busy = reactive(new Set<string>())
/** The last failed decision per approval, with the title it had, for when it has left the list since. */
const failures = reactive(new Map<string, { title: string; message: string }>())
const announcement = ref('')
const listed = computed(() => new Set(approvals.value.map((approval) => approval.id)))
const strayFailures = computed(() => [...failures].filter(([id]) => !listed.value.has(id)))

async function announce(message: string) {
  // Cleared first, so the same message twice in a row is read out twice.
  announcement.value = ''
  await nextTick()
  announcement.value = message
}

watch(error, (cause) => {
  if (!cause) return
  void announce(cause.message)
  emit('error', cause)
})

/** Focus stays where it was unless the decision removed the element that had it. */
function restoreFocus(id: string, index: number) {
  const container = root.value
  const active = document.activeElement
  if (!container || (active && active !== document.body && active.isConnected)) return
  const cards = [...container.querySelectorAll<HTMLElement>('[data-approval-id]')]
  const card = cards.find((item) => item.dataset.approvalId === id) ?? cards[index] ?? cards[index - 1]
  ;(card?.querySelector<HTMLElement>('.cs-card__title') ?? container).focus()
}

async function decide(approval: Approval, send: () => Promise<Approval>) {
  if (busy.has(approval.id)) return
  busy.add(approval.id)
  failures.delete(approval.id)
  const index = approvals.value.findIndex((item) => item.id === approval.id)
  try {
    const decided = await send()
    for (const [id] of strayFailures.value) failures.delete(id)
    emit('decided', decided)
  } catch (cause) {
    const failure = toError(cause)
    const message =
      failure instanceof CountersignRequestError && failure.status === 409 ? text.value.conflict : failure.message
    failures.set(approval.id, { title: approval.title, message })
    void announce(message)
    emit('error', failure)
  } finally {
    busy.delete(approval.id)
    await nextTick()
    restoreFocus(approval.id, index)
  }
}

const onApprove = (approval: Approval, edits: Edits) => decide(approval, () => approve(approval, edits))
const onReject = (approval: Approval, reason: string) => decide(approval, () => reject(approval, reason))
</script>

<template>
  <section ref="root" class="cs cs-queue" tabindex="-1" :aria-busy="loading">
    <p class="cs-visually-hidden" role="alert" aria-atomic="true">{{ announcement }}</p>
    <p v-if="error" class="cs-alert">{{ error.message }}</p>
    <p v-for="[id, failure] in strayFailures" :key="id" class="cs-alert">{{ failure.title }}: {{ failure.message }}</p>

    <p v-if="loading && approvals.length === 0" class="cs-queue__status">{{ text.loading }}</p>
    <template v-else-if="approvals.length === 0">
      <slot name="empty">
        <p class="cs-queue__status">{{ text.empty }}</p>
      </slot>
    </template>
    <ul v-else class="cs-queue__list" role="list">
      <li v-for="approval in approvals" :key="approval.id" class="cs-queue__item" :data-approval-id="approval.id">
        <ApprovalCard
          :approval="approval"
          :busy="busy.has(approval.id)"
          :labels="text"
          :locale="locale"
          @approve="onApprove(approval, $event)"
          @reject="onReject(approval, $event)"
        >
          <template v-if="$slots.context" #context="slotProps">
            <slot name="context" v-bind="slotProps" />
          </template>
        </ApprovalCard>
        <p v-if="failures.has(approval.id)" class="cs-alert">{{ failures.get(approval.id)?.message }}</p>
      </li>
    </ul>
  </section>
</template>
