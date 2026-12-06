<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { NetworkTypes } from 'easytier-frontend-lib'
import { canonicalDomain, canonicalIp, conflictingListener, endpoint, inheritedRule, isLoopback, listenerAt, readRuleKey, referencesTo, rewriteEndpoint, splitEndpoint, validDomain, validPort } from './android-network-dns'
import type { TcpForward } from './android-network-dns'

const props = defineProps<{
  draft: NetworkTypes.NetworkConfig
  editable: boolean
  zh: boolean
  wide: boolean
  vpnDnsState: 'applied' | 'disabled' | 'pending' | 'unknown' | 'inactive'
}>()
const emit = defineEmits<{ changed: [] }>()
const t = (en: string, zh: string) => props.zh ? zh : en
const area = ref<'rules' | 'ports'>('rules')
const detail = ref<'rule' | 'port' | null>(null)
const search = ref('')
const filter = ref<'all' | 'ipv4' | 'group'>('all')
const portSearch = ref('')
const error = ref('')
const impactOpen = ref(false)
const deleteRuleConfirm = ref(false)
const deletePortConfirm = ref(false)
const discardConfirm = ref(false)
let pendingSwitch: (() => void) | undefined
const originalRule = ref<string | null>(null)
const originalPort = ref<string | null>(null)
const domain = ref('')
const ipv4 = ref(false)
const ruleEndpoint = ref('')
const bindIp = ref('127.0.0.1')
const bindPort = ref<string | number>('')
const targetIp = ref('')
const targetPort = ref<string | number>('')
const rules = computed(() => props.draft.split_dns ?? {})
const forwards = computed(() => props.draft.port_forwards ?? [])
const collator = computed(() => new Intl.Collator(props.zh ? 'zh' : 'en', { numeric: true }))
const sortText = (a: string, b: string) => collator.value.compare(a, b)
const ruleRows = computed(() => Object.entries(rules.value).map(([key, value]) => {
  const { domain, ipv4 } = readRuleKey(key)
  const inherited = inheritedRule(key, rules.value)
  return { key, domain, value, ipv4, inherited }
}).sort((a, b) => sortText(a.domain, b.domain)))
const explicitCount = computed(() => ruleRows.value.filter(rule => rule.ipv4).length)
const allPorts = computed(() => {
  const ports = new Map<string, { addr: string; configured: boolean; target?: string; refs: string[] }>()
  for (const value of Object.values(rules.value)) {
    const addr = splitEndpoint(value)?.value ?? value
    if (!ports.has(addr))
      ports.set(addr, { addr, configured: false, refs: referencesTo(rules.value, addr) })
  }
  for (const forward of forwards.value) {
    const ip = canonicalIp(forward.bind_ip)
    if (forward.proto.toLowerCase() !== 'tcp' || !ip || !isLoopback(ip) || !validPort(forward.bind_port))
      continue
    const addr = endpoint(ip, forward.bind_port)
    ports.set(addr, { addr, configured: true, target: endpoint(forward.dst_ip, forward.dst_port), refs: referencesTo(rules.value, addr) })
  }
  return Array.from(ports.values()).sort((a, b) => sortText(a.addr, b.addr))
})
const selectablePorts = computed(() => allPorts.value.filter(port => port.configured))
const portByAddress = computed(() => new Map(allPorts.value.map(port => [port.addr, port])))
const filteredPorts = computed(() => {
  const q = portSearch.value.trim().toLowerCase()
  return allPorts.value.filter(port => !q || [port.addr, port.target ?? '', ...port.refs].some(s => s.toLowerCase().includes(q)))
})
const filteredRules = computed(() => {
  const q = search.value.trim().toLowerCase()
  return ruleRows.value.filter(rule => {
    if (filter.value === 'ipv4' && !rule.ipv4)
      return false
    return !q || [rule.key, rule.value, portByAddress.value.get(splitEndpoint(rule.value)?.value ?? rule.value)?.target ?? ''].some(s => s.toLowerCase().includes(q))
  })
})
const ruleGroups = computed(() => {
  const groups = new Map<string, typeof ruleRows.value>()
  for (const rule of filteredRules.value) {
    const group = filter.value === 'group' ? splitEndpoint(rule.value)?.value ?? rule.value : ''
    const items = groups.get(group) ?? []
    items.push(rule)
    groups.set(group, items)
  }
  return Array.from(groups.entries()).sort(([a], [b]) => sortText(a, b))
})
const currentPort = computed(() => originalPort.value === null ? undefined : portByAddress.value.get(originalPort.value))
const inheritedFrom = computed(() => inheritedRule(domain.value, rules.value, originalRule.value ?? undefined))
const previewTarget = computed(() => portByAddress.value.get(splitEndpoint(ruleEndpoint.value)?.value ?? ruleEndpoint.value)?.target)
const rawRuleSnapshot = computed(() => JSON.stringify([domain.value, ipv4.value, ruleEndpoint.value]))
const rawPortSnapshot = computed(() => JSON.stringify([bindIp.value, String(bindPort.value), targetIp.value, String(targetPort.value)]))
const editSnapshot = ref('')
const hasFieldChanges = computed(() => !!detail.value && editSnapshot.value !== (detail.value === 'rule' ? rawRuleSnapshot.value : rawPortSnapshot.value))
watch(rawPortSnapshot, () => { impactOpen.value = false })
const stateLabel = computed(() => ({
  applied: t('Used by the current Android VPN', '当前 Android VPN 已接管 DNS'),
  disabled: t('The current Android VPN is not using EasyTier DNS', '当前 Android VPN 未使用 EasyTier DNS'),
  pending: t('Android VPN differs from the configuration', '当前 Android VPN 与配置不一致'),
  unknown: t('Android VPN DNS not verified', 'Android VPN DNS 未核实'),
  inactive: t('This network is not using Android VPN', '此网络未使用 Android VPN'),
})[props.vpnDnsState])

function clearDetail() {
  detail.value = null
  error.value = ''
  impactOpen.value = false
  deleteRuleConfirm.value = false
  deletePortConfirm.value = false
  discardConfirm.value = false
  pendingSwitch = undefined
}

function confirmDiscard() {
  const action = pendingSwitch
  clearDetail()
  action?.()
}

function keepEditing() {
  discardConfirm.value = false
  pendingSwitch = undefined
}

function switchPane(action: () => void) {
  if (props.editable && hasFieldChanges.value) {
    pendingSwitch = action
    discardConfirm.value = true
  } else {
    action()
  }
}

function back(): boolean {
  if (deleteRuleConfirm.value || deletePortConfirm.value || impactOpen.value) {
    deleteRuleConfirm.value = false
    deletePortConfirm.value = false
    impactOpen.value = false
    return true
  }
  if (discardConfirm.value) {
    keepEditing()
    return true
  }
  if (detail.value) {
    switchPane(clearDetail)
    return true
  }
  if (area.value === 'ports') {
    area.value = 'rules'
    return true
  }
  return false
}
defineExpose({ back, hasUnstagedEdits: () => hasFieldChanges.value })

function useDns(evt: Event) {
  if (!props.editable)
    return
  const next = (evt.target as HTMLInputElement).checked
  if (next !== !!props.draft.enable_magic_dns) {
    props.draft.enable_magic_dns = next
    emit('changed')
  }
}

function editRule(key?: string) {
  clearDetail()
  originalRule.value = key ?? null
  const decoded = key === undefined ? { domain: '', ipv4: false } : readRuleKey(key)
  domain.value = decoded.domain
  ipv4.value = decoded.ipv4
  ruleEndpoint.value = key === undefined ? selectablePorts.value[0]?.addr ?? '' : rules.value[key]
  editSnapshot.value = rawRuleSnapshot.value
  detail.value = 'rule'
}

function saveRule() {
  if (!props.editable)
    return
  error.value = ''
  const old = originalRule.value
  const name = domain.value.trim()
  const previous = old === null ? undefined : readRuleKey(old)
  const unchangedName = name === previous?.domain && ipv4.value === previous.ipv4
  const key = unchangedName ? old! : name + (ipv4.value ? '!v4' : '')
  const value = ruleEndpoint.value
  if (old === key && rules.value[key] === value) {
    clearDetail()
    return
  }
  if (!validDomain(name) && !unchangedName) {
    error.value = t('Enter a valid domain suffix or single label.', '请输入有效的域名后缀或单标签名称。')
    return
  }
  if (key !== old && Object.keys(rules.value).some(other => other !== old && canonicalDomain(other) === canonicalDomain(key))) {
    error.value = t('This domain already has a rule. Edit the existing rule.', '此后缀已有规则，请编辑原规则。')
    return
  }
  const parsed = splitEndpoint(value)
  if (!parsed || !isLoopback(parsed.ip) || listenerAt(forwards.value, value) < 0) {
    error.value = t('Select a configured TCP loopback listener.', '请选择一个已配置的本机 TCP 转发入口。')
    return
  }
  const next = Object.entries(rules.value).filter(([other]) => other !== old)
  next.push([key, value])
  props.draft.split_dns = Object.fromEntries(next)
  emit('changed')
  clearDetail()
}

function deleteRule() {
  if (!props.editable || originalRule.value === null || !deleteRuleConfirm.value)
    return
  props.draft.split_dns = Object.fromEntries(Object.entries(rules.value).filter(([key]) => key !== originalRule.value))
  emit('changed')
  clearDetail()
}

function showPorts() {
  clearDetail()
  area.value = 'ports'
}

function editPort(addr?: string) {
  clearDetail()
  originalPort.value = addr ?? null
  const index = addr !== undefined ? listenerAt(forwards.value, addr) : -1
  const forward = forwards.value[index]
  const parsed = addr !== undefined ? splitEndpoint(addr) : undefined
  bindIp.value = forward?.bind_ip ?? parsed?.ip ?? '127.0.0.1'
  bindPort.value = forward?.bind_port ?? parsed?.port ?? ''
  targetIp.value = forward?.dst_ip ?? ''
  targetPort.value = forward?.dst_port ?? ''
  editSnapshot.value = rawPortSnapshot.value
  detail.value = 'port'
}

function savePort() {
  if (!props.editable)
    return
  error.value = ''
  const old = originalPort.value
  const existing = old === null ? -1 : listenerAt(forwards.value, old)
  const ip = canonicalIp(bindIp.value)
  const port = Number(bindPort.value)
  const dest = canonicalIp(targetIp.value)
  const destPort = Number(targetPort.value)
  if (!ip || !isLoopback(ip) || !validPort(port)) {
    error.value = t('The listener must be a loopback IP and a port from 1 to 65535.', '本机入口必须是回环 IP，且端口须在 1 到 65535 之间。')
    return
  }
  if (!dest || !validPort(destPort)) {
    error.value = t('Enter a valid destination IP and a port from 1 to 65535.', '请输入有效的目标 IP，且端口须在 1 到 65535 之间。')
    return
  }
  const addr = endpoint(ip, port)
  if (conflictingListener(forwards.value, ip, port, existing)) {
    error.value = t('Another TCP listener already uses this address and port.', '其他 TCP 入口已占用此地址和端口。')
    return
  }
  const previous = forwards.value[existing]
  if (previous && canonicalIp(previous.bind_ip) === ip && previous.bind_port === port
    && canonicalIp(previous.dst_ip) === dest && previous.dst_port === destPort) {
    clearDetail()
    return
  }

  const affected = new Set([
    ...(old === null ? [] : referencesTo(rules.value, old)),
    ...referencesTo(rules.value, addr),
  ])
  if (affected.size && !impactOpen.value) {
    impactOpen.value = true
    return
  }
  const result: TcpForward = {
    ...previous,
    bind_ip: ip,
    bind_port: port,
    dst_ip: dest,
    dst_port: destPort,
    proto: previous?.proto ?? 'tcp',
  }
  props.draft.port_forwards = existing < 0 ? [...forwards.value, result]
    : forwards.value.map((forward, i) => i === existing ? result : forward)
  if (old !== null && old !== addr && referencesTo(rules.value, old).length)
    props.draft.split_dns = rewriteEndpoint(rules.value, old, addr)
  emit('changed')
  clearDetail()
}

const impactRefs = computed(() => {
  const refs = new Set(currentPort.value?.refs ?? [])
  const ip = canonicalIp(bindIp.value)
  if (ip && validPort(Number(bindPort.value)))
    for (const key of referencesTo(rules.value, endpoint(ip, Number(bindPort.value))))
      refs.add(key)
  return Array.from(refs).sort(sortText)
})

function deletePort() {
  if (!props.editable || !deletePortConfirm.value || !currentPort.value || currentPort.value.refs.length)
    return
  const index = listenerAt(forwards.value, currentPort.value.addr)
  if (index < 0)
    return
  props.draft.port_forwards = forwards.value.filter((_, i) => i !== index)
  emit('changed')
  clearDetail()
}
</script>

<template>
  <div class="et-dns" :class="{ 'is-wide': wide }">
    <section v-show="wide || !detail" class="dns-pane dns-index" :aria-label="t('DNS configuration', 'DNS 配置')">
      <template v-if="area === 'rules'">
        <label class="dns-row dns-switch">
          <span>
            <strong>{{ t('Use EasyTier DNS in Android', '让 Android 使用 EasyTier DNS') }}</strong>
            <small>{{ t('Only applies to this network configuration.', '仅对此网络配置生效。') }}</small>
            <small class="dns-status">{{ stateLabel }}</small>
          </span>
          <input type="checkbox" role="switch" :checked="!!draft.enable_magic_dns" :disabled="!editable" @change="useDns">
        </label>
        <div class="dns-heading">
          <h2>{{ t('Split DNS rules', '分流规则') }}</h2>
          <button v-if="editable" type="button" class="dns-link" @click="switchPane(() => editRule())">
            {{ t('+ Add rule', '＋ 新建规则') }}
          </button>
        </div>
        <input v-model="search" type="search" class="dns-input" :aria-label="t('Search DNS rules', '搜索分流规则')" :placeholder="t('Search suffix, listener, or destination', '搜索后缀、端口或转发目标')">
        <div class="dns-filters" :aria-label="t('Filter rules', '分流规则筛选')">
          <button type="button" :aria-pressed="filter === 'all'" @click="filter = 'all'">
            {{ t('All', '全部') }} {{ ruleRows.length }}
          </button>
          <button type="button" :aria-pressed="filter === 'ipv4'" @click="filter = 'ipv4'">
            {{ t('Explicit IPv4 mode', '显式 IPv4 模式') }} {{ explicitCount }}
          </button>
          <button type="button" :aria-pressed="filter === 'group'" @click="filter = 'group'">
            {{ t('By listener', '按转发入口') }}
          </button>
        </div>
        <button class="dns-row dns-nav" type="button" @click="switchPane(showPorts)">
          <span>
            <strong>{{ t('DNS forwarding listeners', 'DNS 转发入口') }}</strong>
            <small>{{ t('Local TCP listeners and their destinations', '查看本机 TCP 入口和目标') }} · {{ allPorts.length }}</small>
          </span>
          <i class="pi pi-angle-right" aria-hidden="true" />
        </button>
        <p v-if="!filteredRules.length" class="dns-notice">
          {{ ruleRows.length ? t('No matching split DNS rules.', '没有符合筛选的分流规则。') : t('No split DNS rules configured.', '尚未配置分流规则。') }}
        </p>
        <template v-for="[group, items] in ruleGroups" :key="group">
          <h3 v-if="group" class="dns-group">{{ group }}</h3>
          <button v-for="rule in items" :key="rule.key" type="button" class="dns-row" :class="{ selected: detail === 'rule' && originalRule === rule.key }" @click="switchPane(() => editRule(rule.key))">
            <span><strong>{{ rule.domain || '.' }}</strong><small>{{ rule.value }} · TCP</small></span>
            <span class="dns-pill">{{ rule.ipv4 ? t('IPv4 mode', 'IPv4 模式') : rule.inherited ? t('Inherited', '继承 IPv4') : t('Unfiltered', '不过滤') }}</span>
            <i class="pi pi-angle-right" aria-hidden="true" />
          </button>
        </template>
      </template>

      <template v-else>
        <button type="button" class="dns-link dns-return" @click="back">
          <i class="pi pi-angle-left" aria-hidden="true" /> {{ t('Split DNS rules', '返回分流规则') }}
        </button>
        <div class="dns-heading">
          <h2>{{ t('DNS forwarding listeners', 'DNS 转发入口') }}</h2>
          <button v-if="editable" type="button" class="dns-link" @click="switchPane(() => editPort())">
            {{ t('+ Add listener', '＋ 新建入口') }}
          </button>
        </div>
        <p class="dns-notice">{{ t('DNS suffix → local TCP listener → destination. Configuration does not verify reachability.', '域名后缀 → 本机 TCP 入口 → 转发目标。配置不代表目标可达。') }}</p>
        <input v-model="portSearch" type="search" class="dns-input" :aria-label="t('Search forwarding listeners', '搜索转发入口')" :placeholder="t('Search listener, destination, or rule', '搜索端口、转发目标或规则')">
        <p v-if="!filteredPorts.length" class="dns-notice">
          {{ t('No matching TCP listener.', '没有符合筛选的 TCP 入口。') }}
        </p>
        <button v-for="port in filteredPorts" :key="port.addr" type="button" class="dns-row" :class="{ selected: detail === 'port' && originalPort === port.addr }" @click="switchPane(() => editPort(port.addr))">
          <span><strong>{{ port.addr }}</strong><small>{{ port.target ? t('To ', '目标 ') + port.target : t('No matching TCP listener', '未找到对应 TCP 入口') }}</small></span>
          <span v-if="port.refs.length" class="dns-pill">{{ port.refs.length }} {{ t('rules', '条规则') }}</span>
          <i class="pi pi-angle-right" aria-hidden="true" />
        </button>
      </template>
    </section>

    <section v-show="wide || detail" class="dns-pane dns-detail" :aria-label="t('DNS details', 'DNS 详情')">
      <template v-if="detail === 'rule'">
        <div class="dns-heading">
          <h2>{{ editable ? originalRule === null ? t('Add DNS rule', '新建 DNS 规则') : t('Edit DNS rule', '编辑 DNS 规则') : t('DNS rule', 'DNS 规则详情') }}</h2>
          <span v-if="!editable" class="dns-pill">{{ t('Read-only', '只读') }}</span>
        </div>
        <form class="dns-form" @submit.prevent="saveRule">
          <label>
            <span>{{ t('Domain suffix', '域名后缀') }}</span>
            <input v-model="domain" class="dns-input" :disabled="!editable" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="office.example">
            <small>{{ t('Matches this name and subdomains. Single-label names are accepted.', '匹配此域名及其子域，也接受单标签名称。') }}</small>
          </label>
          <label>
            <span>{{ t('DNS record policy', '解析策略') }}</span>
            <select v-model="ipv4" class="dns-input" :disabled="!editable">
              <option :value="false">{{ t('No explicit filter', '不设独立过滤') }}</option>
              <option :value="true">{{ t('IPv4 mode', 'IPv4 模式') }}</option>
            </select>
          </label>
          <p v-if="ipv4 || inheritedFrom" class="dns-notice">
            <strong v-if="inheritedFrom">{{ t('Inherits IPv4 mode from ', '继承上级域 IPv4 模式：') }}{{ readRuleKey(inheritedFrom).domain }}</strong>
            <strong v-else>{{ t('IPv4 mode (!v4)', 'IPv4 模式（!v4）') }}</strong>
            <small>{{ t('Does not return AAAA, HTTPS, or SVCB for matching names.', '对匹配名称不返回 AAAA、HTTPS、SVCB 记录。') }}</small>
          </p>
          <label>
            <span>{{ t('Local TCP listener', '转发入口（TCP）') }}</span>
            <select v-if="editable" v-model="ruleEndpoint" class="dns-input">
              <option disabled value="">{{ t('Choose a configured listener', '请选择已配置的转发入口') }}</option>
              <option v-if="ruleEndpoint && !selectablePorts.some(p => p.addr === ruleEndpoint)" :value="ruleEndpoint">
                {{ ruleEndpoint }}
              </option>
              <option v-for="port in selectablePorts" :key="port.addr" :value="port.addr">{{ port.addr }}</option>
            </select>
            <input v-else :value="ruleEndpoint" class="dns-input" disabled>
          </label>
          <p class="dns-notice">
            <strong>{{ previewTarget ? t('Destination · ', '转发目标 · ') + previewTarget : t('No matching listener configured', '没有匹配的本机入口') }}</strong>
            <small>{{ t('Changing one rule does not edit the shared listener.', '修改此规则不会改动共享入口。') }}</small>
          </p>
          <p v-if="error" class="dns-error" role="alert">{{ error }}</p>
          <div v-if="deleteRuleConfirm" class="dns-notice">
            <strong>{{ t('Remove this rule from the draft?', '从草稿删除此规则？') }}</strong>
            <small>{{ t('Other rules and the listener are not modified.', '其他规则及转发入口不会改动。') }}</small>
            <button type="button" class="dns-link dns-delete" @click="deleteRule">{{ t('Confirm removal', '确认删除') }}</button>
          </div>
          <button v-else-if="editable && originalRule !== null" type="button" class="dns-link dns-delete" @click="deleteRuleConfirm = true">
            {{ t('Delete this rule', '删除此规则') }}
          </button>
          <div v-if="discardConfirm" class="dns-notice" role="status">
            <strong>{{ t('Discard edits not yet saved to the draft?', '放弃尚未保存到草稿的改动？') }}</strong>
            <button type="button" class="dns-link dns-delete" @click="confirmDiscard">{{ t('Discard edits', '放弃改动') }}</button>
            <button type="button" class="dns-link" @click="keepEditing">{{ t('Keep editing', '继续编辑') }}</button>
          </div>
          <div class="dns-actions">
            <button type="button" @click="back">{{ editable ? t('Cancel', '取消') : t('Back', '返回') }}</button>
            <button v-if="editable" type="submit" class="primary">{{ t('Save to draft', '保存到草稿') }}</button>
          </div>
        </form>
      </template>

      <template v-else-if="detail === 'port'">
        <div class="dns-heading">
          <h2>{{ editable ? originalPort === null ? t('Add TCP listener', '新建 TCP 入口') : t('Edit TCP listener', '编辑 TCP 入口') : t('TCP listener', 'TCP 入口详情') }}</h2>
          <span v-if="!editable" class="dns-pill">{{ t('Read-only', '只读') }}</span>
        </div>
        <form class="dns-form" @submit.prevent="savePort">
          <div class="dns-field-grid">
            <label>
              <span>{{ t('Loopback IP', '本机回环 IP') }}</span>
              <input v-model="bindIp" class="dns-input" :disabled="!editable" autocapitalize="off" spellcheck="false" placeholder="127.0.0.1">
            </label>
            <label>
              <span>{{ t('Local port', '入口端口') }}</span>
              <input v-model="bindPort" class="dns-input" :disabled="!editable" type="number" min="1" max="65535" inputmode="numeric" placeholder="5301">
            </label>
            <label>
              <span>{{ t('Destination IP', '目标 IP') }}</span>
              <input v-model="targetIp" class="dns-input" :disabled="!editable" autocapitalize="off" spellcheck="false" placeholder="192.0.2.53">
            </label>
            <label>
              <span>{{ t('Destination port', '目标端口') }}</span>
              <input v-model="targetPort" class="dns-input" :disabled="!editable" type="number" min="1" max="65535" inputmode="numeric" placeholder="53">
            </label>
          </div>
          <p class="dns-notice">
            <strong>{{ impactRefs.length }} {{ t('linked rules', '条关联规则') }}</strong>
            <small>{{ t('Changing this listener can affect all linked rules. If the bind address changes, the links follow it.', '改动入口会影响所有关联规则。修改绑定地址时，关联规则会同步更新。') }}</small>
          </p>
          <details v-if="impactRefs.length" :open="impactOpen">
            <summary>{{ t('Review linked rules', '查看引用规则') }}（{{ impactRefs.length }}）</summary>
            <ul class="dns-references">
              <li v-for="key in impactRefs" :key="key">{{ key }}</li>
            </ul>
          </details>
          <p v-if="impactOpen" class="dns-notice" role="status">{{ t('Check the affected rules, then confirm saving to the draft.', '核对受影响的规则，再确认保存到草稿。') }}</p>
          <p v-if="error" class="dns-error" role="alert">{{ error }}</p>
          <div v-if="deletePortConfirm" class="dns-notice">
            <strong>{{ t('Remove this unreferenced listener from the draft?', '从草稿删除此未被引用的入口？') }}</strong>
            <button type="button" class="dns-link dns-delete" @click="deletePort">{{ t('Confirm removal', '确认删除') }}</button>
          </div>
          <button v-else-if="editable && currentPort?.configured && !currentPort.refs.length" type="button" class="dns-link dns-delete" @click="deletePortConfirm = true">
            {{ t('Delete this listener', '删除此入口') }}
          </button>
          <div v-if="discardConfirm" class="dns-notice" role="status">
            <strong>{{ t('Discard edits not yet saved to the draft?', '放弃尚未保存到草稿的改动？') }}</strong>
            <button type="button" class="dns-link dns-delete" @click="confirmDiscard">{{ t('Discard edits', '放弃改动') }}</button>
            <button type="button" class="dns-link" @click="keepEditing">{{ t('Keep editing', '继续编辑') }}</button>
          </div>
          <div class="dns-actions">
            <button type="button" @click="back">{{ editable ? t('Cancel', '取消') : t('Back', '返回') }}</button>
            <button v-if="editable" type="submit" class="primary">{{ impactOpen ? t('Confirm and save to draft', '确认保存到草稿') : impactRefs.length ? t('Review effects and save', '查看影响并保存') : t('Save to draft', '保存到草稿') }}</button>
          </div>
        </form>
      </template>

      <p v-else-if="wide" class="dns-notice dns-placeholder">
        {{ area === 'rules' ? t('Select a rule to view or edit it.', '请选择规则查看或编辑。') : t('Select a listener to inspect its destination and linked rules.', '请选择入口查看目标及引用规则。') }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.et-dns { display: grid; gap: 1rem; align-items: start; text-align: start; min-width: 0; }
.et-dns.is-wide { grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 1rem; }
:global(.et-fold) .et-dns.is-wide { grid-template-columns: minmax(0, var(--et-dns-left, calc(var(--et-fold-left) - 20px))) minmax(0, 1fr); column-gap: var(--et-dns-gap, max(1px,var(--et-fold-gap))); }
:global(.et-fold) .et-dns.is-wide .dns-index { padding-inline-end: 1rem; }
.dns-pane { min-width: 0; overflow-wrap: anywhere; }
.is-wide .dns-detail { border-inline-start: 1px solid var(--et-line); padding-inline-start: 1rem; }
.et-dns h2 { margin: 0; font-size: 1rem; line-height: 1.3; }
.dns-heading { display: flex; gap: .6rem; align-items: center; justify-content: space-between; margin-block: .6rem; min-height: 2.75rem; }
.dns-row { display: flex; width: 100%; min-height: 3.8rem; gap: .6rem; align-items: center; justify-content: space-between; text-align: start; margin-block-end: .55rem; }
.et-dns .dns-row { background: var(--et-card); border: 1px solid var(--et-line); border-radius: 1rem; padding: .65rem .8rem; }
.et-dns .dns-row.selected { background: var(--et-soft); border-color: var(--et-accent); }
.dns-row span:first-child { flex: 1; min-width: 0; }
.dns-row strong,.dns-row small,.dns-notice small,.dns-notice strong { display: block; }
.dns-row .pi { color: var(--et-accent); }
.et-dns .dns-status { margin-top: .25rem; color: var(--et-accent); }
.dns-switch input { appearance: none; width: 2.5rem; height: 1.45rem; min-width: 2.5rem; border-radius: 1rem; background: var(--et-line); position: relative; border: 1px solid var(--et-muted); cursor: pointer; }
.dns-switch input:checked { background: var(--et-action); border-color: var(--et-action); }
.dns-switch input::after { content: ''; position: absolute; top: .1rem; inset-inline-start: .11rem; width: 1.1rem; height: 1.1rem; background: var(--et-card); border-radius: 1rem; }
.dns-switch input:checked::after { inset-inline-start: 1.12rem; }
.dns-switch input:disabled { opacity: .65; cursor: default; }
.dns-input { box-sizing: border-box; width: 100%; min-width: 0; padding: .55rem .75rem; min-height: 2.75rem; color: var(--et-ink); border-radius: .75rem; border: 1px solid var(--et-line); background: var(--et-card); font: inherit; }
.dns-input::placeholder { color: var(--et-muted); opacity: 1; }
.dns-input:disabled { color: var(--et-muted); opacity: 1; }
.dns-filters { display: flex; flex-wrap: wrap; gap: .35rem; margin: .55rem 0; }
.et-dns .dns-filters button,.dns-pill { padding: .32rem .55rem; color: var(--et-accent); border-radius: 1rem; background: var(--et-soft); font-size: .72rem; }
.et-dns .dns-filters button { min-height: 2.75rem; border: 1px solid var(--et-line); background: var(--et-card); }
.et-dns .dns-filters button[aria-pressed="true"] { background: var(--et-soft); border-color: var(--et-accent); font-weight: 650; }
.dns-pill { white-space: nowrap; }
.dns-group { margin: 1rem 0 .4rem; font-size: .8rem; color: var(--et-muted); }
.et-dns .dns-link { min-height: 2.75rem; padding: .2rem .1rem; color: var(--et-accent); font-weight: 680; text-align: start; }
.et-dns .dns-delete { color: var(--et-error); }
.dns-form { display: grid; gap: .8rem; }
.dns-form label { display: grid; gap: .28rem; min-width: 0; }
.dns-form label > span { font-weight: 660; }
.dns-field-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: .8rem; }
.et-dns .dns-notice,.et-dns .dns-error { background: var(--et-soft); padding: .65rem .75rem; border-radius: .75rem; margin: 0 0 .6rem; color: var(--et-accent); font-size: .8rem; }
.et-dns .dns-error { background: var(--et-fail); color: var(--et-error); }
.et-dns summary { min-height: 2.75rem; padding: .45rem .2rem; cursor: pointer; color: var(--et-accent); }
.dns-references { max-height: 9.5rem; overflow: auto; margin: 0; }
.dns-actions { display: flex; gap: .5rem; flex-wrap: wrap; position: sticky; bottom: 0; padding-block: .5rem; background: var(--et-bg); }
.et-dns .dns-actions button { flex: 1 1 auto; min-height: 2.75rem; padding-inline: .75rem; border-radius: .75rem; border: 1px solid var(--et-line); background: var(--et-card); color: var(--et-accent); font-weight: 680; }
.et-dns .dns-actions button.primary { color: var(--et-on); background: var(--et-action); border-color: var(--et-action); }
</style>
