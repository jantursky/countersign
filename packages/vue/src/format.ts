import { sameValue } from './fields'

/** An argument value as the reviewer reads it: strings as they are, everything else as JSON. */
export const formatValue = (value: unknown): string =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2)

/** Values that read better as a block of preformatted text. */
export const isBlock = (value: unknown): boolean =>
  (typeof value === 'object' && value !== null) || (typeof value === 'string' && value.includes('\n'))

export const formatDateTime = (iso: string, locale: string | undefined): string => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? iso
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** Fields whose value differs between two argument sets, in the order they first appear. */
export const changedFields = (original: Record<string, unknown>, current: Record<string, unknown>): string[] =>
  [...new Set([...Object.keys(original), ...Object.keys(current)])].filter(
    (key) => !sameValue(original[key], current[key]),
  )

export interface FieldChange {
  key: string
  field: string
  from: unknown
  to: unknown
}

/** Reads the `{index: {field: {from, to}}}` edits an `approved` or `revised` event records. */
export function eventChanges(data: Record<string, unknown>): FieldChange[] {
  const edits = data.edits
  if (typeof edits !== 'object' || edits === null) return []
  return Object.entries(edits).flatMap(([index, fields]: [string, unknown]) =>
    typeof fields === 'object' && fields !== null
      ? Object.entries(fields).map(([field, change]: [string, unknown]) => {
          const { from, to } =
            typeof change === 'object' && change !== null ? (change as { from?: unknown; to?: unknown }) : {}
          return { key: `${index}.${field}`, field, from, to }
        })
      : [],
  )
}

/** A string from an event's data, such as the rejection reason or the execution error. */
export const eventText = (data: Record<string, unknown>, key: string): string | undefined =>
  typeof data[key] === 'string' ? data[key] : undefined
