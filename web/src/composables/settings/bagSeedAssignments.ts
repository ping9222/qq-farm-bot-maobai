export function normalizeSeedAssignments(input: Record<string, number[]> | undefined, selectedTypes: readonly string[]) {
  const claimed = new Set<number>()
  return Object.fromEntries(selectedTypes.map(landType => [landType,
    (Array.isArray(input?.[landType]) ? input[landType] : []).map(Number).filter(seedId => {
      if (!Number.isInteger(seedId) || seedId <= 0 || claimed.has(seedId))
        return false
      claimed.add(seedId)
      return true
    }),
  ]))
}

export function assignedToOtherLand(assignments: Record<string, number[]>, landType: string, seedId: number) {
  return Object.entries(assignments).some(([key, seedIds]) => key !== landType && seedIds.includes(seedId))
}
