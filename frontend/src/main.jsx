import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import PlatformAdmin from './pages/PlatformAdmin.jsx'
import "./i18n";
createRoot(document.getElementById('root')).render(
  <StrictMode>
    {/* /admin is the platform-admin console; separate session from store users */}
    {window.location.pathname.startsWith('/admin') ? <PlatformAdmin /> : <App />}
  </StrictMode>,
)
