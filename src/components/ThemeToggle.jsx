import { useState } from 'react';
import { saveTheme, savedTheme } from '../lib/theme';
import { Tabs } from './ui';

const ThemeToggle = () => {
    const [theme, setTheme] = useState(savedTheme);
    return <Tabs label="Colours" options={[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']]} value={theme} onChange={(t) => { saveTheme(t); setTheme(t); }} />;
};

export default ThemeToggle;
