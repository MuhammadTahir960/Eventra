import { RouterProvider } from 'react-router-dom'
import { router } from './router'
import { AppProviders } from './providers'
import { DemoBanner } from '@/components/DemoBanner'

function App() {
  return (
    <AppProviders>
      <DemoBanner />
      <RouterProvider router={router} />
    </AppProviders>
  )
}

export default App
