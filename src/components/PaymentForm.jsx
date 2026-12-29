import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { PAYMENT_METHODS, amountLeft, money, todayISO } from '../lib/format';
import { useImage } from '../lib/useImage';
import { useAppStore } from '../store/AppStore';
import ImagePicker from './ImagePicker';
import { PayDetailsCard } from './PayDetails';
import { ErrorBox, Field } from './ui';

/** Record a payment of any amount towards one debt. */
const PaymentForm = ({ debt, onClose }) => {
    const { group, currentUser, isAdmin, actions } = useAppStore();
    const max = amountLeft(debt);
    const [amount, setAmount] = useState(max.toFixed(2));
    const [method, setMethod] = useState('bank');
    const [date, setDate] = useState(todayISO());
    const [note, setNote] = useState('');
    const photo = useImage();
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState('');

    const payer = group.members.find(m => m.id === debt.from);
    const receiver = group.members.find(m => m.id === debt.to);
    const isPayer = debt.from === currentUser.id;
    const isReceiver = debt.to === currentUser.id;

    let whenItCounts = `This counts straight away${isReceiver ? '' : `, without asking ${receiver.name}`}.`;
    if (isPayer) {
        whenItCounts = isAdmin && !receiver.has_pin
            ? `${receiver.name} has not joined yet, so you can confirm this yourself afterwards.`
            : `This counts once ${receiver.name} or ${isAdmin ? 'another' : 'an'} admin confirms it.`;
    }

    const remaining = Math.round((max - Number(amount || 0)) * 100) / 100;
    const isValid = Number(amount) >= 0.01 && remaining >= 0;
    let summary = 'Enter an amount';
    if (remaining < 0) summary = `That is ${money(remaining)} too much`;
    else if (isValid) summary = remaining ? `${money(remaining)} will be left` : 'This pays everything';

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!isValid || isSaving || photo.isCompressing) return;
        setError('');
        setIsSaving(true);
        try {
            const payment = await actions.addPayment({
                payer: debt.from, receiver: debt.to, amount: Number(amount).toFixed(2),
                method, paid_on: date, note: note.trim(), imageFile: photo.imageFile,
            });
            actions.notify(payment.status === 'waiting' ? `Saved. Waiting for ${receiver.name} to confirm` : 'Payment recorded');
            onClose();
        } catch (err) {
            setError(errorMessage(err));
            setIsSaving(false);
            actions.refresh();
        }
    };

    return (
        <form onSubmit={handleSubmit} className="flex flex-col h-[100dvh] animate-fade-in p-4 md:p-6 w-full max-w-2xl mx-auto">
            <div className="flex items-center gap-3 mb-6">
                <button type="button" onClick={onClose} aria-label="Back" className="p-2 -ml-2 hover:bg-surface-hover rounded-full text-muted"><ArrowLeft /></button>
                <h2 className="font-bold text-2xl text-gradient truncate">{isPayer ? `Pay ${receiver.name}` : `Payment from ${payer.name}`}</h2>
            </div>

            <div className="flex-1 flex flex-col gap-5 overflow-y-auto no-scrollbar px-1 -mx-1">
                <div className="flex flex-col gap-2">
                    <label htmlFor="payment-amount" className="text-xs text-muted uppercase tracking-wider font-semibold ml-1">Amount</label>
                    <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-primary">£</span>
                        <input
                            id="payment-amount"
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min="0.01"
                            max={max}
                            required
                            aria-describedby="payment-summary"
                            className="w-full bg-surface border border-border rounded-2xl p-4 pl-10 text-4xl font-bold outline-none focus:border-primary text-text"
                            value={amount}
                            onChange={e => setAmount(e.target.value)}
                            onFocus={e => e.target.select()}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-3 ml-1 min-h-8">
                        <p id="payment-summary" aria-live="polite" className={`text-sm font-semibold ${isValid ? 'text-good' : 'text-bad'}`}>{summary}</p>
                        {Number(amount) !== max && <button type="button" onClick={() => setAmount(max.toFixed(2))} className="text-xs font-bold text-primary px-3 py-2 rounded-full bg-primary/10 whitespace-nowrap">All {money(max)}</button>}
                    </div>
                    {debt.waiting > 0 && <p className="text-xs text-muted ml-1">Another {money(debt.waiting)} is already waiting to be confirmed.</p>}
                </div>

                {isPayer && group.features.pay_details && <PayDetailsCard member={receiver} />}

                <fieldset>
                    <legend className="text-xs text-muted uppercase tracking-wider font-semibold mb-2 ml-1">How was it paid?</legend>
                    <div className="flex flex-wrap gap-2">
                        {Object.entries(PAYMENT_METHODS).map(([id, label]) => (
                            <button key={id} type="button" aria-pressed={method === id} onClick={() => setMethod(id)} className={`px-4 py-2 rounded-full border text-sm font-semibold ${method === id ? 'bg-primary text-on-primary border-primary' : 'bg-surface border-border text-muted'}`}>{label}</button>
                        ))}
                    </div>
                </fieldset>

                <Field label="Date paid" type="date" required max={todayISO()} value={date} onChange={e => setDate(e.target.value)} />
                <Field label="Note (optional)" maxLength={255} placeholder="e.g. half of the rent" value={note} onChange={e => setNote(e.target.value)} />
                <div>
                    <p className="text-xs text-muted uppercase tracking-wider font-semibold mb-2 ml-1">Screenshot (optional)</p>
                    <ImagePicker picked={photo} alt="Payment screenshot" />
                </div>
            </div>

            <p className="text-sm text-muted text-center mt-4 mb-3">
                {whenItCounts}
            </p>
            <ErrorBox>{error}</ErrorBox>
            <button type="submit" disabled={!isValid || !date || isSaving || photo.isCompressing} className="btn-primary w-full mt-2 py-4 text-lg shadow-lg">
                {photo.isCompressing ? 'Processing image...' : isSaving ? 'Saving...' : 'Record payment'}
            </button>
        </form>
    );
};

export default PaymentForm;
