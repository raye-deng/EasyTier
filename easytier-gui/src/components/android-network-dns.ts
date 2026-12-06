/** The app's split DNS rules point to a local nonzero TCP listener. */
export interface TcpForward {
  bind_ip: string
  bind_port: number
  dst_ip: string
  dst_port: number
  proto: string
}

export interface RuleKey {
  domain: string
  ipv4: boolean
}

export function readRuleKey(key: string): RuleKey {
  const ipv4 = key.endsWith('!v4')
  return { domain: ipv4 ? key.slice(0, -3) : key, ipv4 }
}

export function canonicalDomain(key: string): string {
  return readRuleKey(key).domain.toLowerCase().replace(/\.$/, '')
}

export function validDomain(value: string): boolean {
  const canonical = value.trim().replace(/\.$/, '')
  return canonical.length <= 253 && canonical.split('.').every(label =>
    /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label),
  )
}

/** The Rust handler restricts a query if ANY marked ancestor covers it. */
export function inheritedRule(key: string, rules: Readonly<Record<string, string>>, ignoreKey?: string): string | undefined {
  const child = canonicalDomain(key)
  return Object.keys(rules)
    .filter(rule => rule !== ignoreKey && readRuleKey(rule).ipv4 && (() => {
      const parent = canonicalDomain(rule)
      return parent !== child && (parent === '' || child.endsWith('.' + parent))
    })())
    .sort((a, b) => canonicalDomain(b).length - canonicalDomain(a).length)[0]
}

export function canonicalIp(ip: string): string | undefined {
  const value = ip.trim().replace(/^\[([^\]]+)\]$/, '$1')
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    const parts = value.split('.')
    if (parts.every(n => Number(n) <= 255 && String(Number(n)) === n))
      return value
  }
  if (value.includes(':') && /^[\da-f.:]+$/i.test(value)) {
    try {
      const host = new URL('http://[' + value + ']/').hostname
      if (host.startsWith('[') && host.endsWith(']'))
        return host.slice(1, -1)
    } catch { /* not an IPv6 address */ }
  }
}

export function isLoopback(ip: string): boolean {
  return /^127\./.test(ip) || ip === '::1'
}

export function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

export function endpoint(ip: string, port: number): string {
  const address = canonicalIp(ip) ?? ip
  return address.includes(':') ? '[' + address + ']:' + port : address + ':' + port
}

export function splitEndpoint(value: string): { ip: string; port: number; value: string } | undefined {
  const m = /^(?:\[([^\]]+)\]|([^:\s]+)):(\d+)$/.exec(value)
  if (!m)
    return undefined
  const ip = canonicalIp(m[1] ?? m[2])
  const port = Number(m[3])
  return ip && validPort(port) ? { ip, port, value: endpoint(ip, port) } : undefined
}

export function referencesTo(rules: Readonly<Record<string, string>>, value: string): string[] {
  const canonical = splitEndpoint(value)?.value
  return Object.entries(rules)
    .filter(([, target]) => target === value || !!canonical && splitEndpoint(target)?.value === canonical)
    .map(([key]) => key)
}

export function rewriteEndpoint(rules: Readonly<Record<string, string>>, from: string, to: string): Record<string, string> {
  const affected = new Set(referencesTo(rules, from))
  return Object.fromEntries(Object.entries(rules).map(([key, value]) => [key, affected.has(key) ? to : value]))
}

export function listenerAt(forwards: readonly TcpForward[], value: string): number {
  const canonical = splitEndpoint(value)?.value
  return forwards.findIndex(forward => forward.proto.toLowerCase() === 'tcp'
    && (endpoint(forward.bind_ip, forward.bind_port) === value
      || !!canonical && endpoint(forward.bind_ip, forward.bind_port) === canonical))
}

export function conflictingListener(forwards: readonly TcpForward[], ip: string, port: number, ignoreIndex: number): boolean {
  return forwards.some((forward, i) => {
    if (i === ignoreIndex || forward.proto.toLowerCase() !== 'tcp' || forward.bind_port !== port)
      return false
    const bindIp = canonicalIp(forward.bind_ip)
    return bindIp === ip || bindIp === '::' || (!ip.includes(':') && bindIp === '0.0.0.0')
  })
}
