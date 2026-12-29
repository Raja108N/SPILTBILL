import { useState } from 'react';
import { money } from '../lib/format';
import { byCategory, sum } from '../lib/spending';
import { useAppStore } from '../store/AppStore';
import { Tabs } from './ui';

/** Spending by category for the chosen month, largest first. Every bar carries its own numbers. */
const SpendingChart = () => {
    const { group, currentUser, filterDate } = useAppStore();
    const [scope, setScope] = useState('group');

    const totals = byCategory(group.receipts, filterDate, scope === 'me' ? currentUser.id : null);
    const total = sum(totals);
    const rows = [...group.categories, { id: null, name: 'No category' }]
        .map(c => ({ ...c, amount: totals[c.id] || 0 }))
        .filter(c => c.amount)
        .sort((a, b) => b.amount - a.amount);
    const largest = Math.max(...rows.map(r => r.amount), 0);

    return (
        <section className="glass-panel p-5 space-y-4">
            <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold text-text">By category</h2>
                <span className="font-mono font-bold text-text">{money(total)}</span>
            </div>
            <Tabs label="Whose spending" options={[['group', 'Everyone'], ['me', 'My share']]} value={scope} onChange={setScope} />
            {rows.length === 0 ? <p className="text-sm text-muted">No spending in this period.</p> : (
                <ul className="space-y-3">
                    {rows.map(r => (
                        <li key={r.id ?? 'none'}>
                            <div className="flex justify-between gap-3 text-sm mb-1">
                                <span className="font-medium text-text truncate">{r.name}</span>
                                <span className="whitespace-nowrap text-text font-mono font-semibold">
                                    {r.amount < 0 && '−'}{money(r.amount)}
                                    {total > 0 && r.amount > 0 && <span className="text-muted font-sans font-normal"> {Math.round((r.amount / total) * 100)}%</span>}
                                </span>
                            </div>
                            <div className="h-3 rounded-r-[4px] bg-primary" style={{ width: `${largest > 0 ? Math.max(0, (r.amount / largest) * 100) : 0}%` }} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default SpendingChart;
