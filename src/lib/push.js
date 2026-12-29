/** Why this device cannot get notifications, or null if it can. */
export const pushProblem = async () => {
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
        return /iPhone|iPad|iPod/.test(navigator.userAgent)
            ? 'On iPhone, tap Share, then Add to Home Screen, and open SplitBill from there. Needs iOS 16.4 or later.'
            : 'This browser cannot show notifications.';
    }
    if (!await navigator.serviceWorker.getRegistration()) return 'Notifications are not available on this address.';
    if (Notification.permission === 'denied') return 'Notifications are blocked. Allow them for this site in your browser settings.';
    return null;
};

const toBytes = (base64url) => Uint8Array.from(
    atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

const sameKey = (buffer, bytes) => {
    const current = new Uint8Array(buffer || []);
    return current.length === bytes.length && current.every((b, i) => b === bytes[i]);
};

export const currentSubscription = async () => {
    const registration = await navigator.serviceWorker?.getRegistration();
    return registration?.pushManager ? registration.pushManager.getSubscription() : null;
};

/** Ask permission and subscribe. Returns null if the person says no. */
export const subscribe = async (publicKey) => {
    if (await Notification.requestPermission() !== 'granted') return null;
    const key = toBytes(publicKey);
    const existing = await currentSubscription();
    if (existing) {
        if (sameKey(existing.options.applicationServerKey, key)) return existing;
        await existing.unsubscribe(); // the server's key has changed
    }
    const registration = await navigator.serviceWorker.ready;
    return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
};
