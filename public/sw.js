const CACHE_NAME = 'splitbill-cache-v4';
const APP_SHELL = ['/', '/favicon.png', '/icon-192.png', '/manifest.json'];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
            .then(() => self.clients.claim())
    );
});

const save = (request, response) => {
    if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
    }
    return response;
};

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Group data and receipts are private and change often, so they are never cached.
    if (request.method !== 'GET' || url.origin !== self.location.origin
        || /^\/(api|media)\//.test(url.pathname)) return;

    if (request.mode === 'navigate') {
        // Newest page when online, cached page when not.
        event.respondWith(fetch(request).then((r) => save('/', r)).catch(() => caches.match('/')));
    } else if (url.pathname.startsWith('/assets/')) {
        // Built files have a hash in their name, so a cached copy is never out of date.
        event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((r) => save(request, r))));
    } else {
        event.respondWith(fetch(request).then((r) => save(request, r)).catch(() => caches.match(request)));
    }
});

self.addEventListener('push', (event) => {
    let message = {};
    try {
        message = event.data.json();
    } catch {
        // Phones expect every push to show something.
    }
    event.waitUntil(self.registration.showNotification(message.title || 'SplitBill', {
        body: message.body || 'Something changed in your group.',
        icon: '/icon-192.png',
        data: { url: message.url || '/' },
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const { url } = event.notification.data;
    event.waitUntil(self.clients.matchAll({ type: 'window' }).then((windows) => {
        if (!windows.length) return self.clients.openWindow(url);
        windows[0].postMessage({ url });
        return windows[0].focus();
    }));
});
