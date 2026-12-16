import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { mount } from '@vue/test-utils'
import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { describe, expect, it } from 'vitest'

import { ApprovalCard, createApprovalsClient } from '../src'
import { createFakeServer } from './server'

// The frozen wire contract, shared with the Python router's tests.
const protocol = resolve(import.meta.dirname, '../../../protocol')
const schema = JSON.parse(readFileSync(resolve(protocol, 'approval.schema.json'), 'utf8')) as { $id: string }
const fixture = (name: string): unknown => JSON.parse(readFileSync(resolve(protocol, 'fixtures', name), 'utf8'))

const ajv = new Ajv2020({ strict: true, allErrors: true })
addFormats(ajv)
ajv.addSchema(schema)
const validator = (definition: string) => {
  const validate = ajv.getSchema(`${schema.$id}#/$defs/${definition}`)
  if (!validate) throw new Error(`No definition ${definition}`)
  return (value: unknown) => {
    const valid = validate(value)
    return valid ? [] : (validate.errors ?? [])
  }
}

describe('protocol fixtures', () => {
  // Fixture files are named after the definition they are an example of: Approval.pending.json is an Approval.
  const files = readdirSync(resolve(protocol, 'fixtures')).filter((name) => name.endsWith('.json'))

  it.each(files)('%s matches its definition', (name) => {
    expect(validator(name.split('.')[0]!)(fixture(name))).toEqual([])
  })
})

describe('the client against the contract', () => {
  const approval = fixture('Approval.pending.json') as Parameters<typeof createFakeServer>[0][number]

  it('reads an ApprovalList and an Approval', async () => {
    const server = createFakeServer([approval])
    server.queued.push(() => Response.json(fixture('ApprovalList.pending.json')))
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    const items = await client.list({ status: ['pending'] })
    expect(items.map(validator('Approval'))).toEqual([[]])
    expect(validator('Approval')(await client.get(approval.id))).toEqual([])
  })

  it('sends the ApproveRequest the card produces for "edit 180 to 120"', async () => {
    const card = mount(ApprovalCard, { props: { approval } })
    await card.find('input').setValue('120')
    await card.find('.cs-button--approve').trigger('click')
    const [edits] = card.emitted<[Record<string, Record<string, unknown>>]>('approve')![0]!

    const server = createFakeServer([approval])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    const approved = await client.approve(approval.id, { version: approval.version, edits })
    const body = server.requests[0]!.body
    expect(validator('ApproveRequest')(body)).toEqual([])
    expect(body).toEqual(fixture('ApproveRequest.edited.json'))
    expect(validator('Approval')(approved)).toEqual([])
  })

  it('sends a RejectRequest with the reason', async () => {
    const server = createFakeServer([approval])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    const rejected = await client.reject(approval.id, { version: 1, reason: 'Ask for a photo first.' })
    const body = server.requests[0]!.body
    expect(validator('RejectRequest')(body)).toEqual([])
    expect(body).toEqual(fixture('RejectRequest.reason.json'))
    expect(validator('Approval')(rejected)).toEqual([])
  })

  it('reads the Error shape of a 409', async () => {
    const server = createFakeServer([fixture('Approval.done.json') as typeof approval])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    await expect(client.approve(approval.id, { version: 1 })).rejects.toMatchObject({ status: 409 })
    expect(validator('Error')({ detail: 'Approval changed since it was loaded.' })).toEqual([])
  })
})
