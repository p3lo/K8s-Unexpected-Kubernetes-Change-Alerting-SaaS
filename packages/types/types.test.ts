import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

import { REDACTED_VALUE, isChangeEvent } from './index'

const fixturePath = join(import.meta.dir, '..', '..', 'backend', 'test', 'fixtures', 'change-event.acme-dev.kind-local.payments.deployment-api.json')

describe('canonical change event fixture', () => {
  test('matches the shared TypeScript contract', async () => {
    const fixture = JSON.parse(await readFile(fixturePath, 'utf8'))

    expect(isChangeEvent(fixture)).toBe(true)
    expect(fixture.workspaceId).toBe('acme-dev')
    expect(fixture.clusterId).toBe('kind-local')
    expect(fixture.namespace).toBe('payments')
    expect(fixture.kind).toBe('Deployment')
    expect(fixture.name).toBe('api')
    expect(fixture.changedPaths).toEqual([
      '/spec/replicas',
      '/spec/template/spec/containers/0/image',
      '/spec/template/spec/containers/0/env/0/value',
    ])
    expect(fixture.redactionFlags).toEqual([
      '/spec/template/spec/containers/0/env/0/value',
    ])

    const redactedPatch = fixture.diff?.jsonPatch?.find(
      (operation: { path: string }) => operation.path === '/spec/template/spec/containers/0/env/0/value',
    )

    expect(redactedPatch?.value).toBe(REDACTED_VALUE)
  })
})
