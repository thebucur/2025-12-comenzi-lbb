import { sessionToken } from './services/session'
import { logout } from './services/api'
import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { OrderProvider } from './context/OrderContext'

import Login from './components/Login'

const Wizard = lazy(() => import('./components/Wizard'))
const PhotoUpload = lazy(() => import('./components/PhotoUpload'))
const UserOrdersView = lazy(() => import('./components/UserOrdersView'))
const UserOrderDetails = lazy(() => import('./components/UserOrderDetails'))
const AdminOrderView = lazy(() => import('./components/admin/OrderView'))
const InventoryForm = lazy(() => import('./components/InventoryForm'))
const InventoryTST = lazy(() => import('./components/InventoryTST'))
const UserInventoryHistory = lazy(() => import('./components/UserInventoryHistory'))
const CozonacDashboard = lazy(() => import('./components/cozonaci/CozonacDashboard'))

function App() {
  const [authToken, setAuthToken] = useState(() => sessionToken())

  // Keep auth state in sync with localStorage changes (even within the same tab)
  useEffect(() => {
    const handleStorageChange = () => {
      setAuthToken(sessionToken())
    }

    window.addEventListener('storage', handleStorageChange)
    window.addEventListener('authChange', handleStorageChange)
    return () => {
      window.removeEventListener('storage', handleStorageChange)
      window.removeEventListener('authChange', handleStorageChange)
    }
  }, [])

  const handleLogout = () => logout()
  const requireAuth = (element: JSX.Element) => {
    return authToken ? element : <Navigate to="/login" replace />
  }

  return (
    <OrderProvider key={authToken}>
      <Router>
        <Suspense fallback={<p role="status" className="p-6">Se încarcă…</p>}>
          <Routes>
            <Route
              path="/login"
              element={authToken ? <Navigate to="/" replace /> : <Login />}
            />
            <Route
              path="/"
              element={requireAuth(<Wizard onLogout={handleLogout} />)}
            />
            <Route
              path="/my-orders"
              element={requireAuth(<UserOrdersView />)}
            />
            <Route
              path="/my-orders/:id"
              element={requireAuth(<UserOrderDetails />)}
            />
            <Route path="/my-orders/:id/edit" element={requireAuth(<AdminOrderView ownerMode />)} />
            <Route path="/cozonaci" element={authToken ? <CozonacDashboard /> : <Login />} />
            <Route
              path="/inventory"
              element={requireAuth(<InventoryForm />)}
            />
            <Route
              path="/inventarTST"
              element={requireAuth(<InventoryTST />)}
            />
            <Route
              path="/my-inventories"
              element={requireAuth(<UserInventoryHistory />)}
            />
            <Route path="/upload/:sessionId" element={<PhotoUpload />} />
          </Routes>
        </Suspense>
      </Router>
    </OrderProvider>
  )
}

export default App

