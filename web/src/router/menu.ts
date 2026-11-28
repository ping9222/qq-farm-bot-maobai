export interface MenuItem {
  path: string
  name: string
  label: string
  description: string
  icon: string
  component: () => Promise<any>
  gameSpace?: 'farm' | 'ranch'
  ranchSection?: string
  adminOnly?: boolean
  role?: string
  hidden?: boolean
}

export const menuRoutes: MenuItem[] = [
  {
    path: '',
    name: 'dashboard',
    label: '概览',
    description: '账号与农场运行状态',
    icon: 'i-carbon-chart-pie',
    component: () => import('@/views/Dashboard.vue'),
  },
  {
    path: 'personal',
    name: 'personal',
    label: '个人',
    description: '农场、背包与个人信息',
    icon: 'i-carbon-user',
    component: () => import('@/views/Personal.vue'),
  },
  {
    path: 'guestbook',
    name: 'guestbook',
    label: '留言板',
    description: '查看真实的游戏留言',
    icon: 'i-carbon-chat',
    component: () => import('@/views/Guestbook.vue'),
    hidden: true,
  },
  {
    path: 'bulletin',
    name: 'bulletin',
    label: '游戏公告',
    description: '游戏公告与活动消息',
    icon: 'i-carbon-volume-up',
    component: () => import('@/views/BulletinBoard.vue'),
    hidden: true,
  },
  {
    path: 'dog',
    name: 'dog',
    label: '狗狗',
    description: '守护狗狗与狗粮管理',
    icon: 'i-fas-dog',
    component: () => import('@/views/DogView.vue'),
  },
  {
    path: 'friends',
    name: 'friends',
    label: '好友',
    description: '好友同步与互动记录',
    icon: 'i-carbon-user-multiple',
    component: () => import('@/views/Friends.vue'),
  },
  {
    path: 'mystery-shop',
    name: 'mystery-shop',
    label: '神秘商人',
    description: '随机商人自动购买',
    icon: 'i-carbon-store',
    component: () => import('@/views/MysteryShop.vue'),
    hidden: true,
  },
  {
    path: 'activity',
    name: 'season-activity',
    label: '活动',
    description: '赛季活动与限定商店',
    icon: 'i-carbon-event-schedule',
    component: () => import('@/views/SeasonActivity.vue'),
  },
  {
    path: 'shop',
    name: 'shop',
    label: '商城',
    description: '宠物、头像与道具商城',
    icon: 'i-carbon-shopping-cart',
    component: () => import('@/views/Shop.vue'),
  },
  {
    path: 'skins',
    name: 'skins',
    label: '装扮',
    description: '农场装扮与槽位管理',
    icon: 'i-carbon-user-avatar',
    component: () => import('@/views/Personal.vue'),
  },
  {
    path: 'illustrated',
    name: 'illustrated',
    label: '图鉴',
    description: '作物与超变图鉴',
    icon: 'i-carbon-book',
    component: () => import('@/views/Illustrated.vue'),
  },
  {
    path: 'task-center',
    name: 'task-center',
    label: '任务中心',
    description: '自动任务运行状态',
    icon: 'i-carbon-task',
    component: () => import('@/views/TaskCenter.vue'),
    hidden: true,
  },
  {
    path: 'statistics',
    name: 'statistics',
    label: '统计',
    description: '今日数据与账号排行',
    icon: 'i-carbon-chart-line-data',
    component: () => import('@/views/Statistics.vue'),
    hidden: true,
  },
  {
    path: 'settings',
    name: 'Settings',
    label: '设置',
    description: '账号与自动化配置',
    icon: 'i-carbon-settings',
    component: () => import('@/views/AppSettings.vue'),
  },
  {
    path: 'admin',
    name: 'admin',
    label: '后台',
    description: '卡密、用户、代理与登录日志',
    icon: 'i-carbon-user-admin',
    component: () => import('@/views/AdminPanel.vue'),
    adminOnly: true,
  },
  {
    path: 'agent',
    name: 'agent',
    label: '代理',
    description: '代理用户管理',
    icon: 'i-carbon-user-role',
    component: () => import('@/views/AgentPanel.vue'),
    role: 'agent',
    hidden: true,
  },
]

export const ranchMenuRoutes: MenuItem[] = [
  { path:'ranch', name:'ranch-overview',label:'概览',description:'牧场运行状态与日志',icon:'i-carbon-chart-pie',gameSpace:'ranch',component:()=>import('@/views/RanchOverview.vue') },
  ...[
    ['personal','个人','我的牧场、设施、背包与任务','i-carbon-user','personal'],
    ['friends','好友','牧场好友与互动','i-carbon-user-multiple','friends'],
    ['activity','活动','牧场活动与奖励','i-carbon-event-schedule','activity'],
    ['shop','商城','幼崽、罐头与仓鼠集市','i-carbon-shopping-cart','mall'],
    ['illustrated','图鉴','动物图鉴与巨大图鉴','i-carbon-book','illustrated'],
  ].map(([path,label,description,icon,ranchSection]) => ({path:'ranch/'+path,name:'ranch-'+path,label:label!,description:description!,icon:icon!,ranchSection,gameSpace:'ranch' as const,component:()=>import('@/views/Ranch.vue')})),
  { path:'ranch/settings',name:'ranch-settings',label:'设置',description:'牧场自动化与养殖策略',icon:'i-carbon-settings',gameSpace:'ranch',component:()=>import('@/views/RanchSettings.vue') },
]
