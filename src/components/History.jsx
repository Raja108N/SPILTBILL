import { ArrowRightLeft, FileText, MessageCircle, Paperclip, Receipt, RotateCcw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage, mediaUrl } from '../lib/api';
import { methodLabel, money, parseISODate, periodLabel, todayISO } from '../lib/format';
import { waysSplit } from '../lib/splits';
import { useAppStore } from '../store/AppStore';
import ActivityList from './ActivityList';
import PaymentCard from './PaymentCard';
import { Sheet, Tabs } from './ui';

const SORTS = [
    ['-date', 'Newest'],
    ['date', 'Oldest'],
    ['-amount', 'Highest £'],
    ['amount', 'Lowest £'],
];

const formatDate = (iso) => (iso === todayISO()
    ? 'Today'
    : parseISODate(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));

const History = ({ onOpen }) => {
    const { group, payments, filterDate, actions } = useAppStore();
    const { fetchHistory, notify } = actions;
    const [tab, setTab] = useState('bills');
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState('-date');
    const [receipts, setReceipts] = useState(null); // null until the first load
    const [openPaymentId, setOpenPaymentId] = useState(null);
    const openPayment = payments.find(p => p.id === openPaymentId);

    // `group` is a dependency so the list reloads whenever an expense changes.
    useEffect(() => {
        let isCurrent = true;
        const id = setTimeout(async () => {
            try {
                const params = { sort, search, ...(filterDate.month ? filterDate : {}) };
                const data = await fetchHistory(params);
                if (isCurrent) setReceipts(data);
            } catch (e) {
                if (isCurrent && e.response?.status !== 401) notify(errorMessage(e), 'error');
            }
        }, search ? 300 : 0);
        return () => { isCurrent = false; clearTimeout(id); };
    }, [search, sort, filterDate, group, fetchHistory, notify]);

    const getMemberName = (id) => group.members.find(m => m.id === id)?.name || 'Unknown';

    // Date headings only make sense when sorted by date; by amount they would undo the sort.
    const isByDate = sort.endsWith('date');
    const sections = [];
    (receipts || []).forEach(receipt => {
        const heading = isByDate ? receipt.date : 'all';
        const last = sections[sections.length - 1];
        if (last?.heading === heading) last.receipts.push(receipt);
        else sections.push({ heading, receipts: [receipt] });
    });

    const renderReceipt = (receipt) => {
        const payment = receipt.is_settlement && payments.find(p => p.id === receipt.payment);
        return (
            <div key={receipt.id} className="glass-panel flex items-center">
                <button
                    className="flex-1 min-w-0 p-4 flex gap-4 items-center text-left rounded-[inherit] hover:bg-primary/5 transition-colors"
                    onClick={() => (receipt.is_settlement ? setOpenPaymentId(payment?.id) : onOpen(receipt.id))}
                >
                    <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 text-primary">
                        {receipt.image
                            ? <img src={mediaUrl(receipt.image)} alt="" loading="lazy" className="w-full h-full object-cover rounded-xl" />
                            : receipt.is_settlement ? <ArrowRightLeft size={20} /> : receipt.refund_of ? <RotateCcw size={20} /> : <FileText size={20} />}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                            <h4 className="font-bold text-text truncate">{receipt.description || 'Expense'}</h4>
                            <span className={`font-mono font-bold whitespace-nowrap ${receipt.refund_of ? 'text-good' : 'text-text'}`}>{receipt.refund_of && '−'}{money(receipt.total)}</span>
                        </div>
                        <p className="text-xs text-muted truncate mt-1">
                            {receipt.is_settlement
                                ? <>{getMemberName(receipt.payer)} paid {getMemberName(receipt.splits[0]?.member)}{payment && ` • ${methodLabel(payment.method)}`}{payment?.image && <Paperclip size={12} aria-label="Has a screenshot" className="inline ml-1.5" />}</>
                                : receipt.refund_of
                                    ? <>Money back to <span className="font-semibold">{getMemberName(receipt.payer)}</span></>
                                    : <>Paid by <span className="font-semibold">{getMemberName(receipt.payer)}</span> • split {waysSplit(receipt)}{receipt.is_custom_split && ' • Custom split'}{receipt.comment_count > 0 && <> • <MessageCircle size={12} aria-label="Comments" className="inline" /> {receipt.comment_count}</>}</>}
                            {!isByDate && <> • {formatDate(receipt.date)}</>}
                        </p>
                    </div>
                </button>
            </div>
        );
    };

    const bills = (
        <>
            <div className="mb-4 flex flex-col gap-3">
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted z-10" size={18} />
                    <input
                        type="search"
                        aria-label="Search expenses"
                        placeholder="Search description or person..."
                        className="input-field py-3 pl-10 bg-surface shadow-sm border-border"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {SORTS.map(([value, label]) => (
                        <button key={value} onClick={() => setSort(value)} aria-pressed={sort === value} className={`whitespace-nowrap px-4 py-2 rounded-full text-xs font-bold transition-colors border ${sort === value ? 'bg-primary text-on-primary border-primary shadow-sm' : 'bg-surface text-muted border-border hover:bg-surface-hover'}`}>{label}</button>
                    ))}
                </div>
            </div>

            {receipts?.length === 0 && (
                <div className="flex flex-col items-center justify-center h-48 text-muted">
                    <Receipt size={48} className="mb-4 opacity-40" />
                    <p>{search ? 'Nothing matches your search.' : `No expenses for ${periodLabel(filterDate).toLowerCase() === 'all time' ? 'this group yet' : periodLabel(filterDate)}.`}</p>
                </div>
            )}
            {openPayment && (
                <Sheet title="Payment" onClose={() => setOpenPaymentId(null)}><PaymentCard payment={openPayment} /></Sheet>
            )}
            <div className="space-y-6">
                {sections.map(section => (
                    <div key={section.heading} className="space-y-3">
                        {isByDate && <h3 className="text-sm font-bold text-muted uppercase tracking-widest">{formatDate(section.heading)}</h3>}
                        {section.receipts.map(renderReceipt)}
                    </div>
                ))}
            </div>
        </>
    );

    return (
        <div className="animate-fade-in py-4">
            <div className="mb-4">
                <h2 className="text-2xl font-bold text-gradient">History</h2>
                <p className="text-muted text-sm uppercase tracking-wider font-semibold">{tab === 'bills' ? periodLabel(filterDate) : 'Everything that changed'}</p>
            </div>

            <div className="mb-4"><Tabs label="What to show" options={[['bills', 'Bills'], ['activity', 'Activity']]} value={tab} onChange={setTab} /></div>
            {tab === 'activity' ? <ActivityList /> : bills}
        </div>
    );
};

export default History;
