import { ArrowLeft, Receipt } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, mediaUrl } from '../lib/api';
import { inPeriod, money, moveText, periodLabel, shortDate } from '../lib/format';
import { paidByMember } from '../lib/spending';
import { waysSplit } from '../lib/splits';
import { useAppStore } from '../store/AppStore';
import MoveDates from './MoveDates';
import { Sheet } from './ui';

const MemberGallery = ({ memberId, onBack, onOpen }) => {
    const { actions, group, currentUser, isAdmin, filterDate } = useAppStore();
    const member = group.members.find(m => m.id === memberId);
    const [isSettingDates, setIsSettingDates] = useState(false);

    // Settlements are repayments, not spending, so they only show in History.
    const memberReceipts = group.receipts
        .filter(r => r.payer === memberId && !r.is_settlement && inPeriod(r.date, filterDate))
        .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));

    const totalSpent = paidByMember(group.members, group.receipts, filterDate)[memberId];
    const bills = memberReceipts.filter(r => !r.refund_of).length;

    const run = async (question, action, done) => {
        if (!window.confirm(question)) return;
        try {
            await action();
            actions.notify(done);
        } catch (e) {
            actions.notify(errorMessage(e), 'error');
        }
    };

    if (!member) return null;

    return (
        <div className="flex flex-col h-[100dvh] animate-fade-in relative w-full">
            {/* Header */}
            <div className="flex items-center justify-between p-4 md:p-6 mb-2">
                <button onClick={onBack} className="btn-secondary text-sm flex items-center gap-2 group px-4 py-3">
                    <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" /> Back
                </button>
                <div className="text-right">
                    <h2 className="text-2xl font-bold text-gradient">{member.name}</h2>
                    <p className="text-muted text-sm uppercase tracking-wider font-semibold">Total Spent • {periodLabel(filterDate)}</p>
                </div>
            </div>

            {/* Total Badge */}
            <div className="px-6 pb-6">
                <div className="glass-panel p-6 flex flex-col items-center justify-center relative overflow-hidden bg-surface shadow-sm">
                    <div className="absolute inset-0 bg-primary/10 blur-3xl rounded-full"></div>
                    <span className="text-5xl font-bold font-mono text-primary relative z-10">{totalSpent < 0 && '−'}{money(totalSpent)}</span>
                    <p className="text-sm text-muted mt-2 relative z-10">{bills} {bills === 1 ? 'expense' : 'expenses'} recorded</p>
                    {moveText(member) && <p className="text-sm text-muted relative z-10">{moveText(member)}</p>}
                </div>
                {isAdmin && (
                    <div className="flex flex-wrap justify-center gap-2 mt-3 text-xs font-bold">
                        <button className="px-4 py-2 rounded-full border border-border bg-surface hover:bg-surface-hover" onClick={() => setIsSettingDates(true)}>Moving in or out</button>
                        {member.id !== currentUser.id && (<>
                        <button className="px-4 py-2 rounded-full border border-border bg-surface hover:bg-surface-hover" onClick={() => run(
                            member.is_admin ? `Remove admin rights from ${member.name}?` : `Make ${member.name} an admin? They will be able to confirm payments, edit any expense and manage the group.`,
                            () => actions.setAdmin(member.id, !member.is_admin),
                            member.is_admin ? `${member.name} is no longer an admin` : `${member.name} is now an admin`
                        )}>{member.is_admin ? 'Remove admin' : 'Make admin'}</button>
                        {member.has_pin && (
                            <button className="px-4 py-2 rounded-full border border-border bg-surface hover:bg-surface-hover" onClick={() => run(
                                `Reset ${member.name}'s PIN? They will be logged out and can choose a new one using the group PIN.`,
                                () => actions.resetPin(member.id),
                                'PIN reset'
                            )}>Reset PIN</button>
                        )}
                        <button className="px-4 py-2 rounded-full border border-danger/30 text-bad bg-surface hover:bg-danger/10" onClick={() => run(
                            `Remove ${member.name} from the group?`,
                            async () => { await actions.removeMember(member.id); onBack(); },
                            `${member.name} removed`
                        )}>Remove</button>
                        </>)}
                    </div>
                )}
            </div>

            {/* Gallery Grid */}
            <div className="flex-1 overflow-y-auto px-6 pb-6 custom-scrollbar">
                {memberReceipts.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-48 text-muted opacity-60">
                        <Receipt size={48} className="mb-4" />
                        <p>No expenses found for {member.name}</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {memberReceipts.map(receipt => (
                            <button key={receipt.id} onClick={() => onOpen(receipt.id)} className="glass-panel group overflow-hidden text-left hover:border-primary/50 transition-all hover:shadow-md">
                                <div className="h-40 bg-surface-hover border-b border-border flex items-center justify-center overflow-hidden">
                                    {receipt.image
                                        ? <img src={mediaUrl(receipt.image)} alt="" loading="lazy" className="w-full h-full object-cover transition-transform group-hover:scale-105" />
                                        : <Receipt size={48} className="text-muted/30" />}
                                </div>
                                <div className="p-4 space-y-1">
                                    <div className="flex items-baseline justify-between gap-3">
                                        <h3 className="font-bold text-lg truncate text-text">{receipt.description || 'Expense'}</h3>
                                        <span className={`font-mono font-bold text-lg ${receipt.refund_of ? 'text-good' : 'text-text'}`}>{receipt.refund_of && '−'}{money(receipt.total)}</span>
                                    </div>
                                    <p className="text-xs text-muted">{shortDate(receipt.date)} • split {waysSplit(receipt)}{receipt.is_custom_split && ' • Custom split'}</p>
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {isSettingDates && (
                <Sheet title={`${member.name}: moving in or out`} onClose={() => setIsSettingDates(false)}><MoveDates member={member} onDone={() => setIsSettingDates(false)} /></Sheet>
            )}
        </div>
    );
};

export default MemberGallery;
