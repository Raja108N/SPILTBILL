import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { money, todayISO } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import { ErrorBox, Field } from './ui';

const RefundForm = ({ bill, max, onDone }) => {
    const { group, actions } = useAppStore();
    const [total, setTotal] = useState('');
    const [date, setDate] = useState(todayISO());
    const [payer, setPayer] = useState(bill.payer);
    const [error, setError] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setIsSaving(true);
        try {
            await actions.addRefund(bill.id, { total: Number(total).toFixed(2), date, payer });
            actions.notify('Refund added');
            onDone();
        } catch (err) {
            setError(errorMessage(err));
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <Field label="Amount back (£)" type="number" inputMode="decimal" step="0.01" min="0.01" max={max} required autoFocus hint={`Up to ${money(max)}. It is shared the same way as the bill.`} value={total} onChange={e => setTotal(e.target.value)} />
            <Field label="Date" type="date" required max={todayISO()} value={date} onChange={e => setDate(e.target.value)} />
            <fieldset>
                <legend className="text-xs text-muted uppercase tracking-wider font-bold mb-2 ml-1">Who received the money?</legend>
                <div className="flex flex-wrap gap-2">
                    {group.members.map(m => (
                        <button key={m.id} type="button" aria-pressed={payer === m.id} onClick={() => setPayer(m.id)} className={`px-4 py-2 rounded-full border text-sm font-semibold ${payer === m.id ? 'bg-primary text-on-primary border-primary' : 'bg-surface border-border text-muted'}`}>{m.name}</button>
                    ))}
                </div>
            </fieldset>
            <ErrorBox>{error}</ErrorBox>
            <button type="submit" disabled={isSaving} className="btn-primary w-full py-3">{isSaving ? 'Saving...' : 'Add refund'}</button>
        </form>
    );
};

export default RefundForm;
