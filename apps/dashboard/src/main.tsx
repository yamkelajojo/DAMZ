import '../global.css'
import './animations.css'
import '@fontsource-variable/inter'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { useStore } from './store'
import { router } from './router'

// Initialize Zustand store (persists within this session / Tor circuit)
useStore.getState()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)