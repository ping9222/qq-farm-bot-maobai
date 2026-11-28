<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { formatCount, useRanchActions } from '@/components/ranch/ranch-shared'
import RanchAnimalCard from '@/components/ranch/RanchAnimalCard.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import ConfirmModal from '@/components/ranch/ui/RanchConfirm.vue'
import { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'

const ranch = useRanchStore()
const { state, loading, error } = storeToRefs(ranch)
const { currentAccountId, currentAccount } = storeToRefs(useAccountStore())
const { disabled, request } = useRanchActions()
const friendStore = useFriendStore()
const toast = useToastStore()
const blacklistGids = computed(() => new Set(friendStore.blacklist.map(friend => String(friend.gid))))
const blacklistSaving = ref(false)
const isQqAccount = computed(() => String(currentAccount.value?.platform || 'qq').toLowerCase() === 'qq')
const knownFriendGids = computed(() => new Set(friendStore.knownFriendGids.map(String)))
const removal = ref<{ accountId: string, gid: number, name: string } | null>(null)
const removing = ref(false)
const actionDisabled = computed(() => disabled.value || blacklistSaving.value || removing.value || !!removal.value)

const friends = ref<any[]>([])
const listLoaded = ref(false)
const selected = ref('')
const query = ref('')
const page = ref(1)
const failedAvatars = ref<Record<string, boolean>>({})
let alive = true
onBeforeUnmount(() => { alive = false; ranch.reset() })

const visible = computed(() => {
  const keyword = query.value.trim()
  return keyword ? friends.value.filter(f => String(f.name || '').includes(keyword) || String(f.gid).includes(keyword)) : friends.value
})
const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / 20)))
const pagedFriends = computed(() => visible.value.slice((page.value - 1) * 20, page.value * 20))
watch(query, () => page.value = 1)
watch(pageCount, count => { if (page.value > count) page.value = count })
const detail = computed(() => selected.value && state.value?.friendRanch?.gid === selected.value ? state.value.friendRanch : null)
function formatFriendGold(value: unknown) {
  const gold = Number(value)
  return Number.isFinite(gold) && gold > 0 ? gold.toLocaleString('zh-CN') : '0'
}
const detailShelves = computed(() => (detail.value?.ranches || []).flatMap((r: any) => r.shelves.map((s: any) => ({ ...s, key: `${r.id}:${s.slot}` }))))

async function loadList(id: string) {
  await ranch.load(id, 'friends')
  if (id === String(currentAccountId.value || '') && state.value?.friends) {
    friends.value = state.value.friends
    listLoaded.value = true
  }
}

// 打开面板即满足“打开好友面板”任务条件：先静默上报，再读取好友列表。
async function enter(id: string) {
  const current = () => alive && id === String(currentAccountId.value || '')
  ranch.reset(id)
  await nextTick()
  if (!current())
    return
  const quote = await ranch.quote(id, 'reportEntry', { entry: 'friends' })
  if (quote && !quote.skipped && current())
    await ranch.execute(id, 'reportEntry', { entry: 'friends' }, quote.expected, { quiet: true })
  if (!current())
    return
  const reportError = error.value
  await loadList(id)
  if (current() && reportError && !error.value && state.value?.unlocked)
    error.value = reportError
}

watch([currentAccountId, () => currentAccount.value?.running], ([id]) => {
  removal.value = null
  selected.value = ''
  page.value = 1
  friends.value = []
  listLoaded.value = false
  if (id && currentAccount.value?.running)
    void enter(String(id))
  else if (id) { ranch.reset(String(id)); ranch.error = '账号未运行' }
  else ranch.reset()
}, { immediate: true })

async function toggle(friend: any) {
  const id = String(currentAccountId.value || '')
  if (!id || actionDisabled.value)
    return
  if (selected.value === friend.gid) {
    selected.value = ''
    return
  }
  selected.value = friend.gid
  await ranch.load(id, 'friends', undefined, friend.gid)
}
async function reloadList() {
  const id = String(currentAccountId.value || '')
  if (id && !actionDisabled.value) {
    selected.value = ''
    await loadList(id)
  }
}
async function toggleBlacklist(friend: any) {
  const id = String(currentAccountId.value || '')
  if (!id || actionDisabled.value)
    return
  blacklistSaving.value = true
  try {
    const result = await friendStore.toggleBlacklist(id, Number(friend.gid), {
      name: friend.name || '', avatarUrl: friend.avatarUrl || '', uin: friend.uin || '',
    })
    if (result?.ok === false)
      throw new Error(result.error || '更新黑名单失败')
  }
  catch (error: any) {
    if (alive && id === String(currentAccountId.value || ''))
      toast.error(error.response?.data?.error || error.message || '更新黑名单失败')
  }
  finally {
    blacklistSaving.value = false
  }
}

async function requestFriendAction(action: string, friend: any) {
  if (!actionDisabled.value)
    await request(action, { hostGid: friend.gid, ...(action === 'putMosquito' ? { all: true } : {}) })
}

function requestRemoval(friend: any) {
  const accountId = String(currentAccountId.value || '')
  if (accountId && !actionDisabled.value)
    removal.value = { accountId, gid: Number(friend.gid), name: friend.name || `GID ${friend.gid}` }
}

async function removeFromSyncList() {
  const chosen = removal.value
  if (!chosen || removing.value || chosen.accountId !== String(currentAccountId.value || ''))
    return
  removing.value = true
  const current = () => alive && chosen.accountId === String(currentAccountId.value || '') && removal.value === chosen
  try {
    const result = await friendStore.removeKnownFriendGid(chosen.accountId, chosen.gid)
    if (!current())
      return
    if (!result?.ok)
      throw new Error(result?.error || '移出同步列表失败')
    removal.value = null
    selected.value = ''
    toast.success(`已移出同步列表：${chosen.name}`)
    await loadList(chosen.accountId)
  }
  catch (error) {
    if (current())
      toast.error(getApiErrorMessage(error, '移出同步列表失败'))
  }
  finally {
    removing.value = false
  }
}
</script>

<template>
  <div class="friends">
    <div class="friends-list-summary"><input v-model="query" type="search" placeholder="搜索好友..." aria-label="搜索好友" class="f-search"><span>{{ visible.length }}/{{ friends.length }} 名好友</span></div>
    <div class="friends-list-actions"><RanchButton :loading="loading && !selected" :disabled="disabled && !loading" @click="reloadList"><span class="i-carbon-renew" />刷新列表</RanchButton></div>

    <RanchGate @retry="reloadList">
      <div v-if="loading && !listLoaded" class="friends__loading" role="status" aria-label="正在读取好友">
        <span class="i-svg-spinners-90-ring-with-bg" />
      </div>
      <EmptyState v-else-if="listLoaded && !friends.length" title="暂无好友" description="添加游戏好友后可以互相拜访牧场" icon="i-carbon-user-multiple" />
      <EmptyState v-else-if="listLoaded && !visible.length" title="没有匹配的好友" description="换个昵称或 GID 试试" icon="i-carbon-search" />

      <div v-else class="friends__list">
        <div v-for="friend in pagedFriends" :key="friend.gid" class="friend-card" :class="{ 'is-expanded': selected === friend.gid }">
          <div
            class="friend-row"
            role="button"
            tabindex="0"
            :aria-expanded="selected === friend.gid"
            :aria-label="`${friend.name}，展开牧场详情`"
            @click="toggle(friend)"
            @keydown.enter.self.prevent="toggle(friend)"
            @keydown.space.self.prevent="toggle(friend)"
          >
            <div class="friend-avatar">
              <img v-if="friend.avatarUrl && !failedAvatars[friend.gid]" :src="friend.avatarUrl" alt="" loading="lazy" @error="failedAvatars[friend.gid] = true">
              <span v-else class="i-carbon-user" />
            </div>
            <div class="friend-main">
              <div class="friend-name-row">
                <strong class="friend-name" :title="friend.name">{{ friend.name }}</strong>
                <span class="friend-gid">{{ friend.gid }}</span>
                <span v-if="friend.onlineStatus === 'online'" class="friend-status-tag is-online">在线</span>
                <span v-else-if="friend.onlineStatus === 'offline'" class="friend-status-tag is-offline">离线</span>
                <span v-if="friend.hasMonthCard === true" class="friend-month-card-tag">月卡</span>
              </div>
              <div v-if="friend.ranchProfileAvailable" class="friend-profile-meta">
                <span class="profile-tag">牧场 Lv.{{ friend.ranchLevel }}</span>
                <span class="profile-tag gold">{{ formatFriendGold(friend.ranchCoupon) }} 金券</span>
              </div>
              <div v-if="selected === friend.gid && detail" class="friend-tags">
                <span class="f-tag f-tag--level">牧场 Lv.{{ detail.level }}</span>
                <span class="f-tag" :class="{ 'f-tag--steal': detail.canSteal }">
                  <span class="i-carbon-shopping-bag" />{{ detail.canSteal ? `可偷 ${detail.stealableShelves} 个货架` : '暂无可偷产物' }}
                </span>
              </div>
            </div>
            <div class="friend-actions">
              <button type="button" class="fbtn steal" :disabled="actionDisabled" :aria-label="`偷取：${friend.name}`" @click.stop="requestFriendAction('steal', friend)">偷取</button>
              <button type="button" class="fbtn farm" :disabled="actionDisabled" :aria-label="`一键清理：${friend.name}`" @click.stop="requestFriendAction('cleanFriend', friend)">一键清理</button>
              <button type="button" class="fbtn bad" :disabled="actionDisabled" :aria-label="`放蚊子：${friend.name}`" @click.stop="requestFriendAction('putMosquito', friend)">放蚊子</button>
              <button
                type="button"
                class="fbtn shield"
                :disabled="actionDisabled"
                :aria-label="`${blacklistGids.has(String(friend.gid)) ? '移出黑名单' : '加入黑名单'}：${friend.name}`"
                :aria-pressed="blacklistGids.has(String(friend.gid))"
                @click.stop="toggleBlacklist(friend)"
              >{{ blacklistGids.has(String(friend.gid)) ? '移出黑名单' : '加入黑名单' }}</button>
              <button v-if="isQqAccount && knownFriendGids.has(String(friend.gid))" type="button" class="fbtn sync-remove" :disabled="actionDisabled" :aria-label="`移除同步列表：${friend.name}`" @click.stop="requestRemoval(friend)">移除同步列表</button>
            </div>
          </div>

          <div v-if="selected === friend.gid" class="friend-shelves">
            <div v-if="loading && !detail" class="flex justify-center py-6">
              <span class="i-svg-spinners-90-ring-with-bg text-2xl text-blue-600" />
            </div>
            <template v-else-if="detail">
              <p v-if="detail.notice" class="friend-shelves__notice" role="alert">
                {{ detail.notice }}
              </p>
              <div class="friend-interactions">
                <span>今日可抚摸 <b>{{ detail.strokeRemaining }}</b> 次</span>
                <span>今日可放蚊子 <b>{{ detail.mosquitoRemaining }}</b> 次</span>
              </div>
              <section v-for="pen in detail.ranches" :key="pen.id" class="friend-pen">
                <div class="friend-shelves__head">
                  <h4>{{ pen.name }} <small>蚊子 {{ pen.mosquitoes }} / {{ pen.mosquitoLimit }}</small></h4>
                </div>
                <div class="friend-pen__animals">
                  <RanchAnimalCard
                    v-for="animal in pen.animals" :key="animal.id" :animal="animal" :pen="pen.name"
                    friend actionable :disabled="actionDisabled"
                    @stroke="request('stroke', { hostGid: friend.gid, ranchId: pen.id, animalId: animal.id })"
                  />
                </div>
              </section>
              <div class="friend-shelves__head">
                <span><span class="i-carbon-box" aria-hidden="true" />货架产物</span>
                <RanchButton size="small" type="primary" :disabled="actionDisabled || !detail.canSteal" @click="requestFriendAction('steal', friend)">
                  <template #icon>
                    <span class="i-carbon-shopping-bag" />
                  </template>
                  一键偷取
                </RanchButton>
              </div>
              <div v-if="detailShelves.length" class="friend-shelves__grid">
                <div v-for="shelf in detailShelves" :key="shelf.key" class="shelf" :class="{ 'is-stealable': shelf.canSteal }">
                  <span class="shelf__slot">货架 {{ shelf.slot }}</span>
                  <div class="shelf__products">
                    <span v-for="product in shelf.products" :key="product.id" :title="product.name">
                      <img :src="product.image" alt="">{{ product.name }}<b>×{{ formatCount(product.count) }}</b>
                    </span>
                  </div>
                  <span class="shelf__state">{{ shelf.canSteal ? '可偷取' : '不可偷' }}</span>
                </div>
              </div>
              <p v-else class="friend-shelves__empty">
                好友的货架上暂时没有产物
              </p>
            </template>
            <p v-else-if="error" class="friend-shelves__notice" role="alert">
              {{ error }}
            </p>
          </div>
        </div>
      </div>
      <div v-if="pageCount > 1" class="friend-pagination"><RanchButton :disabled="page<=1" @click="page--">上一页</RanchButton><span>{{ page }} / {{ pageCount }}</span><RanchButton :disabled="page>=pageCount" @click="page++">下一页</RanchButton></div>
    </RanchGate>
    <ConfirmModal :show="!!removal" title="移除同步列表" :message="`确定将 ${removal?.name || ''} 移出同步列表吗？后续如果最近访客再次命中，这个 GID 仍可被自动同步回来。`" confirm-text="确认移除" :loading="removing" @confirm="removeFromSyncList" @cancel="!removing && (removal = null)" />
  </div>
</template>

<style scoped>
.friend-interactions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 20px;
  color: var(--c-text-dim);
  font-size: 12px;
}

.friend-interactions b {
  color: var(--c-accent);
}
.friend-pen {
  display: grid;
  gap: 10px;
  margin: 14px 0;
}
.friend-pen h4 {
  margin: 0;
  font-size: 14px;
}
.friend-pen h4 small {
  margin-left: 6px;
  color: var(--c-text-dim);
  font-weight: normal;
}
.friend-pen__animals {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: 10px;
}

.friends {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 24px;
}

.friends__count {
  color: var(--c-text-dim);
  font-size: 13px;
}

.friends__search {
  display: flex;
  width: 16rem;
  height: 34px;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid var(--c-border);
  border-radius: var(--ranch-control-radius);
  color: var(--c-text-dim);
  background: var(--c-surface);
}

.friends__search:focus-within {
  border-color: var(--c-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-accent) 14%, transparent);
}

.friends__search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: 0;
  color: var(--c-text);
  background: transparent;
  font-size: 13px;
}

.friends__loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--c-accent);
  font-size: 28px;
}

.friends__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.friend-card {
  overflow: hidden;
  border: 1px solid var(--c-border);
  border-radius: var(--ranch-card-radius);
  background: var(--c-surface);
  box-shadow:
    inset 0 1px 0 var(--c-surface-raised),
    var(--ranch-shadow);
  transition: border-color 0.15s ease;
}

.friend-card.is-expanded {
  border-color: color-mix(in srgb, var(--c-accent) 32%, var(--c-border));
}

.friend-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 20px;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.friend-row:hover {
  background: color-mix(in srgb, var(--c-bg) 60%, transparent);
}

.friend-row:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--c-accent) 55%, transparent);
  outline-offset: -2px;
}

.friend-avatar {
  display: grid;
  width: 44px;
  height: 44px;
  overflow: hidden;
  place-items: center;
  border-radius: 14px;
  color: var(--c-text-dim);
  background: var(--c-bg);
  font-size: 20px;
}

.friend-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.friend-main {
  min-width: 0;
}

.friend-name-row {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}

.friend-name {
  min-width: 0;
  overflow: hidden;
  color: var(--c-text);
  font-size: 15px;
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.friend-gid {
  flex: none;
  color: var(--c-text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.friend-status-tag,
.friend-month-card-tag,
.profile-tag {
  display: inline-flex;
  min-height: 18px;
  align-items: center;
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
}

.friend-status-tag.is-online { color: #15803d; background: rgba(34, 197, 94, .14); }
.friend-status-tag.is-offline { color: var(--c-text-dim); background: color-mix(in srgb, var(--c-border) 34%, transparent); }
.friend-month-card-tag { color: #b45309; background: rgba(245, 158, 11, .15); }

.friend-profile-meta {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}

.profile-tag { color: #347ff0; background: #dbeafe; }
.profile-tag.gold { color: #d97706; background: #fef3c7; }
:global(.dark) .friend-status-tag.is-online { color: #6ee7b7; background: rgba(34, 197, 94, .16); }
:global(.dark) .friend-month-card-tag { color: #f7c66a; background: rgba(245, 158, 11, .16); }
:global(.dark) .profile-tag { color: #9ec2ff; background: rgba(59, 130, 246, .18); }
:global(.dark) .profile-tag.gold { color: #f7c66a; background: rgba(245, 158, 11, .16); }

.friend-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.f-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 7px;
  color: var(--c-text-dim);
  background: var(--c-bg);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.f-tag--level {
  color: var(--c-text);
  font-weight: var(--fw-600);
}

.f-tag--steal {
  color: var(--c-accent);
  background: var(--ranch-blue-soft);
  font-weight: var(--fw-600);
}

.friend-shelves {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-top: 1px solid var(--c-border);
  background: color-mix(in srgb, var(--c-bg) 55%, transparent);
}

.friend-shelves__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.friend-shelves__head > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--c-text);
  font-size: 14px;
  font-weight: var(--fw-600);
}

.friend-shelves__notice {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  color: var(--ranch-danger);
  background: var(--ranch-danger-soft);
  font-size: 13px;
}

.friend-shelves__empty {
  margin: 0;
  color: var(--c-text-dim);
  font-size: 13px;
  text-align: center;
}

.friend-shelves__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: 8px;
}

.shelf {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--c-border);
  border-radius: 12px;
  background: var(--c-surface);
}

.shelf.is-stealable {
  border-color: color-mix(in srgb, var(--c-accent) 40%, var(--c-border));
}

.shelf__slot {
  color: var(--c-text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.shelf__products {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.shelf__products > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--c-text-dim);
  font-size: 13px;
}

.shelf__products img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.shelf__products b {
  color: var(--c-text);
  font-variant-numeric: tabular-nums;
}

.shelf__state {
  color: var(--c-text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.shelf.is-stealable .shelf__state {
  color: var(--c-accent);
  font-weight: var(--fw-600);
}

@media (max-width: 767px) {
  .friend-row {
    grid-template-columns: 40px minmax(0, 1fr) 20px;
    gap: 12px;
    padding: 12px;
  }

  .friend-avatar {
    width: 40px;
    height: 40px;
    border-radius: 12px;
  }

  .friends__search {
    width: auto;
    flex: 1;
  }

  .friend-shelves {
    padding: 12px;
  }
}

.friends { padding-bottom:0;gap:14px; }
.friends-list-summary { display:grid;justify-items:start;gap:10px;color:var(--c-text-dim);font-size:13px; }
.f-search { width:min(260px,100%);height:36px; }
.friends-list-actions { display:flex;min-height:54px;align-items:center;justify-content:flex-end;gap:8px;padding:10px 12px;border:1px solid var(--c-border);border-radius:9px;background:var(--c-surface); }
.friend-row { min-height:88px;grid-template-columns:44px minmax(0,1fr) auto;gap:12px;padding:14px 16px; }
.friend-card { border-radius:9px;box-shadow:0 2px 7px rgba(15,23,42,.05); }
.friend-avatar { border-radius:50%; }
.friend-name { font-size:14px; }
.f-tag { height:20px;padding:0 6px;border-radius:4px;font-size:11px; }
.friend-pagination { display:flex;align-items:center;justify-content:center;gap:10px;color:var(--c-text-dim);font-size:12px; }
.friend-actions { display:flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:6px; }
.fbtn { min-height:34px; padding:7px 12px; border:0; border-radius:6px; font-size:12px; font-weight:600; white-space:nowrap; cursor:pointer; transition:opacity .15s; }
.fbtn:hover { opacity:.8; }
.fbtn:active { transform:scale(.96); }
.fbtn:disabled { cursor:not-allowed; opacity:.5; }
.fbtn.steal { background:#dbeafe; color:#2563eb; }
.fbtn.farm { background:#dcfce7; color:#15803d; }
.fbtn.bad { background:#fef3c7; color:#d97706; }
.fbtn.shield { background:#f3e8ff; color:#7c3aed; }
.fbtn.sync-remove { background:rgba(245,158,11,.15); color:#d97706; }
@media(min-width:768px) and (max-width:1199px){.friend-actions{grid-column:2 / -1;justify-self:start;justify-content:flex-start}}
@media(max-width:767px){.friend-actions{display:grid;width:100%;grid-column:1 / -1;grid-template-columns:repeat(6,minmax(0,1fr));gap:5px}.friend-actions .fbtn{width:100%;min-width:0;grid-column:span 2;padding:6px 3px;font-size:11px}.friend-actions .fbtn.shield,.friend-actions .fbtn.sync-remove{grid-column:span 3}}
@media(max-width:767px){.f-search{width:100%}.friend-row{grid-template-columns:40px minmax(0,1fr);gap:9px;padding:11px}.friend-avatar{width:40px;height:40px}.friend-name-row{flex-wrap:wrap;gap:4px 6px}.friend-profile-meta{margin-top:4px}.friend-shelves{padding:10px}.friend-interactions{gap:8px}.friend-pen__animals{grid-template-columns:repeat(2,minmax(0,1fr))}}

</style>
