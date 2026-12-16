<script setup lang="ts">
import { computed } from 'vue'

import { eventChanges, eventText, formatDateTime, formatValue } from '../format'
import { eventLabel, type Labels, resolveLabels } from '../labels'
import type { AuditEvent } from '../types'

const props = defineProps<{
  events: readonly AuditEvent[]
  labels?: Partial<Labels>
  locale?: string
}>()

const text = computed(() => resolveLabels(props.labels))
const entries = computed(() =>
  props.events.map((event, index) => ({
    key: `${index}-${event.type}`,
    event,
    changes: eventChanges(event.data),
    reason: eventText(event.data, 'reason'),
    error: eventText(event.data, 'error'),
  })),
)
</script>

<template>
  <ol class="cs cs-audit" role="list">
    <li v-for="{ key, event, changes, reason, error } in entries" :key="key" class="cs-audit__event">
      <p class="cs-audit__head">
        <span class="cs-audit__type">{{ eventLabel(text, event.type) }}</span>
        <!-- Leading spaces keep the words apart for screen readers; the layout spaces them with a gap. -->
        <span v-if="event.by" class="cs-audit__by"> {{ text.by }} {{ event.by }}</span>
        <time class="cs-audit__time" :datetime="event.at"> {{ formatDateTime(event.at, locale) }}</time>
      </p>
      <ul v-if="changes.length > 0" class="cs-audit__changes" role="list">
        <li v-for="change in changes" :key="change.key">
          <span class="cs-audit__field">{{ change.field }}</span>
          <del class="cs-diff__old">
            <span class="cs-visually-hidden"> {{ text.original }}: </span>{{ formatValue(change.from) }}
          </del>
          <ins class="cs-diff__new">
            <span class="cs-visually-hidden"> {{ text.edited }}: </span>{{ formatValue(change.to) }}
          </ins>
        </li>
      </ul>
      <p v-if="reason" class="cs-audit__detail">{{ text.rejectionReason }}: {{ reason }}</p>
      <p v-if="error" class="cs-audit__detail">{{ text.executionError }}: {{ error }}</p>
    </li>
  </ol>
</template>
