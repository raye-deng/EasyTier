<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { NetworkTypes } from 'easytier-frontend-lib'
import { discoveredRoutes, overlapRoute, parseRouteCidr, rekeyRouteRestriction, splitAnnouncement } from './android-network-routes'

type Tab = 'discovered' | 'local'
type Kind = 'manual' | 'announcement'
const props = defineProps<{
  draft: NetworkTypes.NetworkConfig
  editable: boolean
  zh: boolean
  wide: boolean
  info?: NetworkTypes.NetworkInstanceRunningInfo
  installedRoutes?: string[]
  running: boolean
}>()
const emit = defineEmits<{ changed: []; peer: [peerId: string] }>()
const t = (en: string, cn: string) => props.zh ? cn : en
const tab = ref<Tab>('discovered')
const query = ref('')
const current = ref<string>()
const editor = ref<{ kind: Kind; index?: number; initial?: string; original: string; mapped: string }>()
const confirmOverlap = ref(false)
const confirmDelete = ref(false)
const attempted = ref(false)
const editField = ref<HTMLInputElement>()
const detailHeading = ref<HTMLElement>()
const name = computed(() => props.draft.network_name || t('Current network', '当前网络'))
const rows = computed(() => props.running && props.info
  ? discoveredRoutes(props.info.routes ?? [], (props.info.peer_route_pairs ?? []).flatMap(p => p.route ? [p.route] : []), props.info.my_node_info?.peer_id)
  : [])
const installed = computed(() => props.running && props.installedRoutes !== undefined
  ? new Set(props.installedRoutes.map(r => parseRouteCidr(r, true)?.text ?? r))
  : undefined)
const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return rows.value.filter(r => !needle || [r.cidr, r.source, r.peerId, r.nextHop].some(s => s?.toLowerCase().includes(needle)))
})
const selected = computed(() => rows.value.find(r => r.key === current.value))
const activeDetail = computed(() => !!current.value || !!editor.value)
const manual = computed(() => props.draft.routes ?? [])
const announcements = computed(() => props.draft.proxy_cidrs ?? [])
const fieldLabel = computed(() => editor.value?.kind === 'manual'
  ? t('Target subnet (IPv4 CIDR)', '目标网段（IPv4 CIDR）')
  : t('Local subnet (IPv4 CIDR)', '本机可代理网段（IPv4 CIDR）'))
const editorTitle = computed(() => editor.value?.kind === 'manual'
  ? editor.value.index === undefined ? t('Add manual route', '添加手动路由') : t('Edit manual route', '编辑手动路由')
  : editor.value?.index === undefined ? t('Add local advertisement', '添加本机宣告') : t('Edit local advertisement', '编辑本机宣告'))

function status(cidr: string) {
  if (!installed.value) return t('Unverified', '未核实')
  return installed.value.has(cidr) ? t('Installed in VPN', '已接管') : t('Not in VPN snapshot', '未接管')
}
function changeTab(value: Tab) {
  if (editor.value) return
  tab.value = value
  current.value = undefined
}
function openDiscovered(key: string) {
  current.value = key
  if (!props.wide) void nextTick(() => detailHeading.value?.focus())
}
function openEditor(kind: Kind, index?: number) {
  if (!props.editable || editor.value) return
  const raw = index === undefined ? '' : (kind === 'manual' ? manual.value[index] : announcements.value[index])
  const { original, mapped } = kind === 'announcement' ? splitAnnouncement(raw) : { original: raw, mapped: '' }
  confirmOverlap.value = false
  confirmDelete.value = false
  attempted.value = false
  editor.value = { kind, index, initial: index === undefined ? undefined : raw, original, mapped }
  if (!props.wide) void nextTick(() => editField.value?.focus())
}
function back() {
  if (editor.value) { editor.value = undefined; return true }
  if (current.value) { current.value = undefined; return true }
  if (tab.value === 'local') { tab.value = 'discovered'; return true }
  return false
}
function hasUnstagedEdits() {
  const e = editor.value
  if (!e) return false
  const initial = e.kind === 'announcement'
    ? splitAnnouncement(e.initial ?? '')
    : { original: e.initial ?? '', mapped: '' }
  return e.original !== initial.original || e.mapped !== initial.mapped
}
defineExpose({ back, hasUnstagedEdits })

const validation = computed(() => {
  const e = editor.value
  if (!e) return { error: '', warning: '', serialized: '', unchanged: false }
  const original = parseRouteCidr(e.original)
  const mapped = e.kind === 'announcement' && e.mapped.trim() ? parseRouteCidr(e.mapped) : undefined
  const serialized = original && mapped ? `${original.text}->${mapped.text}` : original?.text ?? ''
  const unchanged = e.index !== undefined && (e.initial === serialized
    || (e.kind === 'manual' ? e.original === e.initial : e.initial === [e.original, e.mapped].filter(Boolean).join('->')))
  let error = ''
  if (!original) error = t('Enter a canonical IPv4 network and prefix, such as 192.0.2.0/24.', '请输入 IPv4 网络地址和前缀，例如 192.0.2.0/24。')
  else if (e.kind === 'announcement' && e.mapped.trim() && (!mapped || mapped.prefix !== original.prefix))
    error = t('The mapped subnet must be a valid IPv4 CIDR with the same prefix length.', '映射后的 IPv4 网段必须有效，且前缀长度与原网段相同。')
  const own = e.kind === 'manual' ? manual.value : announcements.value
  if (!error && !unchanged && own.some((v, i) => {
    if (i === e.index) return false
    if (e.kind === 'manual') return (parseRouteCidr(v, true)?.text ?? v) === serialized
    const p = splitAnnouncement(v)
    const a = parseRouteCidr(p.original, true)?.text
    const b = parseRouteCidr(p.mapped, true)?.text
    return p.validShape && a && (p.mapped ? b && `${a}->${b}` === serialized : a === serialized)
  }))
    error = t('This exact route is already in the draft.', '草稿中已存在完全相同的路由。')
  const effective = mapped ?? original
  const candidates = [
    ...rows.value.map(r => r.cidr),
    ...manual.value.filter((_, i) => e.kind !== 'manual' || i !== e.index),
    ...announcements.value.filter((_, i) => e.kind !== 'announcement' || i !== e.index)
      .map(v => { const p = splitAnnouncement(v); return p.mapped || p.original }),
  ]
  const overlaps = effective && candidates.some(v => {
    const parsed = parseRouteCidr(v, true)
    return parsed !== undefined && overlapRoute(effective, parsed)
  })
  const warning = !error && !unchanged && effective && (overlaps || effective.prefix === 0)
    ? t('This network overlaps a currently visible route or covers all IPv4 traffic. Verify its effect before staging.', '此网段与当前可见路由重叠，或涵盖全部 IPv4 流量。加入草稿前请核对影响。')
    : ''
  return { error, warning, serialized, unchanged }
})
watch(() => [editor.value?.original, editor.value?.mapped], () => {
  confirmOverlap.value = false
  confirmDelete.value = false
})
function stage() {
  if (!props.editable || !editor.value) return
  if (validation.value.unchanged) { editor.value = undefined; return }
  attempted.value = true
  const { error, warning, serialized } = validation.value
  if (error || (warning && !confirmOverlap.value)) return
  const { kind, index } = editor.value
  const target = kind === 'manual' ? [...manual.value] : [...announcements.value]
  if (index === undefined) target.push(serialized)
  else target[index] = serialized
  if (kind === 'manual') {
    props.draft.routes = target
    props.draft.enable_manual_routes = true
  } else {
    if (index !== undefined) rekeyRestriction(announcements.value[index], serialized)
    props.draft.proxy_cidrs = target
  }
  editor.value = undefined
  emit('changed')
}
function rekeyRestriction(oldKey: string, newKey?: string) {
  const allow = props.draft.proxy_cidr_allow
  const next = rekeyRouteRestriction(allow, oldKey, newKey)
  if (next !== allow) props.draft.proxy_cidr_allow = next
}
function remove() {
  if (!props.editable || editor.value?.index === undefined) return
  if (!confirmDelete.value) { confirmDelete.value = true; return }
  const { kind, index } = editor.value
  const target = (kind === 'manual' ? manual.value : announcements.value).filter((_, i) => i !== index)
  if (kind === 'manual') {
    props.draft.routes = target
    if (!target.length) props.draft.enable_manual_routes = false
  } else {
    rekeyRestriction(announcements.value[index])
    props.draft.proxy_cidrs = target
  }
  editor.value = undefined
  emit('changed')
}
</script>

<template>
  <div class="et-routes" :class="{ 'et-routes-wide': wide }">
    <section v-show="wide || !activeDetail" class="et-routes-pane" :aria-label="t('Subnet route list', '子网路由列表')">
      <p class="et-sub et-muted">{{ name }} · {{ t('Route sources and VPN state', '路由来源与接管状态') }}</p>
      <div class="et-filter" role="group" :aria-label="t('Route source', '路由来源')">
        <button :aria-pressed="tab === 'discovered'" :disabled="!!editor" @click="changeTab('discovered')">{{ t('Discovered', '已发现') }}</button>
        <button :aria-pressed="tab === 'local'" :disabled="!!editor" @click="changeTab('local')">{{ t('Local configuration', '本机配置') }}</button>
      </div>
      <template v-if="tab === 'discovered'">
        <label class="et-search"><i class="pi pi-search" aria-hidden="true" /><input v-model="query" type="search" :placeholder="t('Search CIDR, node or next hop', '搜索 CIDR、节点或下一跳')" :aria-label="t('Search routes', '搜索路由')"></label>
        <h2>{{ t('Node advertisements · runtime, read-only', '节点宣告 · 运行时只读') }}</h2>
        <p v-if="!running || !info" class="et-privacy et-scope">{{ running ? t('No running route snapshot yet.', '尚未获取运行时路由快照。') : t('Connect to this network to discover its routes.', '连接此网络后才能获取已发现路由。') }}</p>
        <template v-else>
          <button v-for="r in filtered" :key="r.key" class="et-row" :class="{ highlighted: current === r.key }" :aria-current="current === r.key ? 'true' : undefined" @click="openDiscovered(r.key)">
            <span class="et-grow"><strong>{{ r.cidr }}</strong><small>{{ r.source }}<template v-if="r.nextHop"> · {{ t('Next hop', '下一跳') }}：{{ r.nextHop }}</template></small></span>
            <span class="et-pill" :class="{ neutral: !installed?.has(r.cidr) }">{{ status(r.cidr) }}</span><i class="pi pi-angle-right" aria-hidden="true" />
          </button>
          <p v-if="!filtered.length" class="et-privacy et-scope">{{ query.trim() ? t('No matching routes.', '没有匹配的路由。') : t('No subnet advertisements in this snapshot.', '当前快照中没有节点宣告的子网。') }}</p>
        </template>
        <p class="et-privacy et-scope"><strong>{{ t('Android VPN route snapshot', 'Android VPN 路由快照') }}</strong><br>{{ t('Installed means the exact subnet is in the VPN snapshot; it does not guarantee reachability.', '已接管只表示 VPN 快照包含此网段，不代表目标服务可达。') }}</p>
        <h2>{{ t('Local configuration', '本机配置') }}</h2>
        <button class="et-row" @click="changeTab('local')"><span class="et-grow"><strong>{{ t('Manual routes and local advertisements', '手动路由与本机宣告') }}</strong><small>{{ t('View this network profile’s local settings', '查看当前网络配置的本机设置') }}</small></span><i class="pi pi-angle-right" aria-hidden="true" /></button>
      </template>
      <template v-else>
        <p v-if="!editable" class="et-privacy et-scope">{{ t('You can view this profile, but not edit it.', '此网络配置可查看，不能编辑。') }}</p>
        <div class="et-routes-title"><h2>{{ t('Manual routes', '手动路由') }}</h2><button v-if="editable" class="et-button soft" :disabled="!!editor" @click="openEditor('manual')">{{ t('Add route', '新增路由') }}</button></div>
        <p v-if="!manual.length" class="et-privacy et-scope">{{ t('No manual routes configured.', '尚未配置手动路由。') }}</p>
        <template v-for="(r, i) in manual" :key="'manual-' + i">
          <button v-if="editable" class="et-row" :disabled="!!editor" @click="openEditor('manual', i)"><span class="et-grow"><strong>{{ r }}</strong><small>{{ t('Local routes into the VPN', '本机要接管的 IPv4 网段') }}</small></span><i class="pi pi-angle-right" aria-hidden="true" /></button>
          <div v-else class="et-row et-card"><strong>{{ r }}</strong></div>
        </template>
        <div class="et-routes-title"><h2>{{ t('Local advertisements', '本机宣告') }}</h2><button v-if="editable" class="et-button soft" :disabled="!!editor" @click="openEditor('announcement')">{{ t('Add subnet', '新增网段') }}</button></div>
        <p v-if="!announcements.length" class="et-privacy et-scope">{{ t('This device has no configured subnet advertisements.', '本机没有配置要宣告的子网。') }}</p>
        <template v-for="(r, i) in announcements" :key="'announcement-' + i">
          <button v-if="editable" class="et-row" :disabled="!!editor" @click="openEditor('announcement', i)"><span class="et-grow"><strong>{{ splitAnnouncement(r).original }}</strong><small v-if="splitAnnouncement(r).mapped">{{ t('Mapped to', '映射至') }} {{ splitAnnouncement(r).mapped }}</small></span><i class="pi pi-angle-right" aria-hidden="true" /></button>
          <div v-else class="et-row et-card"><strong>{{ r }}</strong></div>
        </template>
      </template>
    </section>

    <section v-show="wide || activeDetail" class="et-routes-pane" :aria-label="t('Route details', '路由详情')">
      <form v-if="editor" class="et-routes-form" @submit.prevent="stage">
        <h2 class="et-routes-hero">{{ editorTitle }}</h2>
        <div class="et-form">
          <label>{{ fieldLabel }}<input ref="editField" v-model="editor.original" type="text" autocomplete="off" spellcheck="false" placeholder="192.0.2.0/24" :readonly="!editable" :aria-invalid="attempted && !!validation.error"></label>
          <label v-if="editor.kind === 'announcement'">{{ t('Mapped subnet (optional)', '映射后的网段（可选）') }}<input v-model="editor.mapped" type="text" autocomplete="off" spellcheck="false" placeholder="198.51.100.0/24" :readonly="!editable"></label>
        </div>
        <p class="et-privacy et-scope">{{ editor.kind === 'manual'
          ? t('This is a local route, not a remote gateway selection. EasyTier chooses the next hop.', '这是本机路由，不是指定远端网关。下一跳由 EasyTier 路由表决定。')
          : t('Advertising a subnet does not open access. Existing restrictions are not changed by this editor.', '宣告不等于开放访问；编辑器不会改写已有访问限制。') }}</p>
        <p v-if="attempted && validation.error" class="et-alert" role="alert">{{ validation.error }}</p>
        <label v-if="validation.warning" class="et-privacy et-routes-warning"><input v-model="confirmOverlap" type="checkbox"> {{ validation.warning }}</label>
        <p v-if="attempted && validation.warning && !confirmOverlap" class="et-alert" role="alert">{{ t('Confirm the overlap warning to continue.', '请确认网段重叠提示后继续。') }}</p>
        <p class="et-privacy et-scope">{{ t('A draft does not affect the active connection; applying it may reconnect.', '保存草稿不会改变当前连接，应用配置可能重连。') }}</p>
        <div class="et-buttons et-sticky">
          <button class="et-button" type="button" @click="back">{{ t('Cancel', '取消') }}</button>
          <button class="et-button primary" type="submit" :disabled="!editable">{{ t('Save to draft', '保存到草稿') }}</button>
        </div>
        <button v-if="editable && editor.index !== undefined" type="button" class="et-link" @click="remove">{{ confirmDelete ? t('Confirm removal from draft', '确认从草稿删除') : t('Remove route', '删除此路由') }}</button>
      </form>
      <template v-else-if="selected">
        <h2 ref="detailHeading" tabindex="-1" class="et-routes-hero">{{ selected.cidr }} <span class="et-pill neutral">{{ t('Read-only', '只读') }}</span></h2>
        <dl class="et-card et-data">
          <div><dt>{{ t('Advertising node', '宣告节点') }}</dt><dd>{{ selected.source }}</dd></div>
          <div><dt>{{ t('Current next hop', '当前下一跳') }}</dt><dd>{{ selected.nextHop || t('Not supplied', '未提供') }}</dd></div>
          <div><dt>{{ t('Android VPN state', 'Android VPN 状态') }}</dt><dd>{{ status(selected.cidr) }}</dd></div>
        </dl>
        <p class="et-privacy et-scope">{{ t('Node advertisements are read-only here. Installation does not confirm reachability or identify a gateway for overlapping prefixes.', '这里不能修改远端节点。已接管不代表目标服务可达，也不代表重叠网段一定经此节点。') }}</p>
        <button v-if="selected.canOpenPeer" class="et-button et-full" @click="emit('peer', selected.peerId)">{{ t('View advertising node', '查看宣告节点') }}</button>
      </template>
      <p v-else class="et-privacy et-scope">{{ current ? t('The selected route is no longer in the runtime snapshot.', '当前快照中已无此路由。') : t('Select a subnet to view its details.', '选择一个网段查看详情。') }}</p>
    </section>
  </div>
</template>

<style scoped>
.et-routes { min-width: 0; }
.et-routes-wide { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); column-gap: 26px; align-items: start; }
:global(.et-android.et-wide .et-pane:only-child) > .et-routes-wide { max-width: none; margin-inline: 0; }
.et-routes-pane { min-width: 0; overflow-wrap: anywhere; }
.et-routes-wide > :last-child { border-inline-start: 1px solid var(--et-line); padding-inline-start: 20px; position: sticky; top: 4px; }
.et-fold .et-routes-wide {
  grid-template-columns: minmax(0, calc(var(--et-fold-left) - 20px)) minmax(0, 1fr);
  column-gap: max(1px, var(--et-fold-gap));
}
.et-fold .et-routes-wide > :first-child { padding-inline-end: 12px; }
.et-routes-hero { font-size: 1.24rem; display: flex; align-items: center; gap: 10px; margin: 0 0 15px; }
.et-routes-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 8px 0; }
.et-routes-title h2 { margin: 0; }
.et-routes-warning { display: block; background: var(--et-fail); color: var(--et-error); }
.et-routes-warning input { min-inline-size: 18px; min-block-size: 18px; vertical-align: middle; margin-inline-end: 6px; }
</style>
