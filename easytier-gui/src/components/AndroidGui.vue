<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Api, Config, ConfigEditDialog, NetworkTypes, Utils } from 'easytier-frontend-lib'
import type { AndroidVpnView } from '../composables/mobile_vpn'
import easyTierLinkMark from './et-link-mark.webp'
import AndroidNetworkDns from './AndroidNetworkDns.vue'
import AndroidNetworkRoutes from './AndroidNetworkRoutes.vue'
import { changedNetworkFields, cloneNetworkProfile, mergeNetworkDraft } from './android-network-draft'
import './android-gui.css'

type Tab = 'home' | 'networks' | 'peers' | 'settings'
type Page = 'network' | 'peers' | 'peer' | 'config' | 'advanced' | 'logs' | 'picker' | 'dns' | 'routes'
interface Screen { page: Page; id?: string; peer?: string }
interface Entry { id: string; running: boolean; meta?: Api.NetworkMeta }
const props = defineProps<{
  api: Api.RemoteClient & {
    get_saved_local_profile?: (id: string) => Promise<NetworkTypes.NetworkConfig | null>
    save_local_profile_without_restart?: (expected: NetworkTypes.NetworkConfig, config: NetworkTypes.NetworkConfig) => Promise<void>
  }
  vpn: () => AndroidVpnView
  retryVpn: (id: string) => Promise<void>
  copy: (value: string) => Promise<void>
}>()
const emit = defineEmits<{
  about: []; language: []; server: []; logLevel: [MouseEvent]
}>()
const instance = defineModel<string>()
const { locale } = useI18n()
const zh = computed(() => /^cn|^zh/.test(locale.value))
const w = (en: string, cn: string) => zh.value ? cn : en
const natName = (value?: number) => value == null ? '—' : (['Unknown', 'Open Internet', 'No PAT', 'Full Cone', 'Restricted Cone', 'Port Restricted Cone', 'Symmetric', 'Symmetric UDP Firewall', 'Symmetric (increasing)', 'Symmetric (decreasing)'][value] ?? String(value))
const tab = ref<Tab>('home')
const tabs = computed(() => [
  { id: 'home' as const, icon: 'home', name: w('Overview','概览') },
  { id: 'networks' as const, icon: 'folder', name: w('Networks','网络') },
  { id: 'peers' as const, icon: 'sitemap', name: w('Peers','节点') },
  { id: 'settings' as const, icon: 'cog', name: w('Settings','设置') },
])
const stack = ref<Screen[]>([])
const screen = computed(() => stack.value.at(-1))
const draft = ref<NetworkTypes.NetworkConfig>()
const servicesDraft = ref<NetworkTypes.NetworkConfig>()
const servicesBase = shallowRef<NetworkTypes.NetworkConfig>()
const servicesRuntime = shallowRef<NetworkTypes.NetworkConfig>()
const servicesWritable = ref(false)
const servicesReview = ref(false)
const dnsPanel = ref<{back(): boolean; hasUnstagedEdits?: () => boolean}>()
const routePanel = ref<{back(): boolean; hasUnstagedEdits?: () => boolean}>()
const servicesPage = computed(() => screen.value?.page === 'dns' || screen.value?.page === 'routes')
const servicesDirty = computed(() => servicesDraft.value && servicesBase.value
  ? changedNetworkFields(servicesBase.value, servicesDraft.value) : [])
const servicesPending = computed(() => servicesBase.value && servicesRuntime.value
  ? changedNetworkFields(servicesRuntime.value, servicesBase.value) : [])
const serviceChangeLabels = computed(() => [...new Set([
  ...servicesDirty.value, ...servicesPending.value,
].map(key => ({
  enable_magic_dns: w('Use EasyTier DNS','使用 EasyTier DNS'),
  split_dns: w('Split DNS rules','DNS 分流规则'),
  port_forwards: w('DNS forwarding endpoints','DNS 转发入口'),
  enable_manual_routes: w('Manual routes','本机手动路由'),
  routes: w('Manual routes','本机手动路由'),
  proxy_cidrs: w('Local subnet advertisements','本机子网宣告'),
  proxy_cidr_allow: w('Keep existing access restrictions','保留已有访问限制'),
})[key]))])
const configDialog = ref(false)
const advancedGroup = ref<'network'|'ports'|'acl'>()
const unmask = ref(false)
const peerUrls = ref('')
const exportMode = NetworkTypes.NetworkingMethod
const peerText = computed({
  get: () => peerUrls.value,
  set: (value:string) => {
    peerUrls.value = value
    if (draft.value) draft.value.peer_urls = value.split(/\r?\n/).map(v => v.trim()).filter(Boolean)
  },
})
watch(draft, value => {
  peerUrls.value = (value?.peer_urls ?? []).join('\n')
  unmask.value = false
})
const fileInput = ref<HTMLInputElement>()
const panel = ref<HTMLElement>()
const left = ref<HTMLElement>()
const entries = shallowRef<Entry[]>([])
const info = shallowRef<NetworkTypes.NetworkInstanceRunningInfo>()
const vpn = shallowRef(props.vpn())
const ready = ref(false)
const busy = ref(false)
const issue = ref('')
const note = ref('')
const hasQueryError = ref(false)
const missingUpdate = ref(false)
const query = ref('')
const filter = ref<'all'|'direct'|'relay'>('all')
const theme = ref<'system'|'light'|'dark'>('system')
const fold = ref<{ x:number; width:number; height:number; horizontal:boolean }>()
const viewWidth = ref(window.innerWidth)
const viewHeight = ref(window.innerHeight)
const wide = computed(() => {
  const f = fold.value
  return viewWidth.value >= 600 && viewHeight.value >= 390 && !f?.horizontal
    && (!f || (f.x >= 280 && viewWidth.value - f.x - f.width >= 280))
})
const rail = computed(() => wide.value && viewWidth.value >= 710 && (!fold.value || fold.value.x >= 330))
const cols = computed(() => {
  if (!wide.value || !fold.value) return {}
  return { '--et-fold-left': `${fold.value.x - (rail.value ? 68 : 0)}px`, '--et-fold-gap': `${Math.max(1, fold.value.width)}px` }
})
const running = (id?: string) => entries.value.some(n => n.id === id && n.running)
const entry = computed(() => entries.value.find(n => n.id === instance.value))
const activeId = computed(() => screen.value?.id ?? instance.value)
const activeEntry = computed(() => entries.value.find(n => n.id === activeId.value))
const serviceSnapshot = computed(() => vpn.value.snapshot?.id === activeId.value ? vpn.value.snapshot : undefined)
const vpnDnsState = computed(() => {
  if (!activeEntry.value?.running) return 'inactive' as const
  if (!serviceSnapshot.value) return 'unknown' as const
  if (servicesPending.value.includes('split_dns') || servicesPending.value.includes('port_forwards')
    || servicesPending.value.includes('enable_magic_dns')) return 'pending' as const
  if (servicesBase.value?.enable_magic_dns)
    return serviceSnapshot.value.dns === '100.100.100.101' ? 'applied' as const : 'pending' as const
  return serviceSnapshot.value.dns ? 'pending' as const : 'disabled' as const
})
const peerSubnets = computed(() => {
  const route = info.value?.peer_route_pairs?.find(pair => String(pair.route?.peer_id) === screen.value?.peer)?.route
  const next = info.value?.peer_route_pairs?.find(pair => pair.route?.peer_id === route?.next_hop_peer_id)?.route
  return { cidrs: route?.proxy_cidrs ?? [], next: next?.hostname || (route?.next_hop_peer_id ? String(route.next_hop_peer_id) : '') }
})
const name = (e?: Entry) => e?.meta?.network_name || e?.id || w('Select a network','选择网络')
const isEditable = (e?: Entry) => !!e?.meta && Api.ConfigFilePermission.isEditable(e.meta.config_permission)
const canStop = (e?: Entry) => !!e?.meta && Api.ConfigFilePermission.isDeletable(e.meta.config_permission)
const ip = computed(() => info.value?.my_node_info?.virtual_ipv4?.address ? Utils.ipv4InetToString(info.value.my_node_info.virtual_ipv4).split('/')[0] : '—')
const attached = computed(() => !!entry.value && vpn.value.attached.includes(entry.value.id))
const noTun = ref(false)
watch(activeId, async (id, _old, onCleanup) => {
  noTun.value = false
  if (!id) return
  let valid = true
  onCleanup(() => { valid = false })
  try { const config = await props.api.get_network_config(id); if (valid) noTun.value = !!config.no_tun }
  catch { /* a new draft has no persisted configuration */ }
}, { immediate: true })
const runningWithoutTun = computed(() => noTun.value && !!entry.value?.running)
const permissionDenied = computed(() => vpn.value.permissionDenied && !!entry.value?.running && !attached.value)
const starting = computed(() => busy.value || (!!entry.value?.running && !runningWithoutTun.value && !attached.value && !permissionDenied.value && !info.value?.error_msg && !vpn.value.error))
function bytes(n: number | undefined) {
  if (n === undefined) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / 1024 ** 2).toFixed(2)} MiB`
}
const num = (val: number | string | undefined) => val != null && val !== '' && Number.isFinite(Number(val)) ? Number(val) : undefined
const min = (values: (number | undefined)[]) => {
  const present = values.filter((val): val is number => val !== undefined)
  return present.length ? Math.min(...present) : undefined
}
const sum = (values: (number | undefined)[]) => values.some(v => v !== undefined) ? values.reduce<number>((a,b) => a + (b ?? 0), 0) : undefined
const peerRows = computed(() => (info.value?.peer_route_pairs ?? []).filter(({ route }) => route?.cost > 0).map(({ route, peer }) => {
  const conns = peer?.conns ?? []
  const delay = min(conns.map(conn => { const n = num(conn.stats?.latency_us); return n == null ? undefined : n / 1000 }))
  const rawLoss = min(conns.map(conn => num(conn.loss_rate)))
  return {
    key: String(route.peer_id), title: route.hostname || String(route.peer_id),
    address: typeof route.ipv4_addr === 'string' ? route.ipv4_addr : route.ipv4_addr?.address ? Utils.ipv4InetToString(route.ipv4_addr).split('/')[0] : '',
    direct: route.cost === 1, delay, loss: rawLoss == null ? undefined : Math.round(rawLoss * 100),
    proto: [...new Set(conns.map(c => c.tunnel?.tunnel_type).filter(Boolean))].join(', ').toUpperCase(),
    rx: sum(conns.map(conn => num(conn.stats?.rx_bytes))), tx: sum(conns.map(conn => num(conn.stats?.tx_bytes))),
    version: route.version, nat: route.stun_info?.udp_nat_type,
  }
}))
const visiblePeers = computed(() => peerRows.value.filter(p => (!query.value || `${p.title} ${p.address}`.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase()))
  && (filter.value === 'all' || ((filter.value === 'direct') === p.direct))))
const peer = computed(() => peerRows.value.find(p => p.key === screen.value?.peer))
const isLocal = computed(() => screen.value?.page === 'peer' && screen.value.peer === 'local')
const delay = (value?: number) => value == null ? '—' : `${Math.round(value)} ms`
const logs = computed(() => (info.value?.events ?? []).slice(-100).reverse().flatMap(raw => {
  try {
    const v = JSON.parse(raw) as {time?:string; event?:string|Record<string,unknown>}
    const kind = typeof v.event === 'string' ? v.event : Object.keys(v.event ?? {})[0]
    // Never render or copy event payloads: they may contain configuration values.
    return kind && /^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/.test(kind)
      ? [{ time: v.time && !Number.isNaN(Date.parse(v.time)) ? new Date(v.time).toLocaleTimeString() : '—', kind }]
      : []
  } catch { return [] }
}))
const pageTitle = computed(() => {
  switch (screen.value?.page) {
    case 'network': return name(activeEntry.value)
    case 'peers': return w('Network peers','网络节点')
    case 'peer': return isLocal.value ? info.value?.my_node_info?.hostname || w('This device','本机') : peer.value?.title || w('Peer details','节点详情')
    case 'config': return entries.value.some(e => e.id === draft.value?.instance_id) ? w('Edit network','编辑网络') : w('New network','新建网络')
    case 'dns': return 'DNS'
    case 'routes': return w('Subnet routes','子网路由')
    case 'advanced': return w('Advanced settings','高级设置')
    case 'logs': return w('Event log','事件日志')
    case 'picker': return w('Choose a network','选择网络')
    default: return tab.value === 'home' ? 'EasyTier' : tabs.value.find(k => k.id === tab.value)?.name ?? ''
  }
})
const connectedTitle = computed(() => attached.value ? w('Connected','已连接') : runningWithoutTun.value ? w('Running without VPN','已运行（无 VPN）') : permissionDenied.value ? w('Not connected','未连接') : starting.value ? w('Connecting','正在连接') : w('Not connected','未连接'))
let loading = false
let refreshTimer: ReturnType<typeof setInterval> | undefined
let alive = true
async function refresh() {
  vpn.value = props.vpn()
  if (loading) return
  loading = true
  try {
    const res = await props.api.list_network_instance_ids()
    if (!alive) return
    const active = (res.running_inst_ids ?? []).map(Utils.UuidToStr)
    const ids = [...new Set([...active, ...(res.disabled_inst_ids ?? []).map(Utils.UuidToStr)])]
    const prior = Object.fromEntries(entries.value.map(e => [e.id, e.meta]))
    let metas = prior
    if (missingUpdate.value || ids.some(id => !prior[id])) {
      try { metas = { ...prior, ...(await props.api.get_network_metas(ids)).metas } } catch { /* retry on next refresh */ }
    }
    if (!alive) return
    entries.value = ids.map(id => ({id,running:active.includes(id),meta:metas[id]}))
    missingUpdate.value = false
    if ((!instance.value || !ids.includes(instance.value)) && !draft.value)
      instance.value = ids[0]
    const id = activeId.value
    if (id && active.includes(id)) {
      const result = await props.api.get_network_info(id)
      if (alive && id === activeId.value) info.value = result
    } else { info.value = undefined }
    hasQueryError.value = false
    ready.value = true
  } catch {
    hasQueryError.value = true
  } finally {
    loading = false
  }
}
function onResize() {
  viewWidth.value = window.innerWidth
  viewHeight.value = window.innerHeight
}
function onFold(e: Event) {
  const f = (e as CustomEvent<typeof fold.value>).detail
  fold.value = f && (f.horizontal || (f.height > 0 && f.x > 0)) ? f : undefined
}
function onBack(e: Event) {
  if (configDialog.value) { e.preventDefault(); configDialog.value = false }
  else if (stack.value.length) { e.preventDefault(); back() }
  else if (tab.value !== 'home') { e.preventDefault(); changeTab('home') }
}
watch(activeId, () => { info.value = undefined; query.value = ''; filter.value = 'all'; void refresh() }, { flush: 'sync' })
watch(theme, val => localStorage.setItem('easytier.android.theme', val))
onMounted(() => {
  const storedTheme = localStorage.getItem('easytier.android.theme')
  if (storedTheme === 'light' || storedTheme === 'dark') theme.value = storedTheme
  window.addEventListener('resize', onResize)
  window.addEventListener('easytier-fold', onFold)
  window.addEventListener('easytier-android-back', onBack)
  const initial = (window as Window & { __easytierFold?: typeof fold.value }).__easytierFold
  if (initial) onFold(new CustomEvent('easytier-fold', { detail: initial }))
  refreshTimer = setInterval(refresh, 1200)
  void refresh()
})
onUnmounted(() => {
  alive = false
  clearInterval(refreshTimer)
  window.removeEventListener('resize', onResize)
  window.removeEventListener('easytier-fold', onFold)
  window.removeEventListener('easytier-android-back', onBack)
})
function hasUnstagedServiceForm() {
  return Boolean(dnsPanel.value?.hasUnstagedEdits?.() || routePanel.value?.hasUnstagedEdits?.())
}
function reviewServices() {
  if (hasUnstagedServiceForm()) {
    issue.value = w('Stage or cancel the open edit before reviewing.', '请先将当前编辑保存到草稿，或取消这项编辑。')
    return
  }
  issue.value = ''
  servicesReview.value = true
}
function releaseServices(ask = true) {
  if (ask && (servicesDirty.value.length || hasUnstagedServiceForm()) && !window.confirm(w('Discard unsaved network service changes?', '放弃未保存的网络服务修改？')))
    return false
  servicesDraft.value = undefined
  servicesBase.value = undefined
  servicesRuntime.value = undefined
  servicesReview.value = false
  servicesWritable.value = false
  return true
}
function changeTab(next: Tab) {
  if (busy.value) return
  if (servicesDraft.value && !releaseServices()) return
  if (draft.value && !window.confirm(w('Discard unsaved changes?', '放弃未保存的修改？'))) return
  draft.value = undefined
  tab.value = next
  stack.value = []
  issue.value = ''
  void nextTick(() => { panel.value?.scrollTo(0,0); left.value?.scrollTo(0,0) })
}
function open(page: Page, id = activeId.value, key?: string) {
  if (page === 'advanced') advancedGroup.value = undefined
  stack.value.push({ page, id, peer: key })
  issue.value = ''
  void nextTick(() => panel.value?.scrollTo(0,0))
}
function back() {
  if (busy.value) return
  if (servicesPage.value) {
    if (servicesReview.value) { servicesReview.value = false; return }
    if (screen.value?.page === 'routes' && routePanel.value?.hasUnstagedEdits?.()
      && !window.confirm(w('Discard the open route edit?', '放弃正在编辑的路由？'))) return
    const panel = screen.value?.page === 'dns' ? dnsPanel.value : routePanel.value
    if (panel?.back() || !releaseServices()) return
  }
  if (screen.value?.page === 'advanced' && advancedGroup.value) {
    advancedGroup.value = undefined
    return
  }
  if (screen.value?.page === 'config') {
    if (draft.value && !window.confirm(w('Discard unsaved changes?', '放弃未保存的修改？'))) return
    draft.value = undefined
  }
  stack.value.pop()
  issue.value = ''
}
function choose(id: string) {
  instance.value = id
  back()
}
function begin() {
  draft.value = NetworkTypes.DEFAULT_NETWORK_CONFIG()
  open('config', draft.value.instance_id)
}
async function action(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  issue.value = ''
  note.value = ''
  try { await fn() }
  catch { issue.value = w('Could not complete the action. Review the configuration and try again.','操作未完成。请检查配置后重试。') }
  finally { busy.value = false; await refresh() }
}
function edit(id: string) {
  void action(async () => {
    const data = await props.api.get_network_config(id)
    draft.value = NetworkTypes.normalizeNetworkConfig(data)
    open('config', id)
  })
}
function openServices(page: 'dns' | 'routes') {
  const entry = activeEntry.value
  if (!entry) return
  void action(async () => {
    const [runtime, saved] = await Promise.all([
      props.api.get_network_config(entry.id),
      props.api.get_saved_local_profile?.(entry.id),
    ])
    const base = saved ?? runtime
    if (base.instance_id !== entry.id) throw new Error('Profile mismatch')
    servicesWritable.value = Boolean(saved && props.api.save_local_profile_without_restart && isEditable(entry) && canStop(entry))
    servicesBase.value = cloneNetworkProfile(base)
    servicesDraft.value = cloneNetworkProfile(base)
    servicesRuntime.value = entry.running ? cloneNetworkProfile(runtime) : undefined
    servicesReview.value = false
    open(page, entry.id)
  })
}
function commitServices(apply: boolean) {
  void action(async () => {
    const id = activeId.value
    const base = servicesBase.value
    const pending = servicesDraft.value
    if (!id || !base || !pending || !servicesWritable.value || !props.api.save_local_profile_without_restart || !props.api.get_saved_local_profile)
      throw new Error('Profile is not editable')
    const [fresh, metas, ids] = await Promise.all([
      props.api.get_saved_local_profile(id),
      props.api.get_network_metas([id]),
      props.api.list_network_instance_ids(),
    ])
    const meta = metas.metas[id]
    if (!fresh || !meta || !Api.ConfigFilePermission.isEditable(meta.config_permission) || !Api.ConfigFilePermission.isDeletable(meta.config_permission))
      throw new Error('Profile is not editable')
    if (!servicesDirty.value.length && changedNetworkFields(base, fresh).length)
      throw new Error('Saved profile changed')
    const updated = mergeNetworkDraft(base, fresh, pending)
    await props.api.validate_config(updated)
    const isRunning = ids.running_inst_ids.some(uuid => Utils.UuidToStr(uuid) === id)
    if (apply && isRunning) {
      await props.api.run_network(updated, true)
    } else {
      await props.api.save_local_profile_without_restart(fresh, updated)
    }
    servicesBase.value = cloneNetworkProfile(updated)
    servicesDraft.value = cloneNetworkProfile(updated)
    if (apply && isRunning) servicesRuntime.value = cloneNetworkProfile(updated)
    servicesReview.value = false
    note.value = apply && isRunning
      ? w('Restart requested. Check the VPN status for confirmation.', '已请求应用，请查看 VPN 状态确认。')
      : w('Saved without restarting the active connection.', '已保存，当前连接没有重启。')
  })
}
function openRoutePeer(id: string) {
  // Keep the scoped subnet screen (and its local editor state) when returning from a peer.
  if (!activeId.value || !id) return
  open('peer', activeId.value, id)
}
function save(connect: boolean) {
  void action(async () => {
    if (!draft.value) return
    const config = NetworkTypes.normalizeNetworkConfig(draft.value)
    const current = entries.value.find(e => e.id === config.instance_id)
    if (!config.network_name?.trim() || (current && !isEditable(current))) throw new Error('Invalid configuration')
    await props.api.validate_config(config)
    if (connect && current?.running) await props.api.run_network(config, Api.ConfigFilePermission.isRemoveSaveable(current.meta?.config_permission ?? 0))
    else {
      await props.api.save_config(config)
      if (connect) await props.api.update_network_instance_state(config.instance_id, false)
    }
    missingUpdate.value = true
    instance.value = config.instance_id
    draft.value = undefined
    stack.value = [{page:'network',id:config.instance_id}]
    tab.value = 'networks'
  })
}
function toggle(e: Entry, disconnect: boolean) {
  void action(async () => {
    if (disconnect && !canStop(e)) return
    if (!disconnect && e.running) await props.retryVpn(e.id)
    else await props.api.update_network_instance_state(e.id, disconnect)
  })
}
function removeNetwork(e: Entry) {
  if (!canStop(e) || !window.confirm(w('Delete this saved network?','删除这个已保存的网络？'))) return
  void action(async () => {
    await props.api.delete_network(e.id)
    stack.value = []
  })
}
function importFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  void action(async () => {
    if (file.size > 8 * 1024 * 1024) throw new Error('Configuration is too large')
    const parsed = await props.api.parse_config(await file.text())
    if (!parsed.config || parsed.error) throw new Error('Invalid TOML')
    draft.value = { ...NetworkTypes.normalizeNetworkConfig(parsed.config), instance_id: NetworkTypes.DEFAULT_NETWORK_CONFIG().instance_id }
    open('config', draft.value.instance_id)
  })
}
async function getToml(cfg: NetworkTypes.NetworkConfig) {
  const out = await props.api.generate_config(cfg)
  if (out.error || !out.toml_config) throw new Error('TOML unavailable')
  return out.toml_config
}
async function applyToml(value: string) {
  const id = draft.value?.instance_id
  const parsed = await props.api.parse_config(value)
  if (!id || !parsed.config || parsed.error) throw new Error('Invalid TOML')
  draft.value = { ...NetworkTypes.normalizeNetworkConfig(parsed.config), instance_id: id }
}
function exportConfig(e: Entry) {
  if (!window.confirm(w('The exported file contains network credentials. Export it?','导出的文件包含网络凭据。是否继续？'))) return
  void action(async () => {
    const cfg = await props.api.get_network_config(e.id)
    const url = URL.createObjectURL(new Blob([await getToml(cfg)], { type: 'application/toml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'easytier-network.toml'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 500)
  })
}
function copyValue(data: string) {
  void action(async () => { await props.copy(data); note.value = w('Copied','已复制') })
}
const peersPage = computed(() => screen.value?.page === 'peers' || screen.value?.page === 'peer' || (!screen.value && tab.value === 'peers'))
const networkPage = computed(() => tab.value === 'networks' && !peersPage.value)
const persistentList = computed(() => wide.value && !servicesPage.value && (peersPage.value || networkPage.value))
const showPeerList = computed(() => peersPage.value && (screen.value?.page !== 'peer' || wide.value))
const showNetworkList = computed(() => networkPage.value && !servicesPage.value && (!screen.value || wide.value))
const keepServicesMounted = computed(() => stack.value.some(s => s.page === 'dns' || s.page === 'routes'))
const servicesMode = computed(() => stack.value.slice().reverse().find(s => s.page === 'dns' || s.page === 'routes')?.page)
</script>

<template>
  <div class="et-android" :data-theme="theme" :class="{ 'et-wide': wide, 'et-rail': rail, 'et-fold': wide && fold }" :style="cols">
    <input ref="fileInput" class="et-hidden" type="file" accept=".toml,application/toml,text/plain" @change="importFile">
    <nav v-if="rail || !screen || wide" class="et-nav" :aria-label="w('Main navigation','主导航')">
      <img v-if="rail" class="et-brand" :src="easyTierLinkMark" alt="" aria-hidden="true" />
      <button v-for="item in tabs" :key="item.id" :class="{ selected: tab === item.id }" :aria-current="tab === item.id ? 'page' : undefined" @click="changeTab(item.id)">
        <span class="et-nav-icon"><i :class="'pi pi-' + item.icon" aria-hidden="true" /></span>{{ item.name }}
      </button>
    </nav>
    <div class="et-work" :class="{ 'et-split': persistentList || (wide && tab === 'home' && !screen) }">
      <section v-if="showNetworkList || showPeerList" ref="left" class="et-pane et-list">
        <header class="et-header">
          <button v-if="screen?.page === 'peers'" class="et-iconbtn" :aria-label="w('Back','返回')" @click="back"><i class="pi pi-angle-left"/></button>
          <h1>{{ showPeerList ? (screen?.page === 'peers' || screen?.page === 'peer' ? w('Network peers','网络节点') : w('Peers','节点')) : w('Networks','网络') }}</h1>
        </header>
        <div v-if="showNetworkList">
          <p class="et-muted et-sub">{{ w('Network profiles saved on this device','本机保存的网络配置') }}</p>
          <div class="et-buttons">
            <button class="et-button primary" @click="begin"><i class="pi pi-plus"/> {{ w('New','新建') }}</button>
            <button class="et-button" @click="fileInput?.click()"><i class="pi pi-file"/> {{ w('Import TOML','导入 TOML') }}</button>
          </div>
          <h2>{{ w('Saved','已保存') }} · {{ entries.length }}</h2>
          <article v-for="n in entries" :key="n.id" class="et-card et-net" :class="{ highlighted: wide && screen?.id === n.id }">
            <div class="et-item"><span class="et-glyph"><i class="pi pi-folder"/></span><div class="et-grow"><strong>{{ name(n) }}</strong>
              <small>{{ n.running ? w('Network is running','此网络正在运行') : w('Saved to this device','配置保存在本机') }}</small></div>
              <span class="et-pill" :class="{ neutral: !n.running }">{{ n.running ? w('Running','已运行') : w('Stopped','已停止') }}</span></div>
            <div class="et-buttons et-net-actions">
              <button class="et-button" @click="open('network',n.id)">{{ w('Network details','网络详情') }}</button>
              <button v-if="n.running" class="et-button soft" @click="open('peers',n.id)">{{ w('View peers','查看节点') }}</button>
              <small v-else>{{ w('Available when running','运行后可查看节点') }}</small>
            </div>
          </article>
          <p v-if="ready && !entries.length" class="et-muted">{{ w('No saved networks','还没有网络') }}</p>
        </div>
        <div v-else>
          <button v-if="!screen" class="et-row" @click="open('picker')"><span class="et-glyph"><i class="pi pi-folder"/></span><span class="et-grow"><strong>{{ name(activeEntry) }}</strong><small>{{ w('Network filter','当前查看的网络') }} · {{ peerRows.length }}</small></span><i class="pi pi-angle-right"/></button>
          <div v-else class="et-row et-scope"><span class="et-glyph"><i class="pi pi-folder"/></span><span class="et-grow"><strong>{{ name(activeEntry) }}</strong><small>{{ peerRows.length }} {{ w('reachable peers','个可达节点') }}</small></span></div>
          <label class="et-search"><i class="pi pi-search"/><input v-model="query" type="search" :placeholder="w('Search name or virtual IP','搜索名称或虚拟 IP')" :aria-label="w('Search peers','搜索节点')"></label>
          <div class="et-filter" role="group" :aria-label="w('Connection type','连接方式')">
            <button :aria-pressed="filter === 'all'" @click="filter = 'all'">{{ w('All','全部') }} {{ peerRows.length }}</button>
            <button :aria-pressed="filter === 'direct'" @click="filter = 'direct'">{{ w('Direct','直连') }} {{ peerRows.filter(p=>p.direct).length }}</button>
            <button :aria-pressed="filter === 'relay'" @click="filter = 'relay'">{{ w('Relay','中继') }} {{ peerRows.filter(p=>!p.direct).length }}</button>
          </div>
          <button v-for="p in visiblePeers" :key="p.key" class="et-row et-peer" :class="{ highlighted: screen?.peer === p.key }" @click="screen?.page === 'peer' ? stack[stack.length-1] = {page:'peer',id:activeId,peer:p.key} : open('peer',activeId,p.key)">
            <span class="et-glyph"><i class="pi pi-desktop"/></span><span class="et-grow"><strong>{{ p.title }}</strong><small>{{ p.address || '—' }}</small></span><span class="et-peer-meta"><span class="et-pill" :class="{neutral: !p.direct}">{{ p.direct ? w('Direct','直连') : w('Relay','中继') }}</span><small>{{ delay(p.delay) }}</small></span><i class="pi pi-angle-right"/>
          </button>
          <div v-if="!visiblePeers.length" class="et-card et-empty">
            <span class="et-glyph"><i class="pi pi-sitemap"/></span><h2>{{ hasQueryError ? w('Status unavailable','无法读取状态') : running(activeId) ? info ? w('No matching peers','暂未发现匹配节点') : w('Loading peers','正在读取节点') : w('Network not running','网络尚未运行') }}</h2>
            <p class="et-muted">{{ query ? w('Try a different filter.','试试其他搜索词或筛选条件。') : w('Check that another device has joined this network.','确认另一台设备已加入同一网络。') }}</p>
            <button v-if="activeId" class="et-button" @click="open('logs')">{{ w('View event log','查看事件日志') }}</button>
          </div>
          <button v-if="info?.my_node_info" class="et-row" @click="screen?.page === 'peer' ? stack[stack.length-1] = {page:'peer',id:activeId,peer:'local'} : open('peer',activeId,'local')"><span class="et-glyph"><i class="pi pi-mobile"/></span><span class="et-grow"><strong>{{ w('This device','本机') }} · {{ info.my_node_info.hostname }}</strong><small>{{ ip }}</small></span><i class="pi pi-angle-right"/></button>
        </div>
      </section>
      <section v-if="keepServicesMounted && servicesDraft" v-show="servicesPage" class="et-pane et-service-page">
        <header class="et-header">
          <button class="et-iconbtn" :aria-label="w('Back','返回')" @click="back"><i class="pi pi-angle-left"/></button>
          <h1>{{ servicesReview ? w('Review changes','确认应用配置') : pageTitle }}</h1>
        </header>
        <p class="et-sub et-muted">{{ name(activeEntry) }} · {{ w('This network profile', '此网络配置') }}</p>
        <p v-if="issue" class="et-alert" role="alert">{{ issue }}</p>
        <p v-if="note" class="et-privacy" role="status">{{ note }}</p>
        <p v-if="!servicesWritable" class="et-privacy">{{ w('This profile is not editable on this device.', '此配置在本机仅可查看。') }}</p>
        <div v-show="!servicesReview" class="et-service-body">
          <AndroidNetworkDns v-if="servicesMode === 'dns'" ref="dnsPanel" :draft="servicesDraft" :editable="servicesWritable && !busy" :zh="zh" :wide="wide" :vpn-dns-state="vpnDnsState"/>
          <AndroidNetworkRoutes v-else ref="routePanel" :draft="servicesDraft" :editable="servicesWritable && !busy" :zh="zh" :wide="wide"
            :info="info" :installed-routes="serviceSnapshot?.routes" :running="Boolean(activeEntry?.running)" @peer="openRoutePeer"/>
          <div v-if="servicesWritable && (servicesDirty.length || servicesPending.length)" class="et-buttons et-sticky et-service-actions">
            <button class="et-button primary" :disabled="busy" @click="reviewServices">
              {{ servicesDirty.length ? w('Review draft', '核对草稿改动') : w('Apply saved configuration', '应用已保存的配置') }}
            </button>
          </div>
        </div>
        <div v-if="servicesReview" class="et-service-review">
          <h2>{{ w('Changes to this profile', '本次改动') }}</h2>
          <ul class="et-card"><li v-for="label in serviceChangeLabels" :key="label">{{ label }}</li></ul>
          <p class="et-privacy">{{ w('Save only does not restart the live connection. Applying while connected may interrupt it briefly. If application fails, the draft stays here.', '仅保存不重启当前连接。连接中应用可能短暂中断；操作失败时保留草稿。') }}</p>
          <div class="et-buttons">
            <button v-if="servicesDirty.length" class="et-button" :disabled="busy" @click="commitServices(false)">{{ w('Save only','仅保存') }}</button>
            <button class="et-button primary" :disabled="busy" @click="commitServices(true)">{{ w('Save and apply','保存并应用') }}</button>
          </div>
        </div>
      </section>
      <section v-if="!servicesPage && (!showNetworkList && !showPeerList || persistentList || (wide && tab === 'home' && !screen))" ref="panel" class="et-pane et-main" :class="{ 'et-home-primary': !screen && tab === 'home' }">
        <header class="et-header">
          <button v-if="screen && screen.page !== 'peers'" class="et-iconbtn" :aria-label="w('Back','返回')" @click="back"><i class="pi pi-angle-left"/></button>
          <h1>{{ persistentList && !screen ? (tab === 'networks' ? w('Network details','网络详情') : w('Peer details','节点详情')) : pageTitle }}</h1>
          <button v-if="!screen && tab === 'home'" class="et-iconbtn" :aria-label="w('About','关于')" @click="emit('about')"><i class="pi pi-info-circle"/></button>
          <button v-if="screen?.page === 'logs' && logs.length" class="et-iconbtn" :aria-label="w('Copy event summary','复制事件摘要')" @click="copyValue(logs.map(e => e.time + ' ' + e.kind).join('\n'))"><i class="pi pi-copy"/></button>
        </header>
        <p v-if="issue" class="et-alert" role="alert">{{ issue }}</p><p v-if="note" class="et-muted" role="status">{{ note }}</p>
        <template v-if="!screen && tab === 'home'">
          <div v-if="!ready || hasQueryError" class="et-card et-empty"><h2>{{ hasQueryError ? w('Status unavailable','无法读取状态') : w('Loading','正在加载') }}</h2><button v-if="hasQueryError" class="et-button" @click="refresh">{{ w('Retry','重试') }}</button></div>
          <div v-else-if="!entries.length" class="et-card et-empty">
            <span class="et-glyph"><i class="pi pi-folder"/></span><h2>{{ w('No networks yet','还没有网络') }}</h2><p>{{ w('Create a network or import an existing TOML.','新建网络，或从 TOML 导入已有配置。') }}</p>
            <button class="et-button primary" @click="begin">{{ w('New network','新建网络') }}</button><button class="et-button" @click="fileInput?.click()">{{ w('Import TOML','导入 TOML') }}</button>
          </div>
          <template v-else>
            <article class="et-card et-hero" :class="{highlighted: attached}">
              <small>{{ w('VIRTUAL NETWORK','虚拟网络') }}</small>
              <div class="et-orbit" :class="{ spinning: starting }"><i class="pi pi-power-off" aria-hidden="true"/></div>
              <h2 aria-live="polite">{{ connectedTitle }}</h2>
              <p>{{ name(entry) }} · {{ attached ? ip : runningWithoutTun ? w('TUN disabled','此配置已关闭 TUN') : permissionDenied ? w('VPN permission required','请开启 VPN 权限') : starting ? w('Waiting for VPN','等待 VPN 就绪') : w('Ready','就绪') }}</p>
              <button v-if="entry" class="et-button primary" :disabled="busy || ((attached || runningWithoutTun) && !canStop(entry)) || starting" @click="toggle(entry,attached || runningWithoutTun)">{{ attached || runningWithoutTun ? w('Disconnect','断开连接') : starting ? w('Connecting…','连接中…') : permissionDenied || entry.running ? w('Retry connection','再次连接') : w('Connect','连接') }}</button>
            </article>
            <div v-if="permissionDenied" class="et-alert" role="status"><strong>{{ w('VPN permission not granted','系统未授予 VPN 权限') }}</strong><p>{{ w('Retry and allow the Android VPN request.','点击再次连接，在 Android 弹窗中选择允许。') }}</p></div>
            <p v-else-if="info?.error_msg || vpn.error" class="et-alert">{{ w('The VPN did not start. Review the event log.','VPN 未就绪，请查看事件日志。') }}</p>
            <div v-if="attached && !wide" class="et-metrics et-card"><div><strong>{{ peerRows.length }}</strong><small>{{ w('Reachable peers','可达节点') }}</small></div><div><strong>{{ delay(min(peerRows.map(p=>p.delay))) }}</strong><small>{{ w('Best latency','最低延迟') }}</small></div><div><strong>{{ bytes(sum(peerRows.map(p=>p.rx))) }}</strong><small>{{ w('Received','已接收') }}</small></div></div>
            <button class="et-row" @click="attached ? open('network') : open('picker')"><span class="et-glyph"><i class="pi pi-folder"/></span><span class="et-grow"><strong>{{ name(entry) }}</strong><small>{{ attached ? w('Network details','查看配置与连接状态') : w('Tap to select a network','轻触切换网络') }}</small></span><i class="pi pi-angle-right"/></button>
            <button v-if="!wide" class="et-row" @click="open('logs')"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Event log','事件日志') }}</strong><small>{{ w('Connection and errors','最近连接与错误') }}</small></span><i class="pi pi-angle-right"/></button>
          </template>
        </template>
        <template v-else-if="screen?.page === 'network' && activeEntry">
          <p class="et-sub et-muted">{{ w('Local configuration / Network details','本机配置 / 网络详情') }}</p>
          <div class="et-card et-summary"><span class="et-pill" :class="{neutral:!activeEntry.running}">{{ activeEntry.running ? w('Running','已运行') : w('Stopped','已停止') }}</span><h2>{{ ip }}</h2><button v-if="ip !== '—'" class="et-iconbtn" :aria-label="w('Copy address','复制地址')" @click="copyValue(ip)"><i class="pi pi-copy"/></button><p>{{ w('Virtual IPv4','虚拟 IPv4') }} · {{ peerRows.length }} {{ w('reachable peers','个可达节点') }}</p></div>
          <button v-if="activeEntry.running" class="et-button primary et-full" @click="open('peers')"><i class="pi pi-sitemap"/> {{ w('View peers','查看节点') }} ({{ peerRows.length }})</button>
          <h2>{{ w('Network services','网络服务') }}</h2>
          <button class="et-row" :disabled="busy" @click="openServices('dns')"><span class="et-glyph"><i class="pi pi-globe"/></span><span class="et-grow"><strong>DNS</strong><small>{{ w('Split rules and forwarding endpoints','分流规则和转发入口') }}</small></span><i class="pi pi-angle-right"/></button>
          <button class="et-row" :disabled="busy" @click="openServices('routes')"><span class="et-glyph"><i class="pi pi-sitemap"/></span><span class="et-grow"><strong>{{ w('Subnet routes','子网路由') }}</strong><small>{{ w('Peer advertisements and local settings','节点宣告与本机配置') }}</small></span><i class="pi pi-angle-right"/></button>
          <h2>{{ w('Configuration and diagnostics','配置与诊断') }}</h2>
          <button v-if="isEditable(activeEntry)" class="et-row" :disabled="busy" @click="edit(activeEntry.id)"><span class="et-glyph"><i class="pi pi-cog"/></span><span class="et-grow"><strong>{{ w('Edit configuration','编辑配置') }}</strong><small>{{ w('Basic and advanced settings','基础配置和高级设置') }}</small></span><i class="pi pi-angle-right"/></button>
          <button class="et-row" :disabled="busy" @click="exportConfig(activeEntry)"><span class="et-glyph"><i class="pi pi-file-export"/></span><span class="et-grow"><strong>{{ w('Export TOML','导出 TOML') }}</strong><small>{{ w('Contains private configuration','包含配置，请妥善保管') }}</small></span><i class="pi pi-angle-right"/></button>
          <button class="et-row" @click="open('logs')"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Event log','事件日志') }}</strong><small>{{ w('Connection activity','查看此网络的连接事件') }}</small></span><i class="pi pi-angle-right"/></button>
          <button v-if="activeEntry.running" class="et-button et-full" :disabled="busy || !canStop(activeEntry)" @click="toggle(activeEntry,true)">{{ w('Stop this network','停止此网络') }}</button>
          <button v-else class="et-button primary et-full" :disabled="busy || !isEditable(activeEntry)" @click="toggle(activeEntry,false)">{{ w('Connect','连接') }}</button>
          <button v-if="canStop(activeEntry)" class="et-link danger" :disabled="busy" @click="removeNetwork(activeEntry)">{{ w('Delete saved network','删除网络配置') }}</button>
        </template>
        <template v-else-if="screen?.page === 'peer' && (peer || isLocal)">
          <p class="et-sub et-muted">{{ name(activeEntry) }} / {{ w('Peer details','节点详情') }}</p>
          <div class="et-card et-summary"><div class="et-item"><span class="et-glyph"><i :class="isLocal ? 'pi pi-mobile' : 'pi pi-desktop'"/></span><div><strong>{{ pageTitle }}</strong><br><span class="et-pill">{{ isLocal ? w('Local','本机') : peer?.direct ? w('Direct','直连') : w('Relay','中继') }}</span></div></div>
            <h2>{{ (isLocal ? ip : peer?.address) || '—' }}</h2><button v-if="isLocal ? ip !== '—' : peer?.address" class="et-iconbtn" :aria-label="w('Copy address','复制地址')" @click="copyValue(isLocal ? ip : peer?.address || '')"><i class="pi pi-copy"/></button></div>
          <template v-if="peer"><h2>{{ w('Connection quality','连接质量') }}</h2><div class="et-card"><div class="et-metrics"><div><strong>{{ delay(peer.delay) }}</strong><small>{{ w('Latency','延迟') }}</small></div><div><strong>{{ peer.loss == null ? '—' : peer.loss + '%' }}</strong><small>{{ w('Packet loss','丢包率') }}</small></div><div><strong>{{ peer.proto || '—' }}</strong><small>{{ w('Tunnel','隧道协议') }}</small></div></div><div class="et-traffic"><strong>↑ {{ bytes(peer.tx) }}</strong><strong>↓ {{ bytes(peer.rx) }}</strong></div></div></template>
          <template v-if="peer">
            <h2>{{ w('Subnets advertised by this peer','该节点宣告的子网') }}</h2>
            <div class="et-card">
              <ul v-if="peerSubnets.cidrs.length"><li v-for="cidr in peerSubnets.cidrs" :key="cidr">{{ cidr }}</li></ul>
              <p v-else class="et-muted">{{ w('No subnet advertised in this snapshot.', '当前快照未发现子网宣告。') }}</p>
              <p v-if="peerSubnets.next">{{ w('Next hop:', '下一跳：') }} {{ peerSubnets.next }}</p>
              <small>{{ w('Read-only runtime data', '运行时数据 · 只读') }}</small>
            </div>
            <button v-if="!keepServicesMounted" class="et-button et-full" :disabled="busy" @click="openServices('routes')">{{ w('View all subnet routes','查看此网络的全部子网路由') }}</button>
          </template>
          <h2>{{ w('Peer information','节点信息') }}</h2><dl class="et-card et-data"><div><dt>{{ w('Route','路由') }}</dt><dd>{{ isLocal ? w('Local','本机') : peer?.direct ? 'P2P' : w('Relay','中继') }}</dd></div><div><dt>{{ w('NAT type','NAT 类型') }}</dt><dd>{{ natName(isLocal ? info?.my_node_info?.stun_info?.udp_nat_type : peer?.nat) }}</dd></div><div><dt>{{ w('Version','版本') }}</dt><dd>{{ (isLocal ? info?.my_node_info?.version : peer?.version) || '—' }}</dd></div></dl>
        </template>
        <template v-else-if="screen?.page === 'config' || screen?.page === 'advanced'">
          <p class="et-sub et-muted">{{ w('Changes are not applied until saved.','修改在保存前不会生效。') }}</p>
          <div v-if="draft && screen.page === 'config'" class="et-form">
            <label>{{ w('Network name','网络名称') }}<input v-model="draft.network_name" required autocomplete="off" /></label>
            <label>{{ w('Network secret','网络密钥') }}<span class="et-field-with-button"><input v-model="draft.network_secret" :type="unmask ? 'text' : 'password'" autocomplete="new-password" /><button type="button" class="et-iconbtn" :aria-label="unmask ? w('Hide secret','隐藏密钥') : w('Show secret','显示密钥')" @click="unmask = !unmask"><i class="pi" :class="unmask ? 'pi-eye-slash' : 'pi-eye'" /></button></span></label>
            <label>{{ w('Virtual IPv4','虚拟 IPv4') }}<select v-model="draft.dhcp"><option :value="true">{{ w('Automatic','自动分配') }}</option><option :value="false">{{ w('Manual','手动指定') }}</option></select></label>
            <div v-if="!draft.dhcp" class="et-buttons"><label>{{ w('IPv4 address','IPv4 地址') }}<input v-model="draft.virtual_ipv4" placeholder="10.126.0.12" /></label><label>{{ w('Prefix length','网络前缀长度') }}<input v-model.number="draft.network_length" type="number" min="1" max="32" /></label></div>
            <label>{{ w('Connection method','组网方式') }}<select v-model="draft.networking_method"><option :value="exportMode.Manual">{{ w('Initial peers','指定初始节点') }}</option><option :value="exportMode.PublicServer">{{ w('Public server','使用公共节点') }}</option><option :value="exportMode.Standalone">{{ w('Standalone','独立模式') }}</option></select></label>
            <label v-if="draft.networking_method === exportMode.PublicServer">{{ w('Public server URL','公共节点地址') }}<input v-model="draft.public_server_url" placeholder="tcp://" /></label>
            <label v-if="draft.networking_method === exportMode.Manual">{{ w('Initial peer URLs','初始节点，每行一个') }}<textarea v-model="peerText" rows="2" spellcheck="false" placeholder="tcp://" /></label>
          </div>
          <template v-else-if="draft && !advancedGroup">
            <button class="et-row" @click="advancedGroup = 'network'"><span class="et-glyph"><i class="pi pi-sitemap"/></span><span class="et-grow"><strong>{{ w('Networking & routing','组网与路由') }}</strong><small>{{ w('Listeners, routes, TUN and performance','监听地址、路由、TUN 和性能') }}</small></span><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="advancedGroup = 'ports'"><span class="et-glyph"><i class="pi pi-sliders-h"/></span><span class="et-grow"><strong>{{ w('Port forwarding','端口转发') }}</strong><small>{{ w('Forwarding rules','配置端口转发规则') }}</small></span><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="advancedGroup = 'acl'"><span class="et-glyph"><i class="pi pi-lock"/></span><span class="et-grow"><strong>{{ w('Access control','访问控制') }}</strong><small>{{ w('Network ACL rules','ACL 规则与访问限制') }}</small></span><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="configDialog = true"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Full TOML & split DNS','完整 TOML 和分流 DNS') }}</strong><small>{{ w('Edit any supported configuration field','查看与编辑全部配置字段') }}</small></span><i class="pi pi-angle-right"/></button>
          </template>
          <div v-else-if="draft && advancedGroup" class="et-config"><Config v-model:cur-network="draft" :config-invalid="busy" :mobile-section="advancedGroup" /></div>
          <template v-if="screen.page === 'config'"><button class="et-row" @click="open('advanced')"><span class="et-glyph"><i class="pi pi-cog"/></span><span class="et-grow"><strong>{{ w('Advanced settings','高级设置') }}</strong><small>{{ w('Routes, ACLs, port forwarding and more','路由 / ACL / 端口转发 / 更多') }}</small></span><i class="pi pi-angle-right"/></button><button class="et-row" @click="configDialog = true"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Edit TOML','编辑 TOML') }}</strong><small>{{ w('View or edit complete configuration','以文本查看或编辑完整配置') }}</small></span><i class="pi pi-angle-right"/></button>
            <div class="et-buttons et-sticky"><button class="et-button" :disabled="busy" @click="save(false)">{{ w('Save configuration','保存配置') }}</button><button class="et-button primary" :disabled="busy" @click="save(true)">{{ w('Save and connect','保存并连接') }}</button></div>
          </template>
          <button v-else class="et-button et-full" @click="back">{{ advancedGroup ? w('Back to advanced settings','返回高级设置') : w('Back to network configuration','返回网络配置') }}</button>
        </template>
        <template v-else-if="screen?.page === 'picker'">
          <button v-for="n in entries" :key="n.id" class="et-row" @click="choose(n.id)"><span class="et-glyph"><i class="pi pi-folder"/></span><span class="et-grow"><strong>{{ name(n) }}</strong><small>{{ n.running ? w('Running','已运行') : w('Stopped','已停止') }}</small></span><i v-if="n.id === instance" class="pi pi-check"/></button>
        </template>
        <template v-else-if="screen?.page === 'logs'">
          <p class="et-sub et-muted">{{ name(activeEntry) }} / {{ w('Connection activity','最近连接活动') }}</p>
          <template v-for="(log,i) in logs" :key="i"><p class="et-time">{{ log.time }}</p><div class="et-card et-log"><strong>{{ log.kind }}</strong></div></template>
          <p v-if="!logs.length" class="et-muted">{{ w('No events available','暂无可用事件') }}</p>
          <p class="et-scope et-privacy">{{ w('Only event names and timestamps are shown or copied.','仅显示和复制事件名称及时间，不包含配置内容。') }}</p>
        </template>
        <template v-else-if="!screen && tab === 'settings'">
          <p class="et-sub et-muted">{{ w('App, services and diagnostics','管理应用、服务与诊断') }}</p>
          <h2>{{ w('Preferences','偏好') }}</h2><div class="et-card et-group">
            <label class="et-row"><span class="et-glyph"><i class="pi pi-moon"/></span><strong class="et-grow">{{ w('Appearance','外观') }}</strong><select v-model="theme"><option value="system">{{ w('System','跟随系统') }}</option><option value="light">{{ w('Light','浅色') }}</option><option value="dark">{{ w('Dark','深色') }}</option></select></label>
            <button class="et-row" @click="emit('language')"><span class="et-glyph"><i class="pi pi-globe"/></span><strong class="et-grow">{{ w('Language','语言') }}</strong>{{ w('English','简体中文') }}</button></div>
          <h2>{{ w('Services and diagnostics','服务与诊断') }}</h2><div class="et-card et-group">
            <button class="et-row" @click="emit('server')"><span class="et-glyph"><i class="pi pi-folder"/></span><span class="et-grow"><strong>{{ w('Configuration server','配置服务器') }}</strong><small>{{ w('Address and connection status','查看地址与连接状态') }}</small></span><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="open('logs')"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Event log','事件日志') }}</strong><small>{{ w('Connections and VPN events','查看连接与 VPN 事件') }}</small></span><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="emit('logLevel',$event)"><span class="et-glyph"><i class="pi pi-cog"/></span><strong class="et-grow">{{ w('Log level','日志级别') }}</strong><i class="pi pi-angle-right"/></button>
            <button class="et-row" @click="emit('about')"><span class="et-glyph"><i class="pi pi-info-circle"/></span><span class="et-grow"><strong>{{ w('About EasyTier','关于 EasyTier') }}</strong><small>{{ w('Version and license','版本 / 开源许可') }}</small></span><i class="pi pi-angle-right"/></button>
          </div>
        </template>
        <p v-else class="et-muted">{{ w('Select an item to view details.','选择一项以查看详情。') }}</p>
      </section>
      <section v-if="wide && !screen && tab === 'home'" class="et-pane et-aside">
        <header class="et-header"><h1>{{ w('Current network','当前网络') }}</h1></header><p class="et-sub et-muted">{{ name(entry) }}</p>
        <div class="et-metrics et-card"><div><strong>{{ peerRows.length }}</strong><small>{{ w('Reachable peers','可达节点') }}</small></div><div><strong>{{ delay(min(peerRows.map(p=>p.delay))) }}</strong><small>{{ w('Best latency','最低延迟') }}</small></div><div><strong>{{ bytes(sum(peerRows.map(p=>p.rx))) }}</strong><small>{{ w('Received','已接收') }}</small></div></div>
        <h2>{{ w('Reachable peers','可达节点') }}</h2>
        <button v-for="p in peerRows.slice(0,4)" :key="p.key" class="et-row" @click="open('peers');open('peer',activeId,p.key)"><span class="et-glyph"><i class="pi pi-desktop"/></span><span class="et-grow"><strong>{{ p.title }}</strong><small>{{ p.address }} · {{ p.direct ? w('Direct','直连') : w('Relay','中继') }} · {{ delay(p.delay) }}</small></span><i class="pi pi-angle-right"/></button>
        <button class="et-button soft et-full" @click="open('peers')">{{ w('View all peers','查看全部节点') }}</button>
        <button class="et-row" @click="open('logs')"><span class="et-glyph"><i class="pi pi-file"/></span><span class="et-grow"><strong>{{ w('Event log','事件日志') }}</strong><small>{{ w('Connection activity and diagnostics','最近连接活动与诊断') }}</small></span><i class="pi pi-angle-right"/></button>
      </section>
    </div>
    <ConfigEditDialog v-if="draft" v-model:visible="configDialog" :cur-network="draft" :generate-config="getToml" :save-config="applyToml" />
  </div>
</template>
