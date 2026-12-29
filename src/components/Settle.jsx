import { CheckCircle2, X } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { amountLeft, debtMonths, money, periodLabel, reminderText } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import PaymentCard from './PaymentCard';
import PaymentForm from './PaymentForm';

const RECENT = 10;

const Section = ({ title, children }) => (
    <section className="space-y-3">
        <h3 className="text-sm text-muted uppercase tracking-wider font-semibold ml-1">{title}</h3>
        {children}
    </section>
);

const DebtCard = ({ debt, onPay }) => {
    const { group, currentUser, isAdmin, actions } = useAppStore();
    const nameOf = (id) => group.members.find(m => m.id === id)?.name || 'Unknown';
    const isPayer = debt.from === currentUser.id;
    const isReceiver = debt.to === currentUser.id;
    const available = amountLeft(debt);
    const total = debt.paid + debt.left;
    const isNet = debt.months.some(m => m.amount < 0); // they also owe the other way
    const isEven = debt.left === 0;

    const clear = async () => {
        if (!window.confirm(`Clear both debts between ${nameOf(debt.from)} and ${nameOf(debt.to)}? They cancel out, so no money is needed.`)) return;
        try {
            await actions.clearDebts(debt.from, debt.to);
            actions.notify('Debts cleared');
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
            actions.refresh();
        }
    };

    const copyReminder = async () => {
        try {
            await navigator.clipboard.writeText(reminderText(nameOf(debt.from).split(' ')[0], debt));
            actions.notify('Reminder copied. Paste it into a message.');
        } catch {
            actions.notify('Could not copy the reminder.', 'error');
        }
    };

    return (
        <div className="glass-panel p-5 flex flex-col gap-3 shadow-sm">
            <div className="flex items-baseline justify-between gap-3">
                <span className="font-bold text-lg text-text min-w-0 break-words">
                    {isPayer ? nameOf(debt.to) : isReceiver ? nameOf(debt.from) : `${nameOf(debt.from)} ${isEven ? 'and' : 'owes'} ${nameOf(debt.to)}`}
                </span>
                <span className="font-mono font-bold text-xl text-primary whitespace-nowrap">{money(debt.left)} <span className="text-xs text-muted font-sans font-medium">left</span></span>
            </div>
            {debt.paid > 0 && !isNet && (
                <div>
                    <p className="text-xs text-muted mb-1.5">{money(debt.paid)} of {money(total)} cleared for {debt.months.length === 1 ? periodLabel(debt.months[0], 'short') : 'these months'}</p>
                    <div className="h-2 rounded-full bg-surface-hover overflow-hidden"><div className="h-full rounded-full bg-success" style={{ width: `${(debt.paid / total) * 100}%` }} /></div>
                </div>
            )}
            <p className="text-sm text-muted">
                {debtMonths(debt)}
                {isNet && <span className="block mt-1">{isEven ? 'These cancel out exactly.' : 'Some was owed the other way, so only the difference is left.'}</span>}
            </p>
            {debt.waiting > 0 && <p className="text-sm font-semibold text-warn">{money(debt.waiting)} waiting to be confirmed</p>}

            {isEven && (isPayer || isReceiver || isAdmin) && (
                <button type="button" onClick={clear} className="px-4 py-3 rounded-xl bg-primary text-on-primary text-sm font-bold">Clear both</button>
            )}
            {available > 0 && (isPayer || isReceiver || isAdmin) && (
                <div className="flex flex-wrap gap-2 text-sm font-bold">
                    {isReceiver && <button type="button" onClick={copyReminder} className="flex-1 whitespace-nowrap px-4 py-3 rounded-xl border border-border text-text hover:bg-surface-hover">Copy reminder</button>}
                    <button type="button" onClick={onPay} className={`flex-1 whitespace-nowrap px-4 py-3 rounded-xl ${isPayer ? 'bg-primary text-on-primary' : 'bg-primary/10 text-primary hover:bg-primary/20'}`}>{isPayer ? 'Pay' : 'Record payment'}</button>
                </div>
            )}
        </div>
    );
};

const Settle = ({ onBack }) => {
    const { debts, payments, currentUser } = useAppStore();
    const [paying, setPaying] = useState(null); // the debt being paid
    const [showAll, setShowAll] = useState(false);

    if (paying) return <PaymentForm debt={paying} onClose={() => setPaying(null)} />;

    const toConfirm = payments.filter(p => p.can_confirm);
    const others = payments.filter(p => !p.can_confirm);
    const groups = [
        ['You owe', debts.filter(d => d.left && d.from === currentUser.id)],
        ['Owed to you', debts.filter(d => d.left && d.to === currentUser.id)],
        ['Cancels out', debts.filter(d => !d.left && [d.from, d.to].includes(currentUser.id))],
        ['Everyone else', debts.filter(d => ![d.from, d.to].includes(currentUser.id))],
    ].filter(([, list]) => list.length);

    return (
        <div className="flex flex-col h-[100dvh] animate-fade-in p-4 md:p-6 w-full max-w-2xl mx-auto">
            <div className="flex items-center justify-between mb-6">
                <div className="flex flex-col">
                    <h2 className="font-bold text-2xl text-gradient">Settle Up</h2>
                    <span className="text-xs text-muted font-medium uppercase tracking-widest">All months</span>
                </div>
                <button onClick={onBack} aria-label="Close" className="p-2 hover:bg-surface-hover rounded-full transition-colors text-muted"><X /></button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-8 pb-6">
                {toConfirm.length > 0 && (
                    <Section title="Waiting for you">{toConfirm.map(p => <PaymentCard key={p.id} payment={p} />)}</Section>
                )}
                {groups.map(([title, list]) => (
                    <Section key={title} title={title}>
                        {list.map(d => <DebtCard key={`${d.from}-${d.to}`} debt={d} onPay={() => setPaying(d)} />)}
                    </Section>
                ))}
                {debts.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-10 text-muted">
                        <CheckCircle2 size={48} className="text-success mb-4" />
                        <p className="text-lg font-medium text-text">All settled up!</p>
                        <p className="text-sm">Nobody owes anything.</p>
                    </div>
                )}
                {others.length > 0 && (
                    <Section title="Payments">
                        {(showAll ? others : others.slice(0, RECENT)).map(p => <PaymentCard key={p.id} payment={p} />)}
                        {!showAll && others.length > RECENT && <button type="button" onClick={() => setShowAll(true)} className="w-full py-3 text-sm font-bold text-primary">Show all {others.length}</button>}
                    </Section>
                )}
            </div>
        </div>
    );
};

export default Settle;
