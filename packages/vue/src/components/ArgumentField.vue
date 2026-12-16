<script setup lang="ts">
import { computed } from 'vue'

import type { Draft, FieldKind } from '../fields'
import { formatValue } from '../format'

const props = defineProps<{
  id: string
  kind: FieldKind
  choices: unknown[] | undefined
  disabled: boolean
  describedby: string | undefined
}>()
const model = defineModel<Draft>({ required: true })

const text = computed({
  get: () => (typeof model.value === 'string' ? model.value : ''),
  set: (value: string) => (model.value = value),
})
const checked = computed({
  get: () => model.value === true,
  set: (value: boolean) => (model.value = value),
})
const attrs = computed(() => ({
  id: props.id,
  disabled: props.disabled,
  'aria-describedby': props.describedby,
  'aria-invalid': props.describedby ? true : undefined,
}))
</script>

<template>
  <input v-if="kind === 'boolean'" v-model="checked" v-bind="attrs" class="cs-checkbox" type="checkbox" />
  <select v-else-if="kind === 'choice'" v-model="text" v-bind="attrs" class="cs-input">
    <option v-for="choice in choices" :key="JSON.stringify(choice)" :value="JSON.stringify(choice)">
      {{ formatValue(choice) }}
    </option>
  </select>
  <textarea
    v-else-if="kind === 'multiline' || kind === 'json'"
    v-model="text"
    v-bind="attrs"
    class="cs-input cs-input--multiline"
    :class="{ 'cs-input--code': kind === 'json' }"
    rows="4"
    spellcheck="false"
  />
  <!-- Numbers use a text input: type="number" drops what the reviewer typed when it does not parse, so it could not be flagged. -->
  <input
    v-else-if="kind === 'number' || kind === 'integer'"
    v-model="text"
    v-bind="attrs"
    class="cs-input cs-input--number"
    type="text"
    :inputmode="kind === 'integer' ? 'numeric' : 'decimal'"
    autocomplete="off"
  />
  <input v-else v-model="text" v-bind="attrs" class="cs-input" type="text" autocomplete="off" />
</template>
