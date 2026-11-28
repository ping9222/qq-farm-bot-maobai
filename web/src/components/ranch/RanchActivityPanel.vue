<script setup lang="ts">
import RanchButton from '@/components/ranch/ui/RanchButton.vue'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ranch/ui/RanchEmpty.vue'
import { useRanchStore } from '@/stores/ranch'

/** 牧场活动目录（服务端场景 2）。每日首次分享属于每日礼包，在“个人 → 我的任务”中。 */
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('activities')
const { serverNow } = useRanchClock()

const activities = computed<any[]>(() => state.value?.activities || [])

function phase(activity: any) {
  if (activity.startTime > serverNow.value)
    return { text: '即将开始', tone: 'soon' }
  if (activity.endTime > 0 && activity.endTime <= serverNow.value)
    return { text: '已结束', tone: 'ended' }
  return { text: '进行中', tone: 'live' }
}
function range(activity: any) {
  const format = (ms: number) => new Date(ms).toLocaleDateString('zh-CN', { timeZone:'Asia/Shanghai', month: 'numeric', day: 'numeric' })
  if (!activity.startTime)
    return ''
  return activity.endTime > 0 ? `${format(activity.startTime)} – ${format(activity.endTime)}` : `${format(activity.startTime)} 起`
}
</script>

<template>
  <div class="activity">
    <RanchGate @retry="refresh">
      <div class="page-toolbar !mb-0">
        <h3 class="activity-heading">活动列表 <small>共 {{ activities.length }} 个牧场活动</small></h3>
        <div class="page-toolbar__actions">
          <RanchButton secondary circle title="刷新活动" aria-label="刷新活动" :loading="loading" @click="refresh">
            <template #icon>
              <span class="i-carbon-renew" />
            </template>
          </RanchButton>
        </div>
      </div>

      <EmptyState v-if="!activities.length" title="当前没有牧场活动" description="牧场开启限时活动后会显示在这里" icon="i-carbon-calendar" />
      <section v-else class="farm-card rounded-2xl p-5">
        <ul class="events">
          <li v-for="activity in activities" :key="activity.id" class="event">
            <span class="event__name">{{ activity.name }}</span>
            <span class="event__range">{{ range(activity) }}</span>
            <span class="event__phase" :class="`is-${phase(activity).tone}`">{{ phase(activity).text }}</span>
          </li>
        </ul>
      </section>
    </RanchGate>
  </div>
</template>

<style scoped>
.activity {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.activity__count {
  color: var(--c-text-dim);
  font-size: 13px;
}

.events {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.event {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 10px 4px;
  font-size: 14px;
}

.event + .event {
  border-top: 1px solid var(--c-border);
}

.event__name {
  min-width: 0;
  overflow: hidden;
  color: var(--c-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.event__range {
  color: var(--c-text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.event__phase {
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 20px;
}

.event__phase.is-live {
  color: var(--c-accent);
  background: var(--ranch-blue-soft);
}

.event__phase.is-soon {
  color: var(--c-accent);
  background: var(--ranch-blue-soft);
}

.event__phase.is-ended {
  color: var(--c-text-dim);
  background: var(--c-bg);
}
.activity{padding-bottom:0}.page-toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px}.activity-heading{margin:0;font-size:18px;font-weight:700}.activity-heading small{margin-left:8px;color:var(--c-text-dim);font-size:12px;font-weight:400}.farm-card{padding:0;border:0}.event{padding:16px 4px}.event__name{font-size:14px}.activity{min-height:360px}@media(max-width:640px){.event{grid-template-columns:minmax(0,1fr) auto;gap:6px}.event__range{grid-column:1;grid-row:2}.event__phase{grid-column:2;grid-row:1 / 3}.activity-heading small{display:block;margin:4px 0 0}}
</style>
