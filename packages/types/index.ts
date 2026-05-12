export const REDACTED_VALUE = '[REDACTED]'

export interface JsonPatchOperation {
  op: string
  path: string
  value?: unknown
  from?: string
}

export interface ResourceDiff {
  hasChanges: boolean
  jsonPatch?: JsonPatchOperation[]
}

export interface ChangeEvent {
  workspaceId: string
  clusterId: string
  eventId: string
  fingerprint: string
  namespace: string
  kind: string
  name: string
  timestamp: string
  changedPaths: string[]
  repeatCount: number
  sourceVersion: string
  redactionFlags: string[]
  diff?: ResourceDiff
}

export type DriftEvent = ChangeEvent

export function isChangeEvent(value: unknown): value is ChangeEvent {
  if (!isRecord(value)) {
    return false
  }

  return (
    isString(value.workspaceId) &&
    isString(value.clusterId) &&
    isString(value.eventId) &&
    isString(value.fingerprint) &&
    isString(value.namespace) &&
    isString(value.kind) &&
    isString(value.name) &&
    isString(value.timestamp) &&
    isStringArray(value.changedPaths) &&
    typeof value.repeatCount === 'number' &&
    Number.isInteger(value.repeatCount) &&
    isString(value.sourceVersion) &&
    isStringArray(value.redactionFlags) &&
    (value.diff === undefined || isResourceDiff(value.diff))
  )
}

function isResourceDiff(value: unknown): value is ResourceDiff {
  if (!isRecord(value) || typeof value.hasChanges !== 'boolean') {
    return false
  }

  if (value.jsonPatch === undefined) {
    return true
  }

  return Array.isArray(value.jsonPatch) && value.jsonPatch.every(isJsonPatchOperation)
}

function isJsonPatchOperation(value: unknown): value is JsonPatchOperation {
  return isRecord(value) && isString(value.op) && isString(value.path) && (value.from === undefined || isString(value.from))
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}
