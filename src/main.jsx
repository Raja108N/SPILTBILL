import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { watchSystemTheme } from './lib/theme'

watchSystemTheme();

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
)

// Production only: in development it would serve stale files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
            .catch((e) => console.error('Service worker registration failed:', e));
    });
    // A tapped notification says where to go; the open screen follows the address.
    navigator.serviceWorker.addEventListener('message', ({ data }) => {
        if (data?.url) window.location.hash = new URL(data.url, window.location.origin).hash;
    });
}
