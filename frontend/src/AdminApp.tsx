import axios from 'axios'
import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import AdminLogin from './components/AdminLogin'

import api from './services/api'
import { clearSession, sessionToken } from './services/session'

const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard'))
const AdminOrderView = lazy(() => import('./components/admin/OrderView'))
const InventoryView = lazy(() => import('./components/admin/InventoryView'))
const OperationsDashboard = lazy(() => import('./components/admin/OperationsDashboard'))

function AdminApp() {
  const [token, setToken] = useState(() => localStorage.getItem('adminOrderEditToken'))
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null)
  const [validationFailed, setValidationFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const syncSession = () => {
      setValidationFailed(false)
      setToken(localStorage.getItem('adminOrderEditToken'))
    }

    window.addEventListener('storage', syncSession)
    window.addEventListener('adminAuthChange', syncSession)
    return () => {
      window.removeEventListener('storage', syncSession)
      window.removeEventListener('adminAuthChange', syncSession)
    }
  }, [])

  useEffect(() => {
    if (!token) return

    const controller = new AbortController()
    api.get('/admin/session', {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).then(() => {
      if (!controller.signal.aborted) setVerifiedToken(token)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return

      if (axios.isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0)) {
        if (sessionToken(true) === token) clearSession(true)
        setVerifiedToken(null)
        setToken(null)
        return
      }
      setValidationFailed(true)
    })
    return () => controller.abort()
  }, [token, attempt])

  const allowed = token !== null && token === verifiedToken

  if (token && !allowed) {
    return (
      <main className="min-h-screen bg-primary p-6 text-secondary">
        {validationFailed ? (
          <div className="space-y-4">
            <p role="alert">Sesiunea de administrare nu a putut fi verificată.</p>
            <button type="button" className="btn-neumorphic px-4 py-2" onClick={() => {
              setValidationFailed(false)
              setAttempt(current => current + 1)
            }}>Încearcă din nou</button>
          </div>
        ) : <p role="status">Se verifică sesiunea de administrare…</p>}
      </main>
    )
  }

  const requireAdmin = (element: JSX.Element) => allowed ? element : <Navigate to="/" replace />

  return (
    <Router basename="/admin">
      <Suspense fallback={<p role="status" className="p-6">Se încarcă…</p>}>
        <Routes>
          <Route path="/" element={allowed ? <Navigate to="/dashboard" replace /> : <AdminLogin />} />
          <Route path="/dashboard" element={requireAdmin(<AdminDashboard />)} />
          <Route path="/operatiuni" element={requireAdmin(<OperationsDashboard />)} />
          <Route path="/orders/:id" element={requireAdmin(<AdminOrderView />)} />
          <Route path="/inventory/:id" element={requireAdmin(<InventoryView />)} />
        </Routes>
      </Suspense>
    </Router>
  )
}

export default AdminApp
