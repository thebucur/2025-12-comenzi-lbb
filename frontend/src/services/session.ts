type Entry = { username: string; userId: string; orderEditToken: string }
const entryKey = 'lbb:order-entry'

export function entrySession(): Entry | null {
  const raw = sessionStorage.getItem(entryKey)
  if (!raw) return null
  if (localStorage.getItem('adminOrderEditToken')) {
    try { return JSON.parse(raw) as Entry } catch { /* discard invalid session */ }
  }
  sessionStorage.removeItem(entryKey)
  return null
}

export function startEntry(entry: Entry) {
  sessionStorage.setItem(entryKey, JSON.stringify(entry))
}

export function sessionToken(admin = false) {
  if (admin) return localStorage.getItem('adminOrderEditToken')
  return entrySession()?.orderEditToken ?? localStorage.getItem('orderEditToken')
}

export function currentUsername() {
  return entrySession()?.username ?? localStorage.getItem('authToken')
}

export function currentUserId() {
  return entrySession()?.userId ?? localStorage.getItem('userId')
}

export function clearSession(admin: boolean) {
  if (admin) {
    for (const key of ['adminOrderEditToken', 'adminAuthToken', 'adminOrderEditing']) localStorage.removeItem(key)
    sessionStorage.removeItem(entryKey)
    window.dispatchEvent(new Event('adminAuthChange'))
  } else if (sessionStorage.getItem(entryKey)) {
    sessionStorage.removeItem(entryKey)
  } else {
    for (const key of ['authToken', 'orderEditToken', 'orderEditing', 'userId', 'currentUploadSession']) localStorage.removeItem(key)
  }
  localStorage.removeItem('globalConfig')
  window.dispatchEvent(new Event('authChange'))
}
