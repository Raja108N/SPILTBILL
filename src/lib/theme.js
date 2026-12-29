// Light, dark, or auto (follows the phone). Kept per device.
// index.html applies the same choice before the first paint, so dark never flashes white.
const KEY = 'spiltbill_theme';
export const THEMES = ['light', 'dark', 'auto'];

export const resolveTheme = (choice, prefersDark) => {
    if (choice === 'light' || choice === 'dark') return choice;
    return prefersDark ? 'dark' : 'light';
};

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

export const savedTheme = () => {
    try {
        const saved = localStorage.getItem(KEY);
        return THEMES.includes(saved) ? saved : 'auto';
    } catch {
        return 'auto';
    }
};

const apply = (choice) => { document.documentElement.dataset.theme = resolveTheme(choice, systemDark().matches); };

export const saveTheme = (choice) => {
    try {
        localStorage.setItem(KEY, choice);
    } catch {
        // Private browsing: it still applies until the app is closed.
    }
    apply(choice);
};

/** Follow the phone when it switches, while the choice is auto. */
export const watchSystemTheme = () => {
    apply(savedTheme());
    systemDark().addEventListener('change', () => apply(savedTheme()));
};
