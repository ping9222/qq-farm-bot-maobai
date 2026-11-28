<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent } from 'vue'
import '@/components/ranch/ranch.css'
import { useRoute, useRouter } from 'vue-router'
import { provideRanchActions, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchQuoteModal from '@/components/ranch/RanchQuoteModal.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import SectionNav from '@/components/ui/SectionNav.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'

type Section = 'personal' | 'illustrated' | 'mall' | 'friends' | 'activity'
/** instance 相同的页签共用一个面板实例（同一份数据，只切换展示），不重新读取。 */
interface Tab { key: string, label: string, description?: string, icon: string, panel: any, props?: Record<string, unknown>, instance?: string }

const RanchAnimalsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchAnimalsPanel.vue'))
const RanchFacilitiesPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFacilitiesPanel.vue'))
const RanchBagPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBagPanel.vue'))
const RanchCareerPanel = defineAsyncComponent(() => import('@/components/ranch/RanchCareerPanel.vue'))
const RanchTaskPanel = defineAsyncComponent(() => import('@/components/ranch/RanchTaskPanel.vue'))
const RanchBookPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBookPanel.vue'))
const RanchMallPanel = defineAsyncComponent(() => import('@/components/ranch/RanchMallPanel.vue'))
const RanchFriendsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFriendsPanel.vue'))
const RanchActivityPanel = defineAsyncComponent(() => import('@/components/ranch/RanchActivityPanel.vue'))
const Friends = defineAsyncComponent(() => import('@/views/Friends.vue'))

// 与农场对应页面使用同样的分区：个人（牧场/设施/背包/生涯/任务）、图鉴、商城等。
const SECTIONS: Record<Section, Tab[]> = {
  personal: [
    { key: 'animals', label: '我的牧场', description: '查看与管理牧场状态', icon: 'i-carbon-pet-image-o', panel: RanchAnimalsPanel },
    { key: 'facilities', label: '牧场设施', description: '查看与升级牧场设施', icon: 'i-carbon-building', panel: RanchFacilitiesPanel },
    { key: 'bag', label: '我的背包', description: '查看背包中的幼崽与道具', icon: 'i-carbon-inventory-management', panel: RanchBagPanel },
    { key: 'career', label: '个人生涯', description: '查看牧场累计与产物排行', icon: 'i-carbon-trophy', panel: RanchCareerPanel },
    { key: 'tasks', label: '我的任务', description: '查看与领取每日任务', icon: 'i-carbon-task', panel: RanchTaskPanel },
  ],
  illustrated: [
    { key: 'normal', label: '动物图鉴', description: '查看动物收集与解锁情况', icon: 'i-carbon-book', panel: RanchBookPanel, props: { kind: 'normal' }, instance: 'book' },
    { key: 'giant', label: '巨大图鉴', description: '查看巨大动物与体重奖励', icon: 'i-carbon-gem', panel: RanchBookPanel, props: { kind: 'giant' }, instance: 'book' },
  ],
  mall: [
    { key: 'shop', label: '牧场商店', icon: 'i-carbon-shopping-bag', panel: RanchMallPanel, props: { tab: 'shop' } },
    { key: 'market', label: '仓鼠集市', icon: 'i-carbon-store', panel: RanchMallPanel, props: { tab: 'market' } },
    { key: 'cans', label: '罐头商城', icon: 'i-carbon-shopping-cart', panel: RanchMallPanel, props: { tab: 'cans' } },
  ],
  friends: [{ key: 'friends', label: '好友列表', description: '查看好友牧场与互动状态', icon: 'i-carbon-user-multiple', panel: RanchFriendsPanel }],
  activity: [{ key: 'activity', label: '活动列表', description: '查看服务器全部牧场活动', icon: 'i-carbon-calendar', panel: RanchActivityPanel }],
}

const route = useRoute()
const router = useRouter()
const { currentAccountId } = storeToRefs(useAccountStore())
const { pending } = provideRanchActions()
const { busy } = storeToRefs(useRanchStore())
// 读取中允许切换页签（旧请求的结果会被丢弃）；写入和确认期间锁定。
const locked = computed(() => busy.value || !!pending.value)
useRanchUnmountReset()

const section = computed<Section>(() => (route.meta.ranchSection as Section) || 'personal')
const tabs = computed(() => SECTIONS[section.value] || SECTIONS.personal)
const current = computed(() => tabs.value.find(tab => tab.key === route.query.tab) || tabs.value[0]!)

function selectTab(key: string) {
  if (key === current.value.key || locked.value)
    return
  router.replace({ query: { ...route.query, tab: key === tabs.value[0]!.key ? undefined : key } })
}
</script>

<template>
  <div class="ranch-page ranch-workspace ui-page" :class="`ranch-${section}`">
    <Friends v-if="section === 'friends'" game-space="ranch" :navigation-disabled="locked">
      <template #friend-list><RanchFriendsPanel /></template>
    </Friends>
    <div v-else :class="section === 'mall' ? 'ranch-shop-content' : 'reference-split'">
      <SectionNav v-if="section !== 'mall'" :items="tabs" :selected="current.key" label="牧场功能" :disabled="locked" @select="selectTab" />
      <section class="ranch-main" :class="{ 'personal-content': section === 'personal', 'illustrated-main': section === 'illustrated', 'activity-content': section === 'activity' }">
        <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
        <component :is="current.panel" v-else :key="`${section}:${currentAccountId}:${current.instance || current.key}`" v-bind="section === 'mall' ? { ...current.props, tabs } : current.props" @select-tab="selectTab" />
      </section>
    </div>
    <RanchQuoteModal />
  </div>
</template>

<style scoped>
.ranch-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

/* 与农场个人页一致：面板纵向排列，Tab 吸顶，工具栏在桌面端吸在 Tab 下方。 */
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 10px;
  }
}
.ranch-main { min-width: 0; }
.ranch-friends { font-size: 14px; }
.personal-content, .friends-content, .activity-content { padding: 14px; border: 1px solid var(--c-border); border-radius: var(--card-radius); background: var(--c-surface); box-shadow: var(--ui-page-shadow); }
.ranch-workspace :deep(.personal-panel__card) { border: 0; border-radius: 0; padding: 0; background: transparent; box-shadow: none; }
.ranch-workspace :deep(.personal-panel) { padding-bottom: 0; }
@media(max-width:1023px){.personal-content,.friends-content,.activity-content{padding:12px}}
</style>
