import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { timeStamp } from '../lib/format';
import { useAppStore } from '../store/AppStore';

/** Who did what in the group, newest first. */
const ActivityList = () => {
    const { group, actions } = useAppStore();
    const { fetchActivity, notify } = actions;
    const [items, setItems] = useState(null); // null until loaded
    const [next, setNext] = useState(null);

    const load = useCallback(async (before) => {
        try {
            const page = await fetchActivity(before);
            setItems(old => (before ? [...old, ...page.results] : page.results));
            setNext(page.next);
        } catch (e) {
            if (e.response?.status !== 401) notify(errorMessage(e), 'error');
        }
    }, [fetchActivity, notify]);

    // `group` is a dependency so the list reloads after every change.
    useEffect(() => { load(); }, [load, group]);

    if (!items) return null;
    if (!items.length) return <p className="text-center text-muted py-16">Changes to bills, payments and the group will show here.</p>;
    return (
        <>
            <ul className="rounded-3xl border border-border bg-surface divide-y divide-border">
                {items.map(a => (
                    <li key={a.id} className="px-4 py-3">
                        <p className="text-text break-words"><strong>{a.member_name}</strong> {a.text}</p>
                        <p className="text-xs text-muted mt-0.5">{timeStamp(a.created_at)}</p>
                    </li>
                ))}
            </ul>
            {next && <button onClick={() => load(next)} className="w-full py-4 text-sm font-bold text-primary">Show older</button>}
        </>
    );
};

export default ActivityList;
