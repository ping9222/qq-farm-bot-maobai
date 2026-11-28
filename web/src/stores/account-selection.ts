export interface AccountRequestScope {
  accountId: string
  revision: number
}

let selectedAccountId = ''
let selectionRevision = 0

export function setAccountSelection(accountId: string) {
  const nextId = String(accountId || '')
  if (nextId === selectedAccountId)
    return
  selectedAccountId = nextId
  selectionRevision++
}

export function captureAccountRequest(accountId: string): AccountRequestScope {
  return { accountId: String(accountId || ''), revision: selectionRevision }
}

export function isAccountRequestCurrent(scope: AccountRequestScope) {
  return !!scope.accountId
    && scope.accountId === selectedAccountId
    && scope.revision === selectionRevision
}

export function getSelectedAccountId() {
  return selectedAccountId
}
