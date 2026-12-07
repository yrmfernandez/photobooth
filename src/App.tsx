import { HashRouter, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { BoothPage } from './pages/BoothPage'
import { DashboardPage } from './pages/DashboardPage'
import { EventsPage } from './pages/EventsPage'
import { SessionHistoryPage } from './pages/SessionHistoryPage'
import { SettingsPage } from './pages/SettingsPage'
import { TemplateEditorPage } from './pages/TemplateEditorPage'
import { TemplateLibraryPage } from './pages/TemplateLibraryPage'

// HashRouter keeps routing working on any static host and offline, without server rewrites.
export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/booth" element={<BoothPage />} />
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="events" element={<EventsPage />} />
          <Route path="templates" element={<TemplateLibraryPage />} />
          <Route path="templates/:id" element={<TemplateEditorPage />} />
          <Route path="history" element={<SessionHistoryPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<DashboardPage />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}
