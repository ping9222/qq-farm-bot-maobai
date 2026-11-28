export const CURRENCY_ICONS = {
  gold: '/activity-icons/gold.png',
  coupon: '/activity-icons/coupon.png',
  goldBean: '/activity-icons/gold-bean.png',
  diamond: '/activity-icons/diamond.png',
  starSand: '/activity-icons/star-sand.png',
  luckyStar: '/game-config/seed_images_named/seed_images/1029.png',
  milkTeaTicket: '/game-config/seed_images_named/seed_images/1041.png',
} as const

const CURRENCY_ICONS_BY_ID: Record<number, string> = {
  1: CURRENCY_ICONS.gold,
  1001: CURRENCY_ICONS.gold,
  1002: CURRENCY_ICONS.coupon,
  1004: CURRENCY_ICONS.diamond,
  1005: CURRENCY_ICONS.goldBean,
  1029: CURRENCY_ICONS.luckyStar,
  1041: CURRENCY_ICONS.milkTeaTicket,
}

export function getCurrencyIcon(itemId?: number | null, itemName?: string | null) {
  const byId = CURRENCY_ICONS_BY_ID[Number(itemId) || 0]
  if (byId)
    return byId

  const name = String(itemName || '').trim()
  if (name.includes('幸运星'))
    return CURRENCY_ICONS.luckyStar
  if (name.includes('奶茶券'))
    return CURRENCY_ICONS.milkTeaTicket
  if (name.includes('星砂'))
    return CURRENCY_ICONS.starSand
  if (name.includes('金豆'))
    return CURRENCY_ICONS.goldBean
  if (name.includes('点券') || name.includes('点卷'))
    return CURRENCY_ICONS.coupon
  if (name.includes('钻石'))
    return CURRENCY_ICONS.diamond
  if (name.includes('金币'))
    return CURRENCY_ICONS.gold
  return ''
}
