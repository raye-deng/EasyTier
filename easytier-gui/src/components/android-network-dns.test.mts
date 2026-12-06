import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canonicalDomain, canonicalIp, conflictingListener, endpoint, inheritedRule, isLoopback,
  listenerAt, readRuleKey, referencesTo, rewriteEndpoint, splitEndpoint, validDomain, validPort,
} from './android-network-dns.ts'

const targets = ['127.0.0.1:5301', '127.0.0.1:5302', '[::1]:5303']
const seed = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [
  `demo-${i}.example.${i % 2 ? '!v4' : ''}`, targets[i % targets.length],
]))
const rules = { ...seed, 'office.example.!v4': targets[0], 'app.office.example.': targets[1] }
const listener = { bind_ip: '127.0.0.1', bind_port: 5301, dst_ip: '192.0.2.53', dst_port: 53, proto: 'tcp' }

test('literal suffix marker and ancestor restriction are separate policies', () => {
  assert.deepEqual(readRuleKey('office.example.!v4'), { domain: 'office.example.', ipv4: true })
  assert.equal(canonicalDomain('Office.Example.!v4'), 'office.example')
  assert.equal(inheritedRule('app.office.example.', rules), 'office.example.!v4')
  assert.equal(inheritedRule('bad-office.example.', rules), undefined)
  assert.equal(inheritedRule('office.example.!v4', rules), undefined)
  assert.equal(inheritedRule('app.office.example.', rules, 'office.example.!v4'), undefined)
  assert.equal(inheritedRule('deep.app.office.example.', { ...rules, 'app.office.example.!v4': targets[1] }), 'app.office.example.!v4')
  assert.equal(validDomain('single-label'), true)
  assert.equal(validDomain('app.office.example.'), true)
  assert.equal(validDomain('https://office.example'), false)
})

test('rewriting one shared endpoint preserves exact unrelated keys, case, rules, and listeners', () => {
  const snapshot = JSON.stringify(rules)
  const actual = rewriteEndpoint(rules, targets[0], '127.0.0.1:5401')
  assert.deepEqual(Object.keys(actual), Object.keys(rules))
  assert.equal(JSON.stringify(rules), snapshot)
  assert.equal(referencesTo(actual, targets[0]).length, 0)
  assert.equal(referencesTo(actual, '127.0.0.1:5401').length, referencesTo(rules, targets[0]).length)
  for (const [key, oldTarget] of Object.entries(rules)) {
    if (oldTarget !== targets[0]) assert.equal(actual[key], oldTarget)
  }
  assert.equal(actual['office.example.!v4'], '127.0.0.1:5401')
  assert.equal(actual['app.office.example.'], targets[1])
  assert.equal(listenerAt([{ ...listener, proto: 'udp' }, listener], targets[0]), 1)
  assert.equal(listenerAt([{ ...listener, proto: 'udp' }], targets[0]), -1)
  assert.equal(conflictingListener([listener], '127.0.0.1', 5301, 0), false)
  assert.equal(conflictingListener([{ ...listener, bind_ip: '0.0.0.0' }], '127.0.0.1', 5301, -1), true)
})

test('loopback validation accepts IPv4 and IPv6 without accepting nonloopback or zero ports', () => {
  assert.equal(canonicalIp('0:0:0:0:0:0:0:1'), '::1')
  assert.equal(canonicalIp('127.1'), undefined)
  assert.equal(canonicalIp('127.00.0.1'), undefined)
  assert.equal(canonicalIp('192.0.2.999'), undefined)
  assert.equal(endpoint('::1', 5303), targets[2])
  assert.equal(splitEndpoint('[0:0:0:0:0:0:0:1]:5303')?.value, targets[2])
  assert.equal(splitEndpoint('127.0.0.1:0'), undefined)
  assert.equal(splitEndpoint('127.0.0.1:65536'), undefined)
  assert.equal(isLoopback('127.0.0.1'), true)
  assert.equal(isLoopback('::1'), true)
  assert.equal(isLoopback('192.0.2.53'), false)
  assert.equal(validPort(53.1), false)
})
