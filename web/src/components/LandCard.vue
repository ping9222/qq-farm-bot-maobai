<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSharedNow } from '@/composables/useSharedNow'

const props = defineProps<{
  land: any
  showActions?: boolean
}>()

const emit = defineEmits<{
  (e: 'fertilize', landId: number): void
  (e: 'remove', landId: number): void
}>()

const land = computed(() => props.land)
const now = useSharedNow()
const mutantImageErrors = ref<Set<number>>(new Set())
const collectionImageErrors = ref<Set<string>>(new Set())

const remainingMatureSec = computed(() => {
  const matureAtMs = Number(land.value.matureAtMs) || 0
  if (matureAtMs > 0)
    return Math.max(0, Math.ceil((matureAtMs - now.value) / 1000))
  return Math.max(0, Number(land.value.matureInSec) || 0)
})

const growProgress = computed(() => {
  const matureInSec = remainingMatureSec.value
  const totalGrowTime = land.value.totalGrowTime || 0
  
  if (totalGrowTime <= 0 || matureInSec <= 0) {
    return 0
  }
  
  const progress = Math.min(100, Math.max(0, (matureInSec / totalGrowTime) * 100))
  return progress
})

function getLandStatusClass(land: any) {
  const status = land.status
  const level = Number(land.level) || 0

  if (status === 'locked')
    return 'bg-gray-100 dark:bg-gray-800 opacity-60 border-dashed'

  let baseClass = 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700'

  // 土地等级样式
  switch (level) {
    case 1: // 黄土地
      baseClass = 'bg-yellow-100/80 dark:bg-yellow-900/20 border-yellow-300 dark:border-yellow-700'
      break
    case 2: // 红土地
      baseClass = 'bg-red-100/80 dark:bg-red-900/20 border-red-300 dark:border-red-700'
      break
    case 3: // 黑土地
      baseClass = 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600'
      break
    case 4: // 金土地
      baseClass = 'bg-amber-100/80 dark:bg-amber-900/20 border-amber-300 dark:border-amber-600'
      break
    case 5: // 紫土地
      baseClass = 'bg-purple-100/80 dark:bg-purple-900/20 border-purple-300 dark:border-purple-700'
      break
    case 6: // 黑晶土地
      baseClass = 'bg-cyan-100/80 dark:bg-cyan-900/20 border-cyan-300 dark:border-cyan-700'
      break
  }

  // 状态叠加
  if (status === 'dead')
    return 'bg-gray-200 dark:bg-gray-700 border-gray-300 dark:border-gray-600 grayscale'

  if (status === 'harvestable')
    return `${baseClass} ring-2 ring-yellow-500 ring-offset-1 dark:ring-offset-gray-900`

  if (status === 'stealable')
    return `${baseClass} ring-2 ring-purple-500 ring-offset-1 dark:ring-offset-gray-900`

  if (status === 'growing')
    return baseClass

  return baseClass
}

function formatTime(sec: number) {
  if (sec <= 0)
    return ''
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return `${h > 0 ? `${h}:` : ''}${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

function getSafeImageUrl(url: string) {
  if (!url)
    return ''
  if (url.startsWith('http://'))
    return url.replace('http://', 'https://')
  return url
}

function getLandTypeName(level: number) {
  const typeMap: Record<number, string> = {
    0: '普通',
    1: '黄土地',
    2: '红土地',
    3: '黑土地',
    4: '金土地',
    5: '紫土地',
    6: '蓝晶土地',
  }
  return typeMap[Number(level) || 0] || ''
}

function getLandTypeClass(level: number) {
  const classMap: Record<number, string> = {
    0: 'land-type--normal',
    1: 'land-type--yellow',
    2: 'land-type--red',
    3: 'land-type--black',
    4: 'land-type--gold',
    5: 'land-type--purple',
    6: 'land-type--blue-crystal',
  }
  return classMap[Number(level) || 0] || 'land-type--normal'
}
const mutantNameMap: Record<number, string> = {
  1: '冰冻',
  2: '爱心',
  3: '暗化',
  4: '湿润',
  5: '黄金',
  6: '哈哈',
  7: '塔塔',
  8: '荷华',
  9: '月华',
  10: '绵绵',
  11: '蝶梦',
  12: '闪电',
  14: '晶辉',
}
const mutantDescMap: Record<number, string> = {
  1: '售价 x3',
  2: '产量 x3',
  3: '售价 x2',
  4: '产量 x2',
  5: '产出黄金果实',
  6: '产出哈哈小南瓜',
  7: '产出哈哈南瓜塔',
  8: '产出荷花',
  9: '产出月华宝荷',
  10: '产出绵绵糖果',
  11: '产出蝶梦星铃',
  12: '售价 x4',
  14: '产量 x4',
}

const displayMutants = computed(() => {
  const byId = new Map<number, any>()
  const detailed = land.value?.mutants || land.value?.mutantEffects || []
  for (const item of Array.isArray(detailed) ? detailed : []) {
    const id = Number(item?.id || item?.configId) || 0
    if (id > 0)
      byId.set(id, { ...item, id })
  }
  for (const rawId of (land.value?.mutantConfigIds || [])) {
    const id = Number(rawId) || 0
    if (id > 0 && !byId.has(id))
      byId.set(id, { id })
  }

  return [...byId.values()]
    .sort((a, b) => a.id - b.id)
    .map((item) => {
      const name = item.name || mutantNameMap[item.id] || `变异#${item.id}`
      return {
        ...item,
        name,
        image: item.id === 18 ? '' : item.image || `/game-config/seed_images_named/mutant/${item.id}.png`,
        collections: item.id === 18
          ? (Array.isArray(item.collections) && item.collections.length
              ? item.collections
              : [{ seriesId: 0, itemId: 0, name: '藏品变异', image: '' }])
          : [],
        description: item.effectLabel || item.desc || item.tips || mutantDescMap[item.id] || '未知变异类型',
      }
    })
})

function handleMutantImageError(id: number) {
  mutantImageErrors.value = new Set([...mutantImageErrors.value, id])
}

function handleCollectionImageError(key: string) {
  collectionImageErrors.value = new Set([...collectionImageErrors.value, key])
}

function getPlantSizeText(land: any) {
  const size = Number(land?.plantSize) || 1
  if (size <= 1)
    return ''
  return `${size}x${size}`
}
</script>

<template>
  <div
    class="relative min-h-[120px] flex flex-col items-center border rounded-lg p-1.5 transition dark:border-gray-700 sm:p-2 hover:shadow-md"
    :class="getLandStatusClass(land)"
  >
    <div class="absolute left-1 top-1 text-[10px] text-gray-400 font-mono">
      #{{ land.id }}
    </div>
    <div class="absolute right-1 flex gap-0.5" style="top: 1px">
      <div v-if="land.resonance && Number(land.purpleCrystalResonanceExpBonus) > 0" class="group relative">
        <img
          :src="'/game-config/effects/crystal.png'"
          class="h-4 w-4 object-contain"
          alt="共鸣"
          loading="lazy"
        >
        <div class="absolute bottom-full left-1/2 mb-1 hidden whitespace-nowrap rounded bg-gray-800 px-2 py-1 text-[10px] text-white shadow-lg group-hover:block -translate-x-1/2 dark:bg-gray-700">
          共鸣 · 经验加成{{ Number(land.purpleCrystalResonanceExpBonus) }}%
        </div>
      </div>
      <template v-for="mutant in displayMutants" :key="mutant.id">
        <template v-if="mutant.id === 18">
          <div v-for="collection in mutant.collections" :key="`${collection.seriesId}:${collection.itemId}`" class="group relative">
            <img
              v-if="collection.image && !collectionImageErrors.has(`${collection.seriesId}:${collection.itemId}`)"
              :src="collection.image"
              class="h-4 w-4 object-contain"
              :alt="collection.name"
              :title="collection.name"
              loading="lazy"
              @error="handleCollectionImageError(`${collection.seriesId}:${collection.itemId}`)"
            >
            <span v-else class="i-carbon-catalog h-4 w-4 text-cyan-600 dark:text-cyan-300" />
            <div class="absolute bottom-full left-1/2 mb-1 hidden whitespace-nowrap rounded bg-gray-800 px-2 py-1 text-[10px] text-white shadow-lg group-hover:block -translate-x-1/2 dark:bg-gray-700">
              {{ collection.name }} · 蓝晶土地藏品变异
            </div>
          </div>
        </template>
        <div v-else class="group relative">
          <img
            v-if="!mutantImageErrors.has(mutant.id)"
            :src="mutant.image"
            class="h-4 w-4 object-contain"
            :class="{ 'opacity-55': mutant.pending }"
            :alt="mutant.name"
            loading="lazy"
            @error="handleMutantImageError(mutant.id)"
          >
          <span v-else class="i-carbon-flash-filled h-4 w-4 text-amber-500" />
          <div class="absolute bottom-full left-1/2 mb-1 hidden whitespace-nowrap rounded bg-gray-800 px-2 py-1 text-[10px] text-white shadow-lg group-hover:block -translate-x-1/2 dark:bg-gray-700">
            {{ mutant.name }} · {{ mutant.description }}<template v-if="mutant.pending && mutant.etaSec > 0"> · {{ formatTime(mutant.etaSec) }} 后出现</template>
          </div>
        </div>
      </template>
      <span
        v-if="land.plantSize > 1"
        class="rounded bg-pink-100 px-1 py-0.5 text-[10px] text-pink-700 dark:bg-pink-900/30 dark:text-pink-300"
      >合种 {{ getPlantSizeText(land) }}</span>
    </div>
    <div class="mb-1 mt-4 h-8 w-8 flex items-center justify-center sm:h-10 sm:w-10">
      <img
        v-if="land.seedImage"
        :src="getSafeImageUrl(land.seedImage)"
        class="max-h-full max-w-full object-contain"
        loading="lazy"
        referrerpolicy="no-referrer"
      >
      <div v-else class="i-carbon-sprout text-xl text-gray-300" />
    </div>

    <div
      class="crop-name w-full truncate px-1 text-center"
      :title="land.plantName ? `${land.plantName}${land.phaseName ? `（${land.phaseName}）` : ''}` : '-'"
    >
      <span>{{ land.plantName || '-' }}</span><span v-if="land.plantName && land.phaseName" class="crop-phase">（{{ land.phaseName }}）</span>
    </div>

    <div class="mb-0.5 mt-0.5 w-full text-center text-[10px] text-gray-500">
      <span v-if="remainingMatureSec > 0" class="text-orange-500">
        预计 {{ formatTime(remainingMatureSec) }} 后成熟
      </span>
      <span v-else>
        {{ land.phaseName || (land.status === 'locked' ? '未解锁' : '未开垦') }}
      </span>
    </div>

    <div v-if="remainingMatureSec > 0 && land.totalGrowTime > 0" class="w-full px-1">
      <div class="rainbow-progress-bar">
        <div 
          class="rainbow-progress-fill"
          :style="{ width: `${growProgress}%` }"
        />
      </div>
    </div>

    <div class="land-info-tags">
      <span class="land-tag land-type-tag" :class="getLandTypeClass(land.level)">
        {{ getLandTypeName(land.level) }}
      </span>
      <span class="land-tag season-tag">
        <span class="i-carbon-calendar" />
        季数 {{ land.totalSeason > 0 ? (`${land.currentSeason}/${land.totalSeason}`) : '-/-' }}
      </span>
    </div>

    <!-- Status Badges -->
    <div class="mt-auto flex origin-bottom scale-90 gap-0.5 text-[10px]">
      <span v-if="land.needWater" class="rounded bg-blue-100 px-0.5 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">水</span>
      <span v-if="land.needWeed" class="rounded bg-green-100 px-0.5 text-green-700 dark:bg-green-900/30 dark:text-green-400">草</span>
      <span v-if="land.needBug" class="rounded bg-red-100 px-0.5 text-red-700 dark:bg-red-900/30 dark:text-red-400">虫</span>
      <!-- For friends view -->
      <span v-if="land.status === 'harvestable'" class="rounded bg-orange-100 px-0.5 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">可偷</span>
    </div>

    <div v-if="showActions && land.status !== 'locked'" class="action-bar mt-2 w-full">
      <button
        v-if="land.status === 'growing' && remainingMatureSec > 0"
        class="action-btn fertilize-btn"
        title="使用有机肥料催熟"
        @click.stop="emit('fertilize', (land.masterLandId || land.master_land_id) > 0 ? (land.masterLandId || land.master_land_id) : land.id)"
      >
        <span class="i-carbon-flash-filled" />
        <span>催熟</span>
      </button>
      <button
        v-if="land.plantName"
        class="action-btn remove-btn"
        title="铲除作物"
        @click.stop="emit('remove', land.id)"
      >
        <span class="i-carbon-trash-can" />
        <span>铲除</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.crop-name {
  font-size: 12px;
  font-weight: 700;
  line-height: 16px;
}

.crop-phase {
  color: #64748b;
  font-size: 10px;
  font-weight: 600;
}

:global(.dark) .crop-phase {
  color: #94a3b8;
}

.rainbow-progress-bar {
  width: 85%;
  margin: 0 auto;
  height: 6px;
  background: linear-gradient(145deg, #f0f0f0, #e6e6e6);
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 
    inset 3px 3px 6px rgba(0, 0, 0, 0.1),
    inset -3px -3px 6px rgba(255, 255, 255, 0.9),
    2px 2px 4px rgba(0, 0, 0, 0.05);
  position: relative;
}

.rainbow-progress-bar::before {
  content: '';
  position: absolute;
  top: 1px;
  left: 2px;
  right: 2px;
  height: 3px;
  background: linear-gradient(90deg, rgba(255,255,255,0.8), rgba(255,255,255,0.2));
  border-radius: 10px 10px 0 0;
  pointer-events: none;
}

.rainbow-progress-fill {
  height: 100%;
  background: linear-gradient(
    90deg,
    #ff6b9d 0%,
    #ff9f43 20%,
    #ffd32a 40%,
    #26de81 60%,
    #45aaf2 80%,
    #a55eea 100%
  );
  border-radius: 10px;
  transition: width 1s linear;
  position: relative;
  box-shadow: 
    inset 0 2px 4px rgba(255, 255, 255, 0.6),
    inset 0 -1px 2px rgba(0, 0, 0, 0.1);
  animation: cute-pulse 2s ease-in-out infinite;
}

.rainbow-progress-fill::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(255, 255, 255, 0.4) 50%,
    transparent 100%
  );
  animation: shimmer 2s infinite;
  border-radius: 10px;
}

@keyframes cute-pulse {
  0%, 100% {
    filter: brightness(1) saturate(1);
  }
  50% {
    filter: brightness(1.1) saturate(1.1);
  }
}

@keyframes shimmer {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(100%);
  }
}

@media (prefers-color-scheme: dark) {
  .rainbow-progress-bar {
    background: linear-gradient(145deg, #2a2a2a, #1e1e1e);
    box-shadow: 
      inset 3px 3px 6px rgba(0, 0, 0, 0.3),
      inset -3px -3px 6px rgba(60, 60, 60, 0.3),
      2px 2px 4px rgba(0, 0, 0, 0.2);
  }

  .rainbow-progress-bar::before {
    background: linear-gradient(90deg, rgba(255,255,255,0.1), rgba(255,255,255,0.02));
  }

  .rainbow-progress-fill {
    box-shadow: 
      inset 0 2px 4px rgba(255, 255, 255, 0.2),
      inset 0 -1px 2px rgba(0, 0, 0, 0.2);
  }
}

.land-info-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  margin-top: 12px;
  margin-bottom: 4px;
}

.land-tag {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.land-type-tag { border: 1px solid; }
.land-type--normal { color: #6b7280; border-color: rgba(107, 114, 128, .3); background: rgba(107, 114, 128, .1); }
.land-type--yellow { color: #b45309; border-color: rgba(251, 191, 36, .4); background: rgba(251, 191, 36, .15); }
.land-type--red { color: #b91c1c; border-color: rgba(239, 68, 68, .4); background: rgba(239, 68, 68, .15); }
.land-type--black { color: #374151; border-color: rgba(55, 65, 81, .4); background: rgba(55, 65, 81, .15); }
.land-type--gold { color: #92400e; border-color: rgba(245, 158, 11, .4); background: rgba(245, 158, 11, .15); }
.land-type--purple { color: #7e22ce; border-color: rgba(168, 85, 247, .4); background: rgba(168, 85, 247, .15); }
.land-type--blue-crystal { color: #0369a1; border-color: rgba(14, 165, 233, .42); background: rgba(14, 165, 233, .13); }
.season-tag { color: #0369a1; border: 1px solid rgba(56, 189, 248, .3); background: rgba(56, 189, 248, .1); }
.season-tag .i-carbon-calendar { font-size: 10px; }

.action-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 3px;
}

.action-btn {
  position: relative;
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  gap: 2px;
  padding: 3px 6px;
  border: 1.5px solid;
  border-radius: 10px;
  background: transparent;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: .2s cubic-bezier(.4, 0, .2, 1);
}

.action-btn::before {
  position: absolute;
  top: 0;
  left: -100%;
  width: 100%;
  height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, .2), transparent);
  content: '';
  transition: left .5s;
}
.action-btn:hover::before { left: 100%; }
.action-btn:active { transform: scale(.95); transition: transform .1s; }
.action-btn .i-carbon-flash-filled,
.action-btn .i-carbon-trash-can { font-size: 10px; transition: transform .2s; }
.action-btn:hover .i-carbon-flash-filled { transform: rotate(-15deg) scale(1.1); }
.action-btn:hover .i-carbon-trash-can { transform: scale(1.1); }

.fertilize-btn {
  color: #15803d;
  border-color: #86efac;
  background: linear-gradient(135deg, rgba(134, 239, 172, .2), rgba(74, 222, 128, .1));
  box-shadow: 0 2px 8px rgba(21, 128, 61, .15);
}
.fertilize-btn:hover {
  color: #166534;
  border-color: #4ade80;
  background: linear-gradient(135deg, rgba(134, 239, 172, .4), rgba(74, 222, 128, .2));
  box-shadow: 0 4px 12px rgba(21, 128, 61, .25);
  transform: translateY(-1px);
}

.remove-btn {
  color: #dc2626;
  border-color: #fca5a5;
  background: linear-gradient(135deg, rgba(252, 165, 165, .2), rgba(248, 113, 113, .1));
  box-shadow: 0 2px 8px rgba(220, 38, 38, .15);
}
.remove-btn:hover {
  color: #b91c1c;
  border-color: #f87171;
  background: linear-gradient(135deg, rgba(252, 165, 165, .4), rgba(248, 113, 113, .2));
  box-shadow: 0 4px 12px rgba(220, 38, 38, .25);
  transform: translateY(-1px);
}

:global(.dark) .land-type--normal { color: #9ca3af; border-color: rgba(156, 163, 175, .3); background: rgba(156, 163, 175, .15); }
:global(.dark) .land-type--yellow { color: #fbbf24; border-color: rgba(251, 191, 36, .4); background: rgba(251, 191, 36, .2); }
:global(.dark) .land-type--red { color: #f87171; border-color: rgba(248, 113, 113, .4); background: rgba(248, 113, 113, .2); }
:global(.dark) .land-type--black { color: #d1d5db; border-color: rgba(209, 213, 219, .3); background: rgba(209, 213, 219, .15); }
:global(.dark) .land-type--gold { color: #fbbf24; border-color: rgba(245, 158, 11, .4); background: rgba(245, 158, 11, .2); }
:global(.dark) .land-type--purple { color: #c084fc; border-color: rgba(192, 132, 252, .4); background: rgba(192, 132, 252, .2); }
:global(.dark) .land-type--blue-crystal { color: #67e8f9; border-color: rgba(103, 232, 249, .38); background: rgba(8, 145, 178, .2); }
:global(.dark) .season-tag { color: #38bdf8; border-color: rgba(56, 189, 248, .3); background: rgba(56, 189, 248, .15); }
:global(.dark) .fertilize-btn { color: #86efac; border-color: rgba(74, 222, 128, .6); background: linear-gradient(135deg, rgba(74, 222, 128, .25), rgba(34, 197, 94, .2)); box-shadow: 0 0 12px rgba(74, 222, 128, .3), 0 2px 8px rgba(74, 222, 128, .2); }
:global(.dark) .fertilize-btn:hover { color: #bbf7d0; border-color: rgba(74, 222, 128, .8); background: linear-gradient(135deg, rgba(74, 222, 128, .4), rgba(34, 197, 94, .3)); box-shadow: 0 0 20px rgba(74, 222, 128, .4), 0 4px 12px rgba(74, 222, 128, .3); }
:global(.dark) .remove-btn { color: #fca5a5; border-color: rgba(248, 113, 113, .6); background: linear-gradient(135deg, rgba(248, 113, 113, .25), rgba(239, 68, 68, .2)); box-shadow: 0 0 12px rgba(248, 113, 113, .3), 0 2px 8px rgba(248, 113, 113, .2); }
:global(.dark) .remove-btn:hover { color: #fecaca; border-color: rgba(248, 113, 113, .8); background: linear-gradient(135deg, rgba(248, 113, 113, .4), rgba(239, 68, 68, .3)); box-shadow: 0 0 20px rgba(248, 113, 113, .4), 0 4px 12px rgba(248, 113, 113, .3); }
</style>
