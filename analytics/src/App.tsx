import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Sidebar, BottomNav } from './components/Sidebar'
import { AuthGuard } from './components/AuthGuard'
import { Login } from './pages/Login'
import { Overview } from './pages/Overview'
import { Errors } from './pages/Errors'
import { ErrorDetail } from './pages/ErrorDetail'
import { Users } from './pages/Users'
import { UserDetail } from './pages/UserDetail'
import { Activity } from './pages/Activity'
import { Performance } from './pages/Performance'
import { Cost } from './pages/Cost'

const GuardedShell = () => (
  <div className="flex h-screen bg-[var(--color-bg)]">
    <Sidebar />
    <main className="flex-1 overflow-y-auto pb-20 md:pb-0">
      <div className="max-w-[1280px] mx-auto px-5 sm:px-8 lg:px-12 py-6 sm:py-8 lg:py-10">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/errors" element={<Errors />} />
          <Route path="/errors/:fingerprint" element={<ErrorDetail />} />
          <Route path="/users" element={<Users />} />
          <Route path="/users/:id" element={<UserDetail />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/cost" element={<Cost />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </main>
    <BottomNav />
  </div>
)

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/*"
          element={
            <AuthGuard>
              <GuardedShell />
            </AuthGuard>
          }
        />
      </Routes>
    </BrowserRouter>
  )
}
