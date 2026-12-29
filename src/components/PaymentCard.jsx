import { useState } from 'react';
import { errorMessage, mediaUrl } from '../lib/api';
import { methodLabel, money, shortDate } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import ImageViewer from './ImageViewer';

const STATUS_TONE = {
    waiting: 'text-warn bg-warn-bg',
    confirmed: 'text-good bg-success/10',
    rejected: 'text-bad bg-danger/10',
};

/** One payment, with whatever the person looking at it may do. */
const PaymentCard = ({ payment }) => {
    const { group, currentUser, actions } = useAppStore();
    const [isBusy, setIsBusy] = useState(false);
    const [isZoomed, setIsZoomed] = useState(false);

    const nameOf = (id) => (id === currentUser.id ? 'you' : group.members.find(m => m.id === id)?.name || 'Unknown');
    const payer = nameOf(payment.payer);
    const receiver = nameOf(payment.receiver);
    const isOffset = payment.method === 'offset'; // debts that cancelled out; no money moved
    const status = {
        waiting: `Waiting for ${receiver}`,
        confirmed: 'Confirmed',
        rejected: 'Not received',
    }[payment.status];

    const run = async (request, done) => {
        setIsBusy(true);
        try {
            await request();
            actions.notify(done);
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
            actions.refresh(); // someone else may have dealt with it already
        } finally {
            setIsBusy(false);
        }
    };

    const reject = () => {
        const reason = window.prompt(`Mark ${money(payment.amount)} as not received? You can add a reason.`, '');
        if (reason !== null) run(() => actions.rejectPayment(payment.id, reason.trim().slice(0, 255)), 'Marked as not received');
    };
    const cancel = () => {
        if (window.confirm('Cancel this payment?')) run(() => actions.cancelPayment(payment.id), 'Payment cancelled');
    };
    const undo = () => {
        if (window.confirm(isOffset ? 'Undo this? Both debts will be owed again.' : `Undo this payment? ${money(payment.amount)} will be owed again.`)) {
            run(() => actions.undoPayment(payment.id), isOffset ? 'Undone' : 'Payment undone');
        }
    };

    return (
        <div className="glass-panel p-4 flex flex-col gap-3">
            <div className="flex gap-3">
                <div className="flex-1 min-w-0">
                    <p className="font-bold text-text break-words"><span className="inline-block first-letter:uppercase">{payer}</span> {isOffset ? 'and' : 'paid'} {receiver}</p>
                    <p className="text-xs text-muted mt-0.5">{methodLabel(payment.method)} • {shortDate(payment.paid_on)}</p>
                    {payment.note && <p className="text-sm text-text mt-1 break-words">“{payment.note}”</p>}
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {!isOffset && <span className="font-mono font-bold text-lg text-text">{money(payment.amount)}</span>}
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${STATUS_TONE[payment.status]}`}>{status}</span>
                </div>
                {payment.image && (
                    <button type="button" onClick={() => setIsZoomed(true)} aria-label="Open screenshot" className="w-14 h-14 shrink-0 rounded-xl overflow-hidden border border-border">
                        <img src={mediaUrl(payment.image)} alt="" className="w-full h-full object-cover" />
                    </button>
                )}
            </div>
            {payment.reason && payment.status === 'rejected' && <p className="text-sm text-bad break-words">Reason: {payment.reason}</p>}

            {(payment.can_confirm || payment.can_cancel || payment.can_undo) && (
                <div className="flex flex-wrap gap-2 text-sm font-bold">
                    {payment.can_cancel && <button type="button" onClick={cancel} disabled={isBusy} className="flex-1 whitespace-nowrap px-4 py-2.5 rounded-xl border border-border text-muted disabled:opacity-50">Cancel payment</button>}
                    {payment.can_confirm && (
                        <>
                            <button type="button" onClick={reject} disabled={isBusy} className="flex-1 whitespace-nowrap px-4 py-2.5 rounded-xl border border-danger/30 text-bad disabled:opacity-50">Not received</button>
                            <button type="button" onClick={() => run(() => actions.confirmPayment(payment.id), 'Payment confirmed')} disabled={isBusy} className="flex-1 whitespace-nowrap px-4 py-2.5 rounded-xl bg-primary text-on-primary disabled:opacity-50">Confirm</button>
                        </>
                    )}
                    {payment.can_undo && <button type="button" onClick={undo} disabled={isBusy} className="px-4 py-2 rounded-xl border border-border text-muted disabled:opacity-50">Undo</button>}
                </div>
            )}

            {isZoomed && (
                <ImageViewer
                    src={mediaUrl(payment.image)}
                    title="Payment screenshot"
                    subtitle={money(payment.amount)}
                    onClose={() => setIsZoomed(false)}
                />
            )}
        </div>
    );
};

export default PaymentCard;
