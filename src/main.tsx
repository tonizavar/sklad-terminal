import "@/lib/logger";
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import './modern.css'
import './wow.css'
import './gta.css'
import './arena.css'
import { TRPCProvider } from "@/providers/trpc"
import App from './App.tsx'
import { applyTheme, currentTheme } from "@/lib/themes"

applyTheme(currentTheme())
localStorage.removeItem("sklad.design")
delete document.documentElement.dataset.design

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <TRPCProvider>
        <App />
      </TRPCProvider>
    </BrowserRouter>
  </StrictMode>,
)
