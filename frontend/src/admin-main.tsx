import React from 'react'
import ReactDOM from 'react-dom/client'
import AdminApp from './AdminApp.tsx'
import { removeLegacySessions } from './services/session'
import './index.css'

removeLegacySessions()
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AdminApp />
  </React.StrictMode>,
)


