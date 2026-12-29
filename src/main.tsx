import "@/lib/logger";
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import './index.css'
import './access.css'
import './post.css'
import './registry.css'
import './management.css'
import './festive.css'
import { readInitialFestive } from '@/components/FestiveLayer'
import { TRPCProvider } from "@/providers/TRPCProvider"
import App from './App.tsx'

localStorage.removeItem("sklad.design")
delete document.documentElement.dataset.design
const savedTheme = localStorage.getItem("sklad.theme");
document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "studio";
document.documentElement.dataset.festive = readInitialFestive() ? "on" : "off";

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <TRPCProvider>
        <App />
      </TRPCProvider>
    </HashRouter>
  </StrictMode>,
)
