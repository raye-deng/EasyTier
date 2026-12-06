// Keep route drafting independent from the running VPN and its current routing table.
export interface Cidr {
  text: string
  prefix: number
  first: number
  last: number
}

export function parseRouteCidr(value: string, hostAllowed = false): Cidr | undefined {
  const input = value.trim()
  const match = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})(?:\/(0|[1-9]\d?))?$/.exec(input)
  if (!match || (match[5] === undefined && !hostAllowed)) return
  const octets = match.slice(1, 5).map(Number)
  const prefix = match[5] === undefined ? 32 : Number(match[5])
  if (octets.some(n => n > 255) || prefix > 32) return
  const first = octets.reduce((n, b) => n * 256 + b, 0)
  const length = 2 ** (32 - prefix)
  if (first % length !== 0) return
  return { text: `${octets.join('.')}/${prefix}`, prefix, first, last: first + length - 1 }
}

export function splitAnnouncement(value: string) {
  const parts = value.split('->')
  return { original: parts[0] ?? '', mapped: parts[1] ?? '', validShape: parts.length <= 2 }
}

export function overlapRoute(a: Cidr, b: Cidr) {
  return a.first <= b.last && b.first <= a.last
}

export interface RouteModel {
  peer_id: number
  next_hop_peer_id: number
  cost: number
  proxy_cidrs?: string[]
  hostname?: string
}

export interface DiscoveredRoute {
  key: string
  cidr: string
  peerId: string
  source: string
  nextHop?: string
  canOpenPeer: boolean
}

export function discoveredRoutes(routes: RouteModel[], peerRoutes: RouteModel[], localPeerId?: number) {
  // Peer lists and routing snapshots need not become available at the same time.
  const all = new Map([...routes, ...peerRoutes].map(r => [r.peer_id, r]))
  const clickable = new Set(peerRoutes.filter(r => r.cost > 0).map(r => r.peer_id))
  const rows = new Map<string, DiscoveredRoute>()
  for (const route of all.values()) {
    if (route.peer_id === localPeerId || !(route.cost > 0)) continue
    const peerId = String(route.peer_id)
    const source = route.hostname || peerId
    const hop = route.next_hop_peer_id
    const nextHop = hop > 0 ? all.get(hop)?.hostname || String(hop) : undefined
    for (const raw of route.proxy_cidrs ?? []) {
      if (!raw) continue
      const cidr = parseRouteCidr(raw, true)?.text ?? raw
      const key = JSON.stringify([peerId, cidr])
      rows.set(key, { key, peerId, source, nextHop, cidr, canOpenPeer: clickable.has(route.peer_id) })
    }
  }
  return [...rows.values()].sort((a, b) => a.cidr.localeCompare(b.cidr, undefined, { numeric: true }) || a.source.localeCompare(b.source))
}

export function rekeyRouteRestriction<T>(restrictions: Record<string, T> | undefined, oldKey: string, newKey?: string) {
  if (!restrictions || !Object.hasOwn(restrictions, oldKey) || oldKey === newKey) return restrictions
  const next = { ...restrictions }
  if (newKey !== undefined) next[newKey] = next[oldKey]
  delete next[oldKey]
  return next
}
