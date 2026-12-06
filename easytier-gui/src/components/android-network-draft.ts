import type { NetworkTypes } from 'easytier-frontend-lib'

type Profile = NetworkTypes.NetworkConfig
const fields = ['enable_magic_dns', 'split_dns', 'port_forwards', 'enable_manual_routes', 'routes', 'proxy_cidrs', 'proxy_cidr_allow'] as const
type Field = typeof fields[number]
function comparable(field: Field, value: Profile[Field]): unknown {
  if (field === 'enable_magic_dns' || field === 'enable_manual_routes') return value ?? false
  if (field === 'split_dns' || field === 'proxy_cidr_allow') {
    return Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b))
  }
  return value ?? []
}

export function changedNetworkFields(base: Profile, draft: Profile) {
  return fields.filter(key => JSON.stringify(comparable(key, base[key])) !== JSON.stringify(comparable(key, draft[key])))
}

// Work on a plain clone. Never normalize/reconstruct unrelated fields during structured editing.
export function cloneNetworkProfile(profile: Profile): Profile {
  return JSON.parse(JSON.stringify(profile))
}

export function mergeNetworkDraft(original: Profile, latest: Profile, draft: Profile): Profile {
  if (original.instance_id !== latest.instance_id || draft.instance_id !== latest.instance_id)
    throw new Error('Profile mismatch')
  const changed = changedNetworkFields(original, draft)
  const concurrent = changedNetworkFields(original, latest)
  if (changed.some(key => concurrent.includes(key))) throw new Error('Saved profile changed')
  const result = cloneNetworkProfile(latest)
  const working = cloneNetworkProfile(draft)
  for (const key of changed) Object.assign(result, { [key]: working[key] })
  return result
}
