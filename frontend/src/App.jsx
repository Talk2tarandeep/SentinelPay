import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import Transactions from './pages/Transactions'
import TransactionDetail from './pages/TransactionDetail'
import Users from './pages/Users'
import UserDetail from './pages/UserDetail'
import GraphView from './pages/GraphView'
import WalletView from './pages/WalletView'
import Alerts from './pages/Alerts'
import Tuning from './pages/Tuning'
import Queue from './pages/Queue'

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="queue" element={<Queue />} />
        <Route path="transactions" element={<Transactions />} />
        <Route path="transactions/:id" element={<TransactionDetail />} />
        <Route path="users" element={<Users />} />
        <Route path="users/:id" element={<UserDetail />} />
        <Route path="graph" element={<GraphView />} />
        <Route path="wallet" element={<WalletView />} />
        <Route path="tuning" element={<Tuning />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
