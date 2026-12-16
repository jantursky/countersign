<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'

import { type Draft, type Drafts, fieldChoices, fieldKind, formState, initialDrafts } from '../fields'
import { changedFields, formatDateTime, formatValue, isBlock } from '../format'
import { type Labels, resolveLabels, statusLabel } from '../labels'
import type { Action, Approval, Edits } from '../types'
import ArgumentDiff from './ArgumentDiff.vue'
import ArgumentField from './ArgumentField.vue'
import AuditTrail from './AuditTrail.vue'

const props = defineProps<{
  approval: Approval
  busy?: boolean
  labels?: Partial<Labels>
  locale?: string
}>()
const emit = defineEmits<{
  approve: [edits: Edits]
  reject: [reason: string]
}>()
defineSlots<{
  context?(props: { approval: Approval }): unknown
}>()

const text = computed(() => resolveLabels(props.labels))
const uid = useId()
const reasonField = useTemplateRef<HTMLTextAreaElement>('reasonField')
const rejectButton = useTemplateRef<HTMLButtonElement>('rejectButton')
const reviewButton = useTemplateRef<HTMLButtonElement>('reviewButton')
const decision = useTemplateRef<HTMLElement>('decision')

const drafts = ref<Drafts>(initialDrafts(props.approval.actions))
const rejecting = ref(false)
const reason = ref('')
// Set when a new version arrives under the reviewer. Deciding is blocked until they say they have seen it.
const stale = ref(false)

// A live refresh hands in a new object for the same approval; only a new id or version replaces what the reviewer typed.
watch(
  [() => props.approval.id, () => props.approval.version],
  () => (drafts.value = initialDrafts(props.approval.actions)),
)
watch([() => props.approval.id, () => props.approval.version], ([id], [previousId]) => {
  stale.value = id === previousId
  if (id === previousId) {
    // The buttons are about to be replaced; keep a keyboard user where they were.
    if (decision.value?.contains(document.activeElement)) void nextTick(() => reviewButton.value?.focus())
    return
  }
  rejecting.value = false
  reason.value = ''
})

const pending = computed(() => props.approval.status === 'pending')
const form = computed(() => formState(props.approval.actions, drafts.value))
const hasEdits = computed(() => Object.keys(form.value.edits).length > 0)
const contextEntries = computed(() => Object.entries(props.approval.context))
const expired = computed(() => {
  const expiresAt = props.approval.expires_at
  return expiresAt !== null && Date.parse(expiresAt) <= Date.now()
})
// What runs if approved now: the form while pending, the recorded arguments after that.
const current = (index: number, action: Action) =>
  pending.value ? (form.value.current[index] ?? action.args) : action.args
const fields = (action: Action) => [...new Set([...Object.keys(action.args), ...action.editable])]
const editing = (action: Action, field: string) => pending.value && action.editable.includes(field)
const fieldId = (index: number, position: number) => `${uid}-field-${index}-${position}`
const fieldError = (index: number, field: string) => {
  const key = form.value.errors[index]?.[field]
  return key && text.value[key]
}
const setDraft = (index: number, field: string, value: Draft) => {
  drafts.value = drafts.value.map((fieldDrafts, i) => (i === index ? { ...fieldDrafts, [field]: value } : fieldDrafts))
}

function approve() {
  if (props.busy || stale.value || !form.value.valid) return
  emit('approve', form.value.edits)
}

async function openReject() {
  if (props.busy) return
  rejecting.value = true
  await nextTick()
  reasonField.value?.focus()
}

async function cancelReject() {
  if (props.busy) return
  rejecting.value = false
  await nextTick()
  rejectButton.value?.focus()
}

function confirmReject() {
  if (props.busy || stale.value) return
  emit('reject', reason.value.trim())
}
</script>

<template>
  <article class="cs cs-card" :aria-labelledby="`${uid}-title`" :aria-busy="busy">
    <header class="cs-card__header">
      <h3 :id="`${uid}-title`" class="cs-card__title" tabindex="-1">{{ approval.title }}</h3>
      <span class="cs-status" :data-status="approval.status">{{ statusLabel(text, approval.status) }}</span>
    </header>

    <p v-if="(pending && approval.expires_at) || approval.thread_id" class="cs-card__meta">
      <span v-if="pending && approval.expires_at" class="cs-card__expiry">
        {{ expired ? text.expired : text.expires }}
        <time :datetime="approval.expires_at">{{ formatDateTime(approval.expires_at, locale) }}</time>
      </span>
      <span v-if="approval.thread_id"> {{ text.thread }} {{ approval.thread_id }}</span>
    </p>

    <slot name="context" :approval="approval">
      <section v-if="contextEntries.length > 0" class="cs-card__context" :aria-labelledby="`${uid}-context`">
        <h4 :id="`${uid}-context`" class="cs-card__subtitle">{{ text.context }}</h4>
        <dl class="cs-args">
          <div v-for="[key, value] in contextEntries" :key="key" class="cs-args__row">
            <dt class="cs-args__name">{{ key }}</dt>
            <dd class="cs-args__value">
              <pre v-if="isBlock(value)" class="cs-value cs-value--block">{{ formatValue(value) }}</pre>
              <span v-else class="cs-value">{{ formatValue(value) }}</span>
            </dd>
          </div>
        </dl>
      </section>
    </slot>

    <section
      v-for="(action, index) in approval.actions"
      :key="index"
      class="cs-action"
      :aria-labelledby="`${uid}-action-${index}`"
    >
      <h4 :id="`${uid}-action-${index}`" class="cs-card__subtitle">
        <code class="cs-action__kind">{{ action.kind }}</code>
      </h4>
      <dl class="cs-args">
        <div v-for="(field, position) in fields(action)" :key="field" class="cs-args__row">
          <dt class="cs-args__name">
            <label v-if="editing(action, field)" :for="fieldId(index, position)">{{ field }}</label>
            <template v-else>{{ field }}</template>
          </dt>
          <dd class="cs-args__value">
            <template v-if="editing(action, field)">
              <ArgumentField
                :id="fieldId(index, position)"
                :model-value="drafts[index]?.[field] ?? ''"
                :kind="fieldKind(action, field)"
                :choices="fieldChoices(action, field)"
                :disabled="busy"
                :describedby="fieldError(index, field) ? `${fieldId(index, position)}-error` : undefined"
                @update:model-value="setDraft(index, field, $event)"
              />
              <p v-if="fieldError(index, field)" :id="`${fieldId(index, position)}-error`" class="cs-field-error">
                {{ fieldError(index, field) }}
              </p>
            </template>
            <pre v-else-if="isBlock(action.args[field])" class="cs-value cs-value--block">{{
              formatValue(action.args[field])
            }}</pre>
            <span v-else class="cs-value">{{ formatValue(action.args[field]) }}</span>
          </dd>
        </div>
      </dl>
      <div v-if="changedFields(action.original_args, current(index, action)).length > 0" class="cs-action__changes">
        <p class="cs-card__subtitle">{{ text.changes }}</p>
        <ArgumentDiff :original="action.original_args" :current="current(index, action)" :labels="text" />
      </div>
    </section>

    <dl v-if="!pending && (approval.decided_by || approval.reason || approval.error)" class="cs-args cs-card__outcome">
      <div v-if="approval.decided_by" class="cs-args__row">
        <dt class="cs-args__name">{{ text.decidedBy }}</dt>
        <dd class="cs-args__value">
          {{ approval.decided_by }}
          <time v-if="approval.decided_at" :datetime="approval.decided_at">
            {{ formatDateTime(approval.decided_at, locale) }}
          </time>
        </dd>
      </div>
      <div v-if="approval.reason" class="cs-args__row">
        <dt class="cs-args__name">{{ text.rejectionReason }}</dt>
        <dd class="cs-args__value">{{ approval.reason }}</dd>
      </div>
      <div v-if="approval.error" class="cs-args__row">
        <dt class="cs-args__name">{{ text.executionError }}</dt>
        <dd class="cs-args__value">{{ approval.error }}</dd>
      </div>
    </dl>

    <details v-if="approval.events.length > 0" class="cs-card__history">
      <summary>{{ text.history }}</summary>
      <AuditTrail :events="approval.events" :labels="text" :locale="locale" />
    </details>

    <div v-if="pending" ref="decision" class="cs-card__decision">
      <!-- aria-disabled keeps focus on the button while the request runs; `disabled` would drop it to the page. -->
      <div v-if="stale" class="cs-reject" role="alert">
        <p class="cs-hint">{{ text.changed }}</p>
        <div class="cs-buttons">
          <button ref="reviewButton" type="button" class="cs-button" @click="stale = false">
            {{ text.reviewAgain }}
          </button>
        </div>
      </div>
      <div v-else-if="!rejecting" class="cs-buttons">
        <button
          type="button"
          class="cs-button cs-button--approve"
          :disabled="!form.valid"
          :aria-disabled="busy"
          @click="approve"
        >
          {{ hasEdits ? text.approveWithChanges : text.approve }}
        </button>
        <button
          ref="rejectButton"
          type="button"
          class="cs-button cs-button--reject"
          :aria-disabled="busy"
          @click="openReject"
        >
          {{ text.reject }}
        </button>
      </div>
      <div v-else class="cs-reject">
        <label class="cs-reject__label" :for="`${uid}-reason`">{{ text.reason }}</label>
        <textarea
          :id="`${uid}-reason`"
          ref="reasonField"
          v-model="reason"
          class="cs-input cs-input--multiline"
          rows="3"
          maxlength="4000"
          :readonly="busy"
          :aria-describedby="`${uid}-reason-hint`"
          @keydown.esc.prevent="cancelReject"
        />
        <p :id="`${uid}-reason-hint`" class="cs-hint">{{ text.reasonHint }}</p>
        <div class="cs-buttons">
          <button
            type="button"
            class="cs-button cs-button--reject-confirm"
            :aria-disabled="busy"
            @click="confirmReject"
          >
            {{ text.confirmReject }}
          </button>
          <button type="button" class="cs-button" :aria-disabled="busy" @click="cancelReject">
            {{ text.cancel }}
          </button>
        </div>
      </div>
    </div>
  </article>
</template>
