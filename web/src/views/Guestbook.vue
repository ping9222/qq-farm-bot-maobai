<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import api, { getApiErrorMessage } from '@/api'
import UiStatePanel from '@/components/ui/UiStatePanel.vue'
import { useAccountStore } from '@/stores/account'

const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
const emit = defineEmits<{ close: [] }>()

interface MessageItem {
  id: string
  authorName: string
  content: string
  time: number
  replies?: MessageItem[]
}

interface MessageBoard {
  gid: number
  ownerName: string
  profileMessage?: MessageItem | null
  updatedAt: number
  messages: MessageItem[]
}

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const board = ref<MessageBoard | null>(null)
const loading = ref(false)
const error = ref('')
const publishing = ref(false)
const draft = ref('')
const publishError = ref('')
const editingProfile = ref(false)
const profileDraft = ref('')
const savingProfile = ref(false)
const profileError = ref('')
const replyTarget = ref<MessageItem | null>(null)
const replyParentId = ref('')
const replyDraft = ref('')
const replying = ref(false)
const replyError = ref('')
let boardRequestId = 0

const messageCount = computed(() => board.value?.messages?.length || 0)

function formatDate(value: number) {
  const timestamp = Number(value || 0)
  if (!timestamp) return '时间未知'
  const date = new Date(timestamp < 100000000000 ? timestamp * 1000 : timestamp)
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false })
}

async function loadBoard() {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || currentAccount.value?.running !== true) return
  const requestId = ++boardRequestId
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/game/msgboard', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (requestId !== boardRequestId || accountId !== String(currentAccountId.value || '')) return
    const snapshot: MessageBoard = response.data?.data || { gid: 0, ownerName: '', profileMessage: null, updatedAt: 0, messages: [] }
    board.value = snapshot
  }
  catch (err) {
    if (requestId === boardRequestId && accountId === String(currentAccountId.value || '')) {
      if (!board.value) error.value = getApiErrorMessage(err, '游戏留言加载失败')
    }
  }
  finally {
    if (requestId === boardRequestId) loading.value = false
  }
}

async function publishMessage() {
  const content = draft.value.trim()
  if (!content) {
    publishError.value = '请输入留言内容'
    return
  }
  publishing.value = true
  publishError.value = ''
  try {
    await api.post('/api/game/msgboard/messages', { content }, {
      params: board.value?.gid ? { gid: board.value.gid } : undefined,
      headers: { 'x-account-id': String(currentAccountId.value || '') },
    })
    draft.value = ''
    await loadBoard()
  }
  catch (err) {
    publishError.value = getApiErrorMessage(err, '留言发表失败')
  }
  finally {
    publishing.value = false
  }
}

function beginProfileEdit() {
  profileDraft.value = board.value?.profileMessage?.content || ''
  profileError.value = ''
  editingProfile.value = true
}

function cancelProfileEdit() {
  if (savingProfile.value) return
  editingProfile.value = false
  profileError.value = ''
}

async function saveProfile() {
  const content = profileDraft.value.trim()
  if (!content) {
    profileError.value = '请输入欢迎语'
    return
  }
  savingProfile.value = true
  profileError.value = ''
  try {
    await api.post('/api/game/msgboard/profile', { content }, {
      params: board.value?.gid ? { gid: board.value.gid } : undefined,
      headers: { 'x-account-id': String(currentAccountId.value || '') },
    })
    editingProfile.value = false
    await loadBoard()
  }
  catch (err) {
    profileError.value = getApiErrorMessage(err, '欢迎语修改失败')
  }
  finally {
    savingProfile.value = false
  }
}

function openReply(message: MessageItem, parentReplyId = '') {
  replyTarget.value = message
  replyParentId.value = parentReplyId
  replyDraft.value = ''
  replyError.value = ''
}

function closeReply() {
  if (replying.value) return
  replyTarget.value = null
}

async function publishReply() {
  const target = replyTarget.value
  const content = replyDraft.value.trim()
  if (!target || !content) {
    replyError.value = '请输入回复内容'
    return
  }
  replying.value = true
  replyError.value = ''
  try {
    await api.post('/api/game/msgboard/replies', {
      messageId: target.id,
      replyId: replyParentId.value || undefined,
      content,
    }, {
      params: board.value?.gid ? { gid: board.value.gid } : undefined,
      headers: { 'x-account-id': String(currentAccountId.value || '') },
    })
    replyTarget.value = null
    replyDraft.value = ''
    await loadBoard()
  }
  catch (err) {
    replyError.value = getApiErrorMessage(err, '回复发表失败')
  }
  finally {
    replying.value = false
  }
}

watch(currentAccountId, () => {
  boardRequestId++
  board.value = null
  loadBoard()
})
onMounted(() => {
  loadBoard()
})
</script>

<template>
  <div :class="['guestbook-page ui-page', { 'guestbook-page-modal': embedded }]" @click.self="embedded && emit('close')" @keydown.esc="embedded && emit('close')" tabindex="-1">
    <UiStatePanel v-if="!currentAccountId" kind="account" title="未选择账号" description="请先选择一个账号后再查看" />
    <UiStatePanel v-else-if="currentAccount?.running !== true" kind="account" title="账号未运行" description="请先启动当前账号后再查看" />
    <div v-else class="guestbook-shell" :role="embedded ? 'dialog' : undefined" :aria-modal="embedded ? 'true' : undefined" :aria-label="embedded ? '游戏留言板' : undefined">
      <header class="board-heading">
        <div class="board-title-row">
          <span class="board-brand"><i class="i-carbon-earth" /> 我的留言板</span>
          <div class="board-actions">
            <button class="refresh-button" type="button" title="刷新留言" aria-label="刷新留言" :disabled="loading" @click="loadBoard">
              <span class="refresh-icon" :class="{ spinning: loading }"><i class="i-carbon-renew" /></span>
            </button>
            <button v-if="embedded" class="refresh-button" type="button" title="关闭留言板" aria-label="关闭留言板" @click="emit('close')">
              <i class="i-carbon-close" />
            </button>
          </div>
        </div>
      </header>

      <UiStatePanel v-if="loading && !board" kind="loading" title="正在加载" description="正在读取游戏留言" />
      <UiStatePanel v-else-if="error && !board" kind="error" title="留言加载失败" :description="error" action-label="重试" @retry="loadBoard" />
      <template v-else>
        <section class="profile-message">
          <div class="profile-message-icon"><i class="i-carbon-launch" /></div>
          <div class="profile-message-copy">
            <div class="profile-message-label">
              <span>留言板欢迎语</span>
              <button v-if="!editingProfile" type="button" class="profile-edit-button" @click="beginProfileEdit">修改</button>
            </div>
            <template v-if="editingProfile">
              <textarea v-model="profileDraft" class="profile-editor" maxlength="120" rows="3" :disabled="savingProfile" placeholder="写下留言板欢迎语" />
              <div class="profile-editor-footer">
                <span>{{ profileDraft.length }}/120</span>
                <div>
                  <button type="button" class="profile-cancel-button" :disabled="savingProfile" @click="cancelProfileEdit">取消</button>
                  <button type="button" class="profile-save-button" :disabled="savingProfile || !profileDraft.trim()" @click="saveProfile">
                    <i v-if="savingProfile" class="i-carbon-renew spinning" />
                    <span>{{ savingProfile ? '保存中' : '保存' }}</span>
                  </button>
                </div>
              </div>
              <p v-if="profileError" class="profile-error">{{ profileError }}</p>
            </template>
            <template v-else>
              <p v-if="board?.profileMessage?.content" v-text="board.profileMessage.content" />
              <p v-else class="muted-copy">暂无留言板欢迎语</p>
              <time v-if="board?.updatedAt">最后更新：{{ formatDate(board.updatedAt) }}</time>
            </template>
          </div>
        </section>

        <section class="composer-card">
          <div class="composer-heading">
            <strong>发表留言</strong>
            <span>{{ draft.length }}/120</span>
          </div>
          <textarea
            v-model="draft"
            class="composer-textarea"
            maxlength="120"
            rows="4"
            :disabled="publishing"
            placeholder="写下想对农场主说的话..."
          />
          <div class="composer-footer">
            <p v-if="publishError" class="composer-error">{{ publishError }}</p>
            <span v-else class="composer-hint">留言会同步到游戏留言板</span>
            <button class="publish-button" type="button" :disabled="publishing || !draft.trim()" @click="publishMessage">
              <i v-if="publishing" class="i-carbon-renew spinning" />
              <i v-else class="i-carbon-send" />
              <span>{{ publishing ? '发表中' : '发表' }}</span>
            </button>
          </div>
        </section>

        <div class="message-toolbar">
          <span><i class="i-carbon-chat" /> {{ messageCount }} 条留言</span>
        </div>
        <div v-if="messageCount" class="message-list">
          <article v-for="message in board?.messages" :key="message.id" class="message-card">
            <div class="message-avatar"><i class="i-carbon-user-avatar" /></div>
            <div class="message-copy">
              <div class="message-meta"><strong>{{ message.authorName }}</strong><time>{{ formatDate(message.time) }}</time></div>
              <p v-text="message.content" />
              <div class="message-actions">
                <button type="button" class="reply-button" @click="openReply(message)">
                  <i class="i-carbon-reply" /> 回复
                </button>
              </div>
              <div v-if="message.replies?.length" class="reply-list">
                <div v-for="reply in message.replies" :key="reply.id" class="reply-item">
                  <div class="reply-meta"><strong>{{ reply.authorName }}</strong><time>{{ formatDate(reply.time) }}</time></div>
                  <p v-text="reply.content" />
                  <button type="button" class="reply-link" @click="openReply(message, reply.id)">回复</button>
                </div>
              </div>
            </div>
          </article>
        </div>
        <UiStatePanel v-else kind="empty" title="暂无留言" description="这个账号的游戏留言板目前没有内容" />
      </template>
    </div>
    <Teleport to="body">
      <div v-if="replyTarget" class="guestbook-modal" role="presentation" @click.self="closeReply" @keydown.esc="closeReply">
        <form class="guestbook-dialog" role="dialog" aria-modal="true" aria-labelledby="reply-dialog-title" @submit.prevent="publishReply">
          <div class="dialog-header">
            <div>
              <span class="guestbook-eyebrow"><i class="i-carbon-reply" /> 游戏留言</span>
              <h3 id="reply-dialog-title">回复留言</h3>
            </div>
            <button class="dialog-close" type="button" title="关闭" aria-label="关闭" :disabled="replying" @click="closeReply">
              <i class="i-carbon-close" />
            </button>
          </div>
          <div class="reply-quote">{{ replyTarget.content }}</div>
          <label class="dialog-label" for="reply-content">回复内容</label>
          <textarea
            id="reply-content"
            v-model="replyDraft"
            class="dialog-textarea"
            maxlength="120"
            rows="4"
            :disabled="replying"
            placeholder="写下你的回复"
          />
          <div class="dialog-footer">
            <span class="character-count">{{ replyDraft.length }}/120</span>
            <div class="dialog-actions">
              <button class="dialog-cancel" type="button" :disabled="replying" @click="closeReply">取消</button>
              <button class="dialog-submit" type="submit" :disabled="replying || !replyDraft.trim()">
                <i v-if="replying" class="i-carbon-renew spinning" />
                <span>{{ replying ? '回复中' : '回复' }}</span>
              </button>
            </div>
          </div>
          <p v-if="replyError" class="dialog-error">{{ replyError }}</p>
        </form>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.guestbook-page { min-height: 100%; }
.guestbook-page-modal { position: fixed; z-index: 160; inset: 0; display: grid; place-items: center; padding: 20px; background: rgb(15 23 42 / 48%); }
.guestbook-shell { width: min(100%, 720px); min-width: 0; margin: 0 auto; padding: 10px 24px 28px; border: 1px solid var(--c-border); border-radius: 16px; background: var(--c-surface); overflow: hidden; }
.guestbook-page-modal .guestbook-shell { width: min(100%, 760px); max-height: calc(100dvh - 40px); margin: 0; overflow: auto; }
.board-heading { padding: 10px 0 20px; border-bottom: 1px solid var(--c-border); }
.board-title-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.board-actions { display: inline-flex; flex: 0 0 auto; gap: 6px; }
.board-brand { display: inline-flex; align-items: center; gap: 8px; color: var(--c-accent); font-size: 14px; font-weight: 700; }
.refresh-button { display: grid; width: 30px; height: 30px; flex: 0 0 30px; place-items: center; padding: 0; color: var(--c-text-soft); border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface); box-shadow: none; cursor: pointer; }
.refresh-button:hover:not(:disabled) { color: var(--c-accent); border-color: color-mix(in srgb, var(--c-accent) 45%, var(--c-border)); background: var(--c-surface-soft); }
.refresh-button:disabled { opacity: 1; cursor: wait; }
.refresh-icon { display: grid; width: 14px; height: 14px; flex: 0 0 14px; place-items: center; }
.refresh-icon i { width: 14px; height: 14px; }
.publish-button { display: inline-flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 14px; color: #fff; border: 1px solid var(--c-accent); border-radius: 8px; background: var(--c-accent); cursor: pointer; }
.publish-button:hover { filter: brightness(1.1); }
.publish-button:disabled { opacity: .55; cursor: wait; }
.profile-message { display: flex; gap: 16px; margin: 24px 0 20px; padding: 24px 26px; border: 1px solid var(--c-border); border-radius: 24px; background: linear-gradient(135deg, color-mix(in srgb, var(--c-accent) 6%, var(--c-surface)), var(--c-surface)); box-shadow: 0 5px 16px rgb(15 23 42 / 5%); }
.profile-message-icon { display: grid; width: 58px; height: 58px; flex: 0 0 auto; place-items: center; color: var(--c-accent); border-radius: 17px; background: color-mix(in srgb, var(--c-accent) 9%, var(--c-surface)); font-size: 26px; }
.profile-message-copy { min-width: 0; flex: 1; }
.profile-message-label { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--c-text-dim); font-size: 14px; }
.profile-edit-button { padding: 0; color: var(--c-accent); border: 0; background: transparent; font: inherit; cursor: pointer; }
.profile-edit-button:hover { text-decoration: underline; }
.profile-message p { margin: 14px 0 0; color: var(--c-text); font-size: 20px; font-weight: 650; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
.profile-message p.muted-copy { color: var(--c-text-dim); font-size: 14px; font-weight: 500; }
.profile-message time { display: block; margin-top: 10px; color: var(--c-text-dim); font-size: 13px; }
.profile-editor { display: block; width: 100%; margin-top: 12px; padding: 10px 12px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-soft); font: inherit; line-height: 1.6; outline: none; resize: vertical; }
.profile-editor:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.profile-editor-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; color: var(--c-text-dim); font-size: 12px; }
.profile-editor-footer > div { display: flex; gap: 8px; }
.profile-cancel-button, .profile-save-button { min-height: 32px; padding: 0 12px; border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer; }
.profile-cancel-button { color: var(--c-text-soft); border: 1px solid var(--c-border); background: var(--c-surface-soft); }
.profile-save-button { color: #fff; border: 1px solid var(--c-accent); background: var(--c-accent); }
.profile-cancel-button:disabled, .profile-save-button:disabled { opacity: .55; cursor: wait; }
.profile-error { color: #dc2626 !important; font-size: 12px !important; font-weight: 500 !important; }
.composer-card { margin: 0 0 22px; padding: 24px 26px; border: 1px solid var(--c-border); border-radius: 18px; background: var(--c-surface); box-shadow: 0 4px 14px rgb(15 23 42 / 4%); }
.composer-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; color: var(--c-text); }
.composer-heading strong { font-size: 17px; }
.composer-heading span { color: var(--c-text-dim); font-size: 13px; }
.composer-textarea { display: block; width: 100%; min-height: 118px; padding: 15px 16px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 14px; background: var(--c-surface-soft); font: inherit; font-size: 16px; line-height: 1.65; outline: none; resize: vertical; }
.composer-textarea:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.composer-textarea:disabled { opacity: .6; cursor: wait; }
.composer-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; }
.composer-hint { color: var(--c-text-dim); font-size: 12px; }
.composer-error { margin: 0; color: #dc2626; font-size: 12px; }
.message-toolbar { display: flex; align-items: center; gap: 6px; padding: 0 2px 10px; color: var(--c-text-dim); font-size: 12px; }
.message-toolbar span { display: inline-flex; align-items: center; gap: 6px; }
.message-list { display: grid; gap: 10px; padding: 16px 24px 24px; }
.message-card { display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 11px; padding: 14px; border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-soft); }
.message-avatar { display: grid; width: 36px; height: 36px; place-items: center; color: var(--c-accent); border-radius: 50%; background: color-mix(in srgb, var(--c-accent) 13%, var(--c-surface)); }
.message-copy { min-width: 0; }
.message-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.message-meta strong { color: var(--c-text); font-size: 13px; }
.message-meta time { color: var(--c-text-dim); font-size: 11px; white-space: nowrap; }
.message-copy p { margin: 8px 0 0; color: var(--c-text-soft); font-size: 14px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
.message-actions { display: flex; justify-content: flex-end; margin-top: 8px; }
.reply-button, .reply-link { display: inline-flex; align-items: center; gap: 5px; padding: 0; color: var(--c-accent); border: 0; background: transparent; font: inherit; font-size: 12px; cursor: pointer; }
.reply-button:hover, .reply-link:hover { text-decoration: underline; }
.reply-list { display: grid; gap: 8px; margin-top: 12px; padding: 10px 12px; border-left: 2px solid color-mix(in srgb, var(--c-accent) 35%, var(--c-border)); background: color-mix(in srgb, var(--c-surface) 70%, var(--c-surface-soft)); }
.reply-item { position: relative; padding-right: 42px; }
.reply-meta { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.reply-meta strong { color: var(--c-text); font-size: 12px; }
.reply-meta time { color: var(--c-text-dim); font-size: 10px; white-space: nowrap; }
.reply-item p { margin: 4px 0 0; color: var(--c-text-soft); font-size: 12px; line-height: 1.55; }
.reply-link { position: absolute; top: 0; right: 0; }
.spinning { animation: guestbook-spin .8s linear infinite; }
@keyframes guestbook-spin { to { transform: rotate(360deg); } }
.guestbook-modal { position: fixed; inset: 0; z-index: 180; display: grid; place-items: center; padding: 20px; background: rgb(15 23 42 / 48%); }
.guestbook-dialog { width: min(100%, 520px); padding: 22px; border: 1px solid var(--c-border); border-radius: 10px; background: var(--c-surface); box-shadow: 0 18px 50px rgb(15 23 42 / 25%); }
.dialog-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.dialog-header h3 { margin: 8px 0 0; color: var(--c-text); font-size: 19px; }
.dialog-close { display: grid; width: 32px; height: 32px; place-items: center; color: var(--c-text-dim); border: 1px solid var(--c-border); border-radius: 7px; background: var(--c-surface-soft); cursor: pointer; }
.dialog-close:hover { color: var(--c-text); border-color: var(--c-border-strong); }
.dialog-label { display: block; margin-bottom: 7px; color: var(--c-text-soft); font-size: 12px; font-weight: 600; }
.dialog-textarea { display: block; width: 100%; min-height: 130px; padding: 11px 13px; color: var(--c-text); border: 1px solid var(--c-border); border-radius: 8px; background: var(--c-surface-soft); font: inherit; font-size: 14px; line-height: 1.7; outline: none; resize: vertical; }
.dialog-textarea:focus { border-color: var(--c-accent); box-shadow: 0 0 0 3px var(--c-accent-dim); }
.dialog-textarea:disabled { opacity: .6; cursor: wait; }
.reply-quote { margin: -4px 0 16px; padding: 10px 12px; color: var(--c-text-soft); border-left: 3px solid var(--c-accent); background: var(--c-surface-soft); font-size: 13px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.dialog-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; }
.character-count { color: var(--c-text-dim); font-size: 12px; }
.dialog-actions { display: flex; gap: 8px; }
.dialog-cancel, .dialog-submit { min-height: 34px; padding: 0 13px; border-radius: 7px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.dialog-cancel { color: var(--c-text-soft); border: 1px solid var(--c-border); background: var(--c-surface-soft); }
.dialog-submit { display: inline-flex; align-items: center; gap: 7px; color: #fff; border: 1px solid var(--c-accent); background: var(--c-accent); }
.dialog-submit:disabled, .dialog-cancel:disabled { opacity: .55; cursor: wait; }
.dialog-error { margin: 12px 0 0; color: #dc2626; font-size: 12px; }
@media (max-width: 640px) {
  .guestbook-page-modal { padding: 8px; }
  .guestbook-page-modal .guestbook-shell { width: 100%; max-height: calc(100dvh - 16px); }
  .guestbook-shell { padding: 8px 16px 22px; border-radius: 12px; }
  .profile-message { gap: 12px; margin-top: 18px; padding: 18px; border-radius: 18px; }
  .profile-message-icon { width: 46px; height: 46px; border-radius: 13px; font-size: 20px; }
  .profile-message p { font-size: 17px; }
  .composer-card { padding: 18px; border-radius: 15px; }
  .composer-footer { align-items: flex-end; flex-direction: column; }
  .composer-footer .publish-button { align-self: flex-end; }
  .message-list { padding: 8px 0 18px; }
  .guestbook-dialog { padding: 18px; }
}
</style>
