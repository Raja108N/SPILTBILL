import { ArrowLeft, Edit2, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, mediaUrl } from '../lib/api';
import { money, shortDate } from '../lib/format';
import { useAppStore } from '../store/AppStore';
import Comments from './Comments';
import ImageViewer from './ImageViewer';
import RefundForm from './RefundForm';
import { Sheet } from './ui';

const SPLIT_TEXT = { equal: 'Split equally', shares: 'Split by shares', percent: 'Split by percentage', exact: 'Split in exact amounts' };

/** Everything about one bill, for everyone in the group. */
const BillDetails = ({ billId, onBack, onEdit }) => {
    const { group, currentUser, isAdmin, actions } = useAppStore();
    const [isZoomed, setIsZoomed] = useState(false);
    const [isRefunding, setIsRefunding] = useState(false);

    const opened = group.receipts.find(r => r.id === billId);
    // A refund opens the bill it belongs to.
    const bill = opened?.refund_of ? group.receipts.find(r => r.id === opened.refund_of) : opened;
    const nameOf = (id) => group.members.find(m => m.id === id)?.name || 'Someone who left';
    const canChange = (receipt) => isAdmin || receipt.created_by === currentUser.id;

    const back = (
        <button onClick={onBack} className="p-2 -ml-2 text-muted hover:text-text flex items-center gap-1 font-medium"><ArrowLeft size={18} /> Back</button>
    );
    if (!bill) {
        return (
            <div className="p-4 md:p-6 w-full max-w-2xl mx-auto">
                {back}
                <p className="text-center text-muted py-16">This bill is no longer here. It may have been deleted.</p>
            </div>
        );
    }

    const refunds = group.receipts.filter(r => r.refund_of === bill.id);
    const refunded = refunds.reduce((sum, r) => sum + Number(r.total), 0);
    const refundable = Math.round((bill.total - refunded) * 100) / 100;
    const category = group.categories.find(c => c.id === bill.category);

    const remove = async (receipt, question, done) => {
        if (!window.confirm(question)) return;
        try {
            await actions.deleteReceipt(receipt.id);
            actions.notify(done);
            if (receipt === bill) onBack();
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
        }
    };

    return (
        <div className="flex flex-col h-[100dvh] animate-fade-in p-4 md:p-6 w-full max-w-2xl mx-auto">
            <div className="flex items-center justify-between mb-4">
                {back}
                {canChange(bill) && (
                    <div className="flex gap-1">
                        <button onClick={() => onEdit(bill)} aria-label="Edit bill" className="p-3 rounded-full text-muted hover:text-primary hover:bg-primary/10"><Edit2 size={18} /></button>
                        <button
                            onClick={() => remove(bill, refunds.length ? 'Delete this bill? Its refunds and comments are deleted too.' : 'Delete this bill?', 'Bill deleted')}
                            aria-label="Delete bill"
                            className="p-3 rounded-full text-muted hover:text-danger hover:bg-danger/10"
                        ><Trash2 size={18} /></button>
                    </div>
                )}
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-6 pb-6">
                <div className="flex items-start gap-4">
                    <div className="flex-1 min-w-0">
                        <h2 className="text-2xl font-bold text-text break-words">{bill.description || 'Expense'}</h2>
                        <p className="text-4xl font-bold font-mono text-primary my-1">{money(bill.total)}</p>
                        <p className="text-sm text-muted">Paid by <strong className="text-text">{nameOf(bill.payer)}</strong> • {shortDate(bill.date)}{category && ` • ${category.name}`}</p>
                    </div>
                    {bill.image && (
                        <button onClick={() => setIsZoomed(true)} aria-label="Open photo" className="w-20 h-20 shrink-0 rounded-2xl overflow-hidden border border-border">
                            <img src={mediaUrl(bill.image)} alt="" className="w-full h-full object-cover" />
                        </button>
                    )}
                </div>

                <section className="space-y-2">
                    <h3 className="text-sm text-muted uppercase tracking-wider font-semibold ml-1">Who pays what</h3>
                    <ul className="rounded-2xl border border-border bg-surface divide-y divide-border">
                        {bill.splits.map(s => (
                            <li key={s.member} className="flex justify-between gap-3 px-4 py-3">
                                <span className="min-w-0 break-words">
                                    <span className="font-medium text-text">{nameOf(s.member)}</span>
                                    {s.days !== null && <span className="text-sm text-muted"> {s.days} {s.days === 1 ? 'day' : 'days'}</span>}
                                </span>
                                <span className="font-mono font-semibold text-text">{money(s.amount)}</span>
                            </li>
                        ))}
                    </ul>
                    <p className="text-xs text-muted ml-1">
                        {SPLIT_TEXT[bill.split_method]}{bill.is_custom_split ? ', just for this bill' : ' (group rule)'}
                        {bill.period_start && ` • by days, ${shortDate(bill.period_start)} to ${shortDate(bill.period_end)}`}
                    </p>
                </section>

                <section className="space-y-2">
                    <div className="flex items-center justify-between gap-3 ml-1">
                        <h3 className="text-sm text-muted uppercase tracking-wider font-semibold">Refunds</h3>
                        {refundable > 0 && (
                            <button onClick={() => setIsRefunding(true)} className="px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-bold flex items-center gap-2"><RotateCcw size={14} /> Add refund</button>
                        )}
                    </div>
                    {refunds.length === 0 && <p className="text-sm text-muted ml-1">No money back on this bill.</p>}
                    {refunds.length > 0 && (
                        <ul className="rounded-2xl border border-border bg-surface divide-y divide-border">
                            {refunds.map(r => (
                                <li key={r.id} className="flex items-center gap-3 px-4 py-2 min-h-12">
                                    <span className="flex-1 min-w-0 text-sm text-text">To {nameOf(r.payer)} • {shortDate(r.date)}</span>
                                    <span className="font-mono font-semibold text-good">−{money(r.total)}</span>
                                    {canChange(r) && <button onClick={() => remove(r, 'Delete this refund?', 'Refund deleted')} aria-label="Delete refund" className="p-2 -mr-2 text-muted hover:text-danger"><Trash2 size={16} /></button>}
                                </li>
                            ))}
                        </ul>
                    )}
                    {refunded > 0 && <p className="text-sm text-muted ml-1">Real cost after refunds: <strong className="text-text">{money(refundable)}</strong></p>}
                </section>

                <Comments billId={bill.id} />
            </div>

            {isRefunding && (
                <Sheet title="Add refund" onClose={() => setIsRefunding(false)}>
                    <RefundForm bill={bill} max={refundable} onDone={() => setIsRefunding(false)} />
                </Sheet>
            )}
            {isZoomed && <ImageViewer src={mediaUrl(bill.image)} title={bill.description || 'Expense'} subtitle={money(bill.total)} onClose={() => setIsZoomed(false)} />}
        </div>
    );
};

export default BillDetails;
