<script setup lang="ts">
import { computed } from 'vue'

import { changedFields, formatValue } from '../format'
import { type Labels, resolveLabels } from '../labels'

const props = defineProps<{
  original: Record<string, unknown>
  current: Record<string, unknown>
  labels?: Partial<Labels>
}>()

const text = computed(() => resolveLabels(props.labels))
const fields = computed(() => changedFields(props.original, props.current))
</script>

<template>
  <div class="cs cs-diff">
    <p v-if="fields.length === 0" class="cs-diff__none">{{ text.noChanges }}</p>
    <dl v-else class="cs-diff__list">
      <div v-for="field in fields" :key="field" class="cs-diff__row">
        <dt class="cs-diff__field">{{ field }}</dt>
        <dd class="cs-diff__values">
          <del v-if="field in original" class="cs-diff__old">
            <span class="cs-visually-hidden"> {{ text.original }}: </span>{{ formatValue(original[field]) }}
          </del>
          <ins v-if="field in current" class="cs-diff__new">
            <span class="cs-visually-hidden"> {{ text.edited }}: </span>{{ formatValue(current[field]) }}
          </ins>
        </dd>
      </div>
    </dl>
  </div>
</template>
