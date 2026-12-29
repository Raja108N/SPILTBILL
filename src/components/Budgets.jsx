import { AlertTriangle, CheckCircle2, Plus, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { money } from '../lib/format';
import { budgetLevel, byCategory, sum } from '../lib/spending';
import { useAppStore } from '../store/AppStore';
import { ErrorBox, Field, Sheet, Tabs } from './ui';

const LEVELS = {
    ok: { Icon: CheckCircle2, text: 'text-good', bar: 'bg-success' },
    near: { Icon: AlertTriangle, text: 'text-warn', bar: 'bg-caution' },
    over: { Icon: XCircle, text: 'text-bad', bar: 'bg-danger' },
};

const BudgetForm = ({ budget, onSaved, onClose }) => {
    const { group, isAdmin, actions } = useAppStore();
    const [scope, setScope] = useState(budget.scope || 'me');
    const [category, setCategory] = useState(budget.category ?? null);
    const [amount, setAmount] = useState(budget.amount ? String(budget.amount) : '');
    const [error, setError] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const isNew = !budget.amount;

    const save = async (value, done) => {
        setError('');
        setIsSaving(true);
        try {
            onSaved(await actions.saveBudget({ scope, category, amount: value }));
            actions.notify(done);
            onClose();
        } catch (e) {
            setError(errorMessage(e));
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={e => { e.preventDefault(); save(Number(amount).toFixed(2), 'Budget saved'); }} className="space-y-4">
            {isNew && (
                <>
                    {isAdmin && <Tabs label="Whose budget" options={[['me', 'Just me'], ['group', 'Whole group']]} value={scope} onChange={setScope} />}
                    <div className="space-y-1.5">
                        <label htmlFor="budget-category" className="block text-xs text-muted uppercase tracking-wider font-bold ml-1">What for?</label>
                        <select id="budget-category" className="input-field" value={category ?? ''} onChange={e => setCategory(e.target.value ? Number(e.target.value) : null)}>
                            <option value="">All spending</option>
                            {group.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </div>
                </>
            )}
            <Field label="Limit each month (£)" type="number" inputMode="decimal" min="0.01" max="99999999" step="0.01" required autoFocus value={amount} onChange={e => setAmount(e.target.value)} hint={scope === 'me' ? 'Counts your share of each bill. Only you can see it.' : 'Counts all spending. Everyone can see it.'} />
            <ErrorBox>{error}</ErrorBox>
            <div className="flex gap-3">
                {!isNew && <button type="button" disabled={isSaving} onClick={() => save(null, 'Budget removed')} className="btn-secondary flex-1 py-3">Remove</button>}
                <button type="submit" disabled={isSaving} className="btn-primary flex-1 py-3">{isSaving ? 'Saving...' : 'Save'}</button>
            </div>
        </form>
    );
};

const Budgets = () => {
    const { group, currentUser, isAdmin, filterDate, actions } = useAppStore();
    const { fetchBudgets, notify } = actions;
    const [budgets, setBudgets] = useState([]);
    const [editing, setEditing] = useState(null); // a budget, or {} for a new one

    // Reloads with the group, so other people's changes show too.
    useEffect(() => {
        let isCurrent = true;
        fetchBudgets()
            .then(data => isCurrent && setBudgets(data))
            .catch(e => isCurrent && e.response?.status !== 401 && notify(errorMessage(e), 'error'));
        return () => { isCurrent = false; };
    }, [fetchBudgets, notify, group]);

    const spending = {
        group: byCategory(group.receipts, filterDate),
        me: byCategory(group.receipts, filterDate, currentUser.id),
    };

    return (
        <section className="glass-panel p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-text">Budgets</h2>
                <button onClick={() => setEditing({})} className="px-4 py-2 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center gap-1"><Plus size={14} /> Add budget</button>
            </div>
            {budgets.length === 0 && <p className="text-sm text-muted">Set a monthly limit and see how close you are.</p>}
            {budgets.length > 0 && !filterDate.month && <p className="text-sm text-muted">Budgets are monthly. Choose a month to see how they are going.</p>}
            {budgets.length > 0 && filterDate.month && (
                <ul className="space-y-1 -mx-2">
                    {budgets.map(b => {
                        const spent = b.category === null ? sum(spending[b.scope]) : spending[b.scope][b.category] || 0;
                        const { Icon, text, bar } = LEVELS[budgetLevel(spent, b.amount)];
                        const left = Math.round((b.amount - spent) * 100) / 100;
                        const name = b.category === null ? 'All spending' : group.categories.find(c => c.id === b.category)?.name;
                        const canEdit = b.scope === 'me' || isAdmin;
                        const Row = canEdit ? 'button' : 'div';
                        return (
                            <li key={`${b.scope}-${b.category}`}>
                                <Row {...(canEdit && { onClick: () => setEditing(b), 'aria-label': `Change budget: ${name}, ${b.scope === 'me' ? 'just me' : 'whole group'}` })} className={`w-full text-left p-2 rounded-2xl ${canEdit ? 'hover:bg-surface-hover' : ''}`}>
                                    <span className="flex justify-between gap-3 text-sm">
                                        <span className="min-w-0 truncate"><strong className="text-text">{name}</strong> <span className="text-muted">{b.scope === 'me' ? 'Just me' : 'Whole group'}</span></span>
                                        <span className="font-mono text-text whitespace-nowrap">{spent < 0 && '−'}{money(spent)} <span className="text-muted">of {money(b.amount)}</span></span>
                                    </span>
                                    <span className="block h-2 rounded-full bg-surface-hover border border-border overflow-hidden my-1.5"><span className={`block h-full ${bar}`} style={{ width: `${Math.min(100, Math.max(0, (spent / b.amount) * 100))}%` }} /></span>
                                    <span className={`flex items-center gap-1 text-xs font-semibold ${text}`}><Icon size={14} /> {left < 0 ? `${money(left)} over` : `${money(left)} left`}</span>
                                </Row>
                            </li>
                        );
                    })}
                </ul>
            )}
            {editing && (
                <Sheet title={editing.amount ? 'Change budget' : 'Add budget'} onClose={() => setEditing(null)}>
                    <BudgetForm budget={editing} onSaved={setBudgets} onClose={() => setEditing(null)} />
                </Sheet>
            )}
        </section>
    );
};

export default Budgets;
