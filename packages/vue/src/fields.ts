import type { Labels } from './labels'
import type { Action, Edits } from './types'

/** How an editable argument is edited. */
export type FieldKind = 'number' | 'integer' | 'boolean' | 'choice' | 'text' | 'multiline' | 'json'

/** What the input holds: text for every kind except `boolean`. */
export type Draft = string | boolean

/** Drafts per action index, then per field. */
export type Drafts = Record<string, Draft>[]

export type Parsed = { ok: true; value: unknown } | { ok: false; error: keyof Labels }

type JsonType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The schema of one argument, from the action's JSON Schema of all arguments. */
function propertySchema(action: Action, field: string): Record<string, unknown> | undefined {
  const properties = action.schema?.properties
  const schema = isRecord(properties) ? properties[field] : undefined
  return isRecord(schema) ? schema : undefined
}

/** Choices a field is limited to, from `enum`. */
export function fieldChoices(action: Action, field: string): unknown[] | undefined {
  const choices = propertySchema(action, field)?.enum
  return Array.isArray(choices) ? choices : undefined
}

function schemaType(schema: Record<string, unknown> | undefined): JsonType | undefined {
  // `["number", "null"]` and `anyOf: [{type: "number"}, {type: "null"}]` both mean an optional number.
  const declared: unknown[] = Array.isArray(schema?.type)
    ? schema.type
    : schema?.type !== undefined
      ? [schema.type]
      : Array.isArray(schema?.anyOf)
        ? schema.anyOf.map((option: unknown) => (isRecord(option) ? option.type : undefined))
        : []
  return declared.find((type): type is JsonType => typeof type === 'string' && type !== 'null')
}

function valueType(value: unknown): JsonType {
  // A field that is editable but missing from the arguments is edited as text.
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  // A whole number may still be meant as a decimal, so it is not narrowed to `integer`.
  return typeof value as JsonType
}

/** Picks the input for a field: from its schema when the server sent one, otherwise from its current value. */
export function fieldKind(action: Action, field: string): FieldKind {
  if (fieldChoices(action, field)) return 'choice'
  const value = action.args[field]
  const type = schemaType(propertySchema(action, field)) ?? valueType(value)
  switch (type) {
    case 'number':
    case 'integer':
    case 'boolean':
      return type
    case 'string':
    case 'null':
      return typeof value === 'string' && value.includes('\n') ? 'multiline' : 'text'
    default:
      return 'json'
  }
}

/** The input's starting content for a value. */
export function toDraft(kind: FieldKind, value: unknown): Draft {
  switch (kind) {
    case 'boolean':
      return value === true
    case 'choice':
      return JSON.stringify(value)
    case 'json':
      return JSON.stringify(value, null, 2)
    case 'number':
    case 'integer':
      return typeof value === 'number' ? String(value) : ''
    default:
      return typeof value === 'string' ? value : ''
  }
}

/** Reads an input back into the value that will be sent. Numeric inputs give numbers. */
export function parseDraft(kind: FieldKind, draft: Draft): Parsed {
  if (typeof draft === 'boolean') return { ok: true, value: draft }
  switch (kind) {
    case 'number':
    case 'integer': {
      const value = draft.trim() === '' ? NaN : Number(draft)
      if (!Number.isFinite(value)) return { ok: false, error: 'invalidNumber' }
      if (kind === 'integer' && !Number.isInteger(value)) return { ok: false, error: 'invalidInteger' }
      return { ok: true, value }
    }
    case 'choice':
    case 'json':
      try {
        return { ok: true, value: JSON.parse(draft) as unknown }
      } catch {
        return { ok: false, error: 'invalidJson' }
      }
    default:
      return { ok: true, value: draft }
  }
}

/** Deep equality for JSON values. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && sameValue(a[key], b[key]))
  }
  return false
}

/** Fresh drafts for every editable field of every action. */
export const initialDrafts = (actions: readonly Action[]): Drafts =>
  actions.map((action) =>
    Object.fromEntries(action.editable.map((field) => [field, toDraft(fieldKind(action, field), action.args[field])])),
  )

export interface FormState {
  /** Only the fields whose value differs from what would run now. */
  edits: Edits
  /** Arguments that will run if approved as the form stands, per action. */
  current: Record<string, unknown>[]
  /** Validation message key per action, then per field. */
  errors: Partial<Record<string, keyof Labels>>[]
  valid: boolean
}

export function formState(actions: readonly Action[], drafts: Drafts): FormState {
  const edits: Edits = {}
  const errors: FormState['errors'] = []
  const current = actions.map((action, index) => {
    const args = { ...action.args }
    const fieldErrors: Partial<Record<string, keyof Labels>> = {}
    for (const field of action.editable) {
      const draft = drafts[index]?.[field]
      if (draft === undefined) continue
      const kind = fieldKind(action, field)
      // An untouched input is never an edit, even when it would not read back to the same value.
      if (draft === toDraft(kind, action.args[field])) continue
      const parsed = parseDraft(kind, draft)
      if (!parsed.ok) {
        fieldErrors[field] = parsed.error
      } else if (!sameValue(parsed.value, action.args[field])) {
        args[field] = parsed.value
        edits[String(index)] = { ...edits[String(index)], [field]: parsed.value }
      }
    }
    errors.push(fieldErrors)
    return args
  })
  return { edits, current, errors, valid: errors.every((fieldErrors) => Object.keys(fieldErrors).length === 0) }
}
