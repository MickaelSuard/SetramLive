import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { SafetyNet } from './components/SafetyNet.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SafetyNet><App /></SafetyNet>
  </StrictMode>,
)
