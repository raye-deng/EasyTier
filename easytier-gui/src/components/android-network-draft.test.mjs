import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedNetworkFields, cloneNetworkProfile, mergeNetworkDraft } from './android-network-draft.ts'

const profile = () => ({
  instance_id: 'test-profile',
  split_dns: { 'parent.example.!v4': '127.0.0.1:5301', 'child.parent.example.': '127.0.0.1:5301' },
  proxy_cidrs: ['198.51.100.0/24->203.0.113.0/24'],
  proxy_cidr_allow: { '198.51.100.0/24->203.0.113.0/24': { addresses: ['192.0.2.13'] } },
  routes: ['192.0.2.0/24'],
  peer_urls: ['tcp://192.0.2.59:11010'],
  acl: { fake: 'retained' },
})
test('unchanged or reordered rule keys do not generate edits', () => {
  const a = profile()
  const b = cloneNetworkProfile(a)
  b.split_dns = Object.fromEntries(Object.entries(b.split_dns).reverse())
  assert.deepEqual(changedNetworkFields(a, b), [])
  assert.deepEqual(mergeNetworkDraft(a, a, b), a)
})
test('one-rule edit preserves concurrent unrelated settings and subnet mapping', () => {
  const original = profile(), latest = profile(), draft = profile()
  latest.peer_urls.push('tcp://192.0.2.63:11010')
  draft.split_dns['child.parent.example.'] = '127.0.0.1:5302'
  const after = mergeNetworkDraft(original, latest, draft)
  assert.deepEqual(after, { ...latest, split_dns: draft.split_dns })
  assert.equal(after.split_dns['parent.example.!v4'], '127.0.0.1:5301')
})
test('same-field concurrent change and cross-profile commits are blocked', () => {
  const a = profile(), fresh = profile(), edit = profile()
  fresh.routes = []
  edit.routes = ['203.0.113.0/24']
  assert.throws(() => mergeNetworkDraft(a, fresh, edit))
  fresh.instance_id = 'other'
  assert.throws(() => mergeNetworkDraft(a, fresh, edit))
})
