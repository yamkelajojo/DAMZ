import '../global.css'
import './animations.css'

import { createRoot } from 'react-dom'
import { RouterProvider } from 'react-router-dom'
import { useStore } from './store'
import { router } from './router'

// Initialize Zustand store (persists within this session / Tor circuit)
useStore.getState()

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>
)