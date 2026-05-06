import { Search, Clock, FileText, ArrowUpDown, Receipt } from 'lucide-react';
import { useState, useEffect } from 'react';
import { useAppStore } from '../store/AppStore';

const History = ({ onEdit }) => {
    const { state, currentProfile, actions, currentMemberId } = useAppStore();
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState('-date'); // -date, date, -amount, amount

    useEffect(() => {
        const timeoutId = setTimeout(() => {
            actions.fetchHistory(state.filterDate.month, state.filterDate.year, sort, search);
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [search, sort, state.filterDate]);

    const receipts = state.historyReceipts || [];

    const dateLabel = state.filterDate.month 
        ? new Date(state.filterDate.year, state.filterDate.month - 1).toLocaleString('default', { month: 'long', year: 'numeric' })
        : 'All Time';

    const getMemberName = (id) => currentProfile.members.find(m => m.id === id)?.name || 'Unknown';

    // Group receipts by date
    const groupedReceipts = receipts.reduce((acc, receipt) => {
        const d = receipt.date;
        if (!acc[d]) acc[d] = [];
        acc[d].push(receipt);
        return acc;
    }, {});

    const sortedDates = Object.keys(groupedReceipts).sort((a, b) => {
        if (sort === 'date' || sort === 'amount') return new Date(a) - new Date(b);
        return new Date(b) - new Date(a);
    });

    const isOwnReceipt = (receipt) => currentMemberId === (receipt.payer_id || receipt.payer);

    return (
        <div className="flex flex-col h-full animate-fade-in relative pb-4">
            <div className="flex items-center justify-between p-4 md:p-6 mb-2">
                <div className="text-left">
                    <h2 className="text-2xl font-bold text-gradient">History</h2>
                    <p className="text-muted text-sm uppercase tracking-wider font-semibold">{dateLabel}</p>
                </div>
            </div>

            {/* Search and Sort */}
            <div className="px-4 md:px-6 mb-4 flex flex-col gap-3">
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={18} />
                    <input 
                        type="text" 
                        placeholder="Search expenses..." 
                        className="input-field py-3 pl-10 bg-surface shadow-sm border border-border"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    <button onClick={() => setSort('-date')} className={`whitespace-nowrap px-4 py-2 rounded-full text-xs font-bold transition-colors border ${sort === '-date' ? 'bg-primary text-white border-primary shadow-sm' : 'bg-surface text-muted border-border hover:bg-surface-hover'}`}>Newest</button>
                    <button onClick={() => setSort('date')} className={`whitespace-nowrap px-4 py-2 rounded-full text-xs font-bold transition-colors border ${sort === 'date' ? 'bg-primary text-white border-primary shadow-sm' : 'bg-surface text-muted border-border hover:bg-surface-hover'}`}>Oldest</button>
                    <button onClick={() => setSort('-amount')} className={`whitespace-nowrap px-4 py-2 rounded-full text-xs font-bold transition-colors border ${sort === '-amount' ? 'bg-primary text-white border-primary shadow-sm' : 'bg-surface text-muted border-border hover:bg-surface-hover'}`}>Highest £</button>
                    <button onClick={() => setSort('amount')} className={`whitespace-nowrap px-4 py-2 rounded-full text-xs font-bold transition-colors border ${sort === 'amount' ? 'bg-primary text-white border-primary shadow-sm' : 'bg-surface text-muted border-border hover:bg-surface-hover'}`}>Lowest £</button>
                </div>
            </div>

            {/* Timeline */}
            <div className="flex-1 overflow-y-auto px-4 md:px-6 custom-scrollbar pb-32 md:pb-0">
                {receipts.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-48 text-muted opacity-60">
                        <Receipt size={48} className="mb-4 text-border" />
                        <p>No expenses found.</p>
                    </div>
                ) : (
                    <div className="space-y-6">
                        {sortedDates.map(dateStr => {
                            const dateObj = new Date(dateStr);
                            const isToday = new Date().toISOString().split('T')[0] === dateStr;
                            const displayDate = isToday ? 'Today' : dateObj.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

                            return (
                                <div key={dateStr} className="space-y-3">
                                    <h3 className="text-sm font-bold text-muted/80 uppercase tracking-widest sticky top-0 bg-bg/90 backdrop-blur-sm py-2 z-10">{displayDate}</h3>
                                    <div className="space-y-3">
                                        {groupedReceipts[dateStr].map(receipt => (
                                            <div 
                                                key={receipt.id} 
                                                className={`glass-panel p-4 flex gap-4 items-center group transition-colors cursor-pointer ${isOwnReceipt(receipt) ? 'hover:border-primary/50 hover:shadow-md' : ''}`}
                                                onClick={() => isOwnReceipt(receipt) ? onEdit(receipt) : null}
                                            >
                                                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                                                    {receipt.image ? (
                                                        <img src={receipt.image?.replace(/^(?:https?:)?\/\/[^/]+/, '')} alt="" className="w-full h-full object-cover rounded-xl" />
                                                    ) : (
                                                        <FileText size={20} className="text-primary" />
                                                    )}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <h4 className="font-bold text-text truncate">{receipt.description || 'Expense'}</h4>
                                                        <span className="font-mono font-bold text-text whitespace-nowrap">£{parseFloat(receipt.total).toFixed(2)}</span>
                                                    </div>
                                                    <div className="flex items-center justify-between mt-1">
                                                        <span className="text-xs text-muted truncate">Paid by <span className="font-semibold">{getMemberName(receipt.payer || receipt.payer_id)}</span></span>
                                                        <span className="text-xs text-muted/60 flex items-center gap-1"><Clock size={10} /> {new Date(receipt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
};

export default History;
