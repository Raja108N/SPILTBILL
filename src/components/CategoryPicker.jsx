import { useAppStore } from '../store/AppStore';

/** Tap to choose, tap again to clear. */
const CategoryPicker = ({ value, onChange }) => {
    const { group } = useAppStore();
    if (!group.categories.length) return null;
    return (
        <fieldset>
            <legend className="text-xs text-muted uppercase tracking-wider font-semibold mb-2 ml-1">Category (optional)</legend>
            <div className="flex flex-wrap gap-2">
                {group.categories.map(c => (
                    <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onChange(value === c.id ? null : c.id)} className={`px-4 py-2 rounded-full border text-sm font-semibold max-w-full truncate ${value === c.id ? 'bg-primary text-on-primary border-primary' : 'bg-surface border-border text-muted'}`}>{c.name}</button>
                ))}
            </div>
        </fieldset>
    );
};

export default CategoryPicker;
