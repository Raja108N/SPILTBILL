import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { useAppStore } from '../store/AppStore';

/** Admins add, rename and remove the group's categories. */
const Categories = () => {
    const { group, actions } = useAppStore();
    const [name, setName] = useState('');

    const run = async (request, done) => {
        try {
            await request();
            actions.notify(done);
            return true;
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
            return false;
        }
    };

    const handleAdd = async (e) => {
        e.preventDefault();
        if (name.trim() && await run(() => actions.addCategory(name.trim()), 'Category added')) setName('');
    };

    const rename = async (category, input) => {
        const next = input.value.trim();
        if (next === category.name) return;
        if (!next || !await run(() => actions.renameCategory(category.id, next), 'Category renamed')) input.value = category.name;
    };

    return (
        <div className="space-y-3">
            <ul className="rounded-2xl border border-border divide-y divide-border">
                {group.categories.map(c => (
                    <li key={c.id} className="flex items-center gap-2 pl-4 pr-1">
                        <input
                            aria-label={`Rename ${c.name}`}
                            defaultValue={c.name}
                            maxLength={30}
                            className="flex-1 min-w-0 bg-transparent text-text py-3 outline-none focus:text-primary"
                            onKeyDown={e => e.key === 'Enter' && e.target.blur()}
                            onBlur={e => rename(c, e.target)}
                        />
                        <button
                            onClick={() => window.confirm(`Remove ${c.name}? Its bills stay, without a category, and its budgets are deleted.`) && run(() => actions.removeCategory(c.id), 'Category removed')}
                            aria-label={`Remove ${c.name}`}
                            className="p-3 text-muted hover:text-danger"
                        ><Trash2 size={16} /></button>
                    </li>
                ))}
            </ul>
            <form onSubmit={handleAdd} className="flex gap-2">
                <input aria-label="New category" placeholder="New category" maxLength={30} className="input-field py-3" value={name} onChange={e => setName(e.target.value)} />
                <button type="submit" disabled={!name.trim()} className="shrink-0 px-5 rounded-2xl bg-primary text-on-primary font-bold text-sm disabled:opacity-50">Add</button>
            </form>
        </div>
    );
};

export default Categories;
