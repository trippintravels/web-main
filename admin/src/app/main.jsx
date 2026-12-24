import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/index.css'
import App from '@/app/App.jsx'
import { initTheme } from '@/app/theme.js'

initTheme()   // belt-and-suspenders with the inline script in index.html

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
