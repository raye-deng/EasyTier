import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discoveredRoutes, overlapRoute, parseRouteCidr, rekeyRouteRestriction, splitAnnouncement } from './android-network-routes.ts'

test('valid IPv4 CIDRs retain /0 and /32 while input must be a network prefix', () => {
  for (const input of ['256.0.0.0/24', '192.0.2.53/24', '192.0.2.0/33', '192.0.2.0/-1', '0.1.0.0/0', '192.000.2.0/24', '2001:db8::/32', '192.0.2.53'])
    assert.equal(parseRouteCidr(input), undefined, input)
  assert.equal(parseRouteCidr('192.0.2.53', true)?.text, '192.0.2.53/32')
  assert.deepEqual(parseRouteCidr(' 0.0.0.0/0 '), { text: '0.0.0.0/0', prefix: 0, first: 0, last: 2 ** 32 - 1 })
  assert.equal(parseRouteCidr('255.255.255.255/32')?.first, 2 ** 32 - 1)
})

test('overlap includes nested networks and excludes adjacent ones', () => {
  assert.equal(overlapRoute(parseRouteCidr('192.0.2.0/24'), parseRouteCidr('192.0.2.0/26')), true)
  assert.equal(overlapRoute(parseRouteCidr('192.0.2.0/25'), parseRouteCidr('192.0.2.128/25')), false)
})

test('retains same-prefix announcements per source and normalizes host routes only for display', () => {
  const a = { peer_id: 4, next_hop_peer_id: 3, cost: 2, hostname: 'A', proxy_cidrs: ['192.0.2.0/24', '192.0.2.0/24', '192.0.2.53'] }
  const b = { peer_id: 3, next_hop_peer_id: 3, cost: 1, hostname: 'B', proxy_cidrs: ['192.0.2.0/24'] }
  const own = { peer_id: 8, next_hop_peer_id: 8, cost: 1, hostname: 'Self', proxy_cidrs: ['203.0.113.0/24'] }
  const dead = { peer_id: 9, next_hop_peer_id: 0, cost: 0, hostname: 'Disconnected', proxy_cidrs: ['198.51.100.0/24'] }
  const rows = discoveredRoutes([a, b, own, dead], [a], own.peer_id)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.map(r => [r.cidr, r.peerId, r.source, r.nextHop, r.canOpenPeer]), [
    ['192.0.2.0/24', '4', 'A', 'B', true],
    ['192.0.2.0/24', '3', 'B', 'B', false],
    ['192.0.2.53/32', '4', 'A', 'B', true],
  ])
  assert.equal(new Set(rows.map(r => r.key)).size, 3)
  assert.equal(a.proxy_cidrs[2], '192.0.2.53')
})

test('mapped announcements remain intact and editing or removing one transfers only its access limits', () => {
  const old = '192.0.2.0/24->198.51.100.0/24'
  const updated = '192.0.2.0/24->203.0.113.0/24'
  assert.deepEqual(splitAnnouncement(old), { original: '192.0.2.0/24', mapped: '198.51.100.0/24', validShape: true })
  const mine = { addresses: ['192.0.2.10'] }
  const other = { addresses: [] }
  const input = { [old]: mine, '198.51.100.0/24': other }
  assert.equal(rekeyRouteRestriction(input, old, old), input)
  assert.deepEqual(rekeyRouteRestriction(input, old, updated), { [updated]: mine, '198.51.100.0/24': other })
  assert.deepEqual(rekeyRouteRestriction(input, old), { '198.51.100.0/24': other })
  assert.equal(input[old], mine)
  assert.equal(rekeyRouteRestriction(undefined, old), undefined)
})
