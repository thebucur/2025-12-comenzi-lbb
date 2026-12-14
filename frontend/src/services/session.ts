export type UserRole = 'ADMIN' | 'LABORATORY' | 'STORE'
type Session = {
  user: { id: string; username: string; role: UserRole; locationId: string | null }
  orderEditToken: string
}

const sessionKey = (admin: boolean) => admin ? 'lbb:admin-session' : 'lbb:order-session'

// Older sessions predate role checks, including administrator-delegated order entry.
export function removeLegacySessions() {
  sessionStorage.removeItem('lbb:order-entry')
  sessionStorage.removeItem('lbbLocalTestUser')
  for (const key of ['adminOrderEditToken', 'adminAuthToken', 'adminOrderEditing',
    'authToken', 'orderEditToken', 'orderEditing', 'userId', 'currentUploadSession']) {
    localStorage.removeItem(key)
  }
}

function validSession(session: Session | null, admin: boolean): session is Session {
  const user = session?.user
  return !!user && typeof user.id === 'string' && !!user.id && typeof user.username === 'string' && !!user.username &&
    typeof session.orderEditToken === 'string' && !!session.orderEditToken &&
    (admin ? user.role === 'ADMIN' : user.role === 'STORE' || user.role === 'LABORATORY')
}

export function storeSession(admin: boolean, response: Session & { adminAccess: boolean }) {
  if (!validSession(response, admin) || response.adminAccess !== admin) return false
  const { id, username, role, locationId } = response.user
  localStorage.setItem(sessionKey(admin), JSON.stringify({
    user: { id, username, role, locationId }, orderEditToken: response.orderEditToken,
  }))
  window.dispatchEvent(new Event(admin ? 'adminAuthChange' : 'authChange'))
  return true
}

function readSession(admin: boolean) {
  const raw = localStorage.getItem(sessionKey(admin))
  if (!raw) return null
  try {
    const session = JSON.parse(raw)
    if (validSession(session, admin)) return session
  } catch { /* discard malformed records */ }
  localStorage.removeItem(sessionKey(admin))
  return null
}

export function sessionToken(admin = false) {
  return readSession(admin)?.orderEditToken ?? null
}

export function currentUser() {
  return readSession(false)?.user ?? null
}

export function currentUsername() {
  return currentUser()?.username ?? null
}

export function currentUserId() {
  return currentUser()?.id ?? null
}

export function clearSession(admin: boolean) {
  localStorage.removeItem(sessionKey(admin))
  if (!admin) localStorage.removeItem('globalConfig')
  window.dispatchEvent(new Event(admin ? 'adminAuthChange' : 'authChange'))
}
