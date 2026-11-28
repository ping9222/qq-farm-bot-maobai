const FARM_GRID_COLUMNS = 4

function toNum(value: any): number {
  return Number(value) || 0
}

function uniqueIds(ids: any[]): number[] {
  return [...new Set(ids.map(id => toNum(id)).filter(Boolean))]
}

function getLandOccupiedIds(land: any): number[] {
  return uniqueIds([
    ...(Array.isArray(land?.occupiedLandIds) ? land.occupiedLandIds : []),
    ...(Array.isArray(land?.occupied_land_ids) ? land.occupied_land_ids : []),
    ...(Array.isArray(land?.slaveLandIds) ? land.slaveLandIds : []),
    ...(Array.isArray(land?.slave_land_ids) ? land.slave_land_ids : []),
    toNum(land?.id),
  ])
}

function getLandGridArea(land: any) {
  const ids = getLandOccupiedIds(land)
  const cells = ids.map((id) => {
    const col = ((id - 1) % FARM_GRID_COLUMNS) + 1
    const row = Math.floor((id - 1) / FARM_GRID_COLUMNS) + 1
    return { id, col, row }
  })
  if (cells.length === 0)
    return null

  const minCol = Math.min(...cells.map(cell => cell.col))
  const maxCol = Math.max(...cells.map(cell => cell.col))
  const minRow = Math.min(...cells.map(cell => cell.row))
  const maxRow = Math.max(...cells.map(cell => cell.row))
  return {
    col: minCol,
    row: minRow,
    colSpan: Math.max(1, maxCol - minCol + 1),
    rowSpan: Math.max(1, maxRow - minRow + 1),
  }
}

export function normalizeFarmDisplayLands(lands: any[] | undefined | null): any[] {
  const list = Array.isArray(lands) ? lands : []
  const byId = new Map<number, any>()
  const occupiedByMaster = new Map<number, number[]>()

  for (const land of list) {
    const id = toNum(land?.id)
    if (id > 0)
      byId.set(id, land)
  }

  for (const land of list) {
    const id = toNum(land?.id)
    const masterId = toNum(land?.masterLandId || land?.master_land_id)
    if (masterId > 0 && masterId !== id) {
      const ids = occupiedByMaster.get(masterId) || [masterId]
      ids.push(id)
      occupiedByMaster.set(masterId, uniqueIds(ids))
    }

    const ownOccupiedIds = getLandOccupiedIds(land)
    if (ownOccupiedIds.length > 1 && id > 0) {
      occupiedByMaster.set(id, uniqueIds(ownOccupiedIds))
    }
  }

  return list.map((land) => {
    const id = toNum(land?.id)
    const masterId = toNum(land?.masterLandId || land?.master_land_id)
    const ownOccupiedIds = occupiedByMaster.get(id)
    const isSlave = masterId > 0 && masterId !== id && byId.has(masterId)
    const inheritedOccupiedIds = masterId > 0 ? occupiedByMaster.get(masterId) : null
    const occupiedLandIds = uniqueIds(ownOccupiedIds || inheritedOccupiedIds || getLandOccupiedIds(land))
    // Only use plantSize from backend (based on Plant.json size field)
    // Do NOT infer size from occupiedLandIds
    const backendPlantSize = toNum(land?.plantSize) || 0
    const size = backendPlantSize > 0 ? backendPlantSize : 1

    return {
      ...land,
      occupiedByMaster: !!land?.occupiedByMaster || isSlave,
      occupiedLandIds,
      plantSize: Math.max(toNum(land?.plantSize), size),
      landSize: Math.max(toNum(land?.landSize || land?.land_size), size),
    }
  })
}

export function getFarmLandSize(land: any): number {
  // Only use explicit plantSize from backend (based on Plant.json size field)
  // Do NOT infer size from slave_land_ids or occupiedLandIds
  return Math.max(1, Number(land?.plantSize) || 1)
}

export function getFarmLandGridStyle(land: any): Record<string, string> {
  const id = Number(land?.id) || 0
  if (id <= 0)
    return {}

  const area = getLandGridArea(land)
  if (!area)
    return {}

  const rawSize = getFarmLandSize(land)
  const size = land?.occupiedByMaster ? 1 : Math.max(1, rawSize)
  const colSpan = land?.occupiedByMaster ? 1 : Math.max(1, Math.min(area.colSpan || size, FARM_GRID_COLUMNS - area.col + 1))
  const rowSpan = land?.occupiedByMaster ? 1 : Math.max(1, area.rowSpan || size)

  return {
    gridColumn: `${area.col} / span ${colSpan}`,
    gridRow: `${area.row} / span ${rowSpan}`,
  }
}

export function getFarmLandGridClass(land: any): Record<string, boolean> {
  const size = getFarmLandSize(land)
  return {
    'farm-land-large': !land?.occupiedByMaster && size > 1,
    'farm-land-slave': !!land?.occupiedByMaster,
  }
}
