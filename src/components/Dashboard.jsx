import { ArrowDownLeft, ArrowUpRight, Banknote, Check, ChevronLeft, ChevronRight, Copy, Edit2, Home, LogOut, Plus, RefreshCw, Users, Wallet, X, Clock } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../store/AppStore';
import AddReceipt from './AddReceipt';
import MemberGallery from './MemberGallery';
import Settle from './Settle';
import History from './History';

const Dashboard = () => {
    const { state, currentProfile, dispatch, actions } = useAppStore();
    const [view, setView] = useState('dashboard'); // dashboard, add-receipt, settle, members, member-gallery
    const [selectedMemberForGallery, setSelectedMemberForGallery] = useState(null);
    const [newMemberName, setNewMemberName] = useState('');
    const [isEditingId, setIsEditingId] = useState(false);
    const [newPublicId, setNewPublicId] = useState('');
    const [editError, setEditError] = useState('');
    const [copied, setCopied] = useState(false);

    const handleUpdateId = async () => {
        if (newPublicId && newPublicId !== currentProfile.public_id) {
            const success = await actions.updateGroupId(newPublicId);
            if (success) {
                setIsEditingId(false);
                setEditError('');
            } else {
                setEditError('Failed to update ID (might be taken)');
            }
        } else {
            setIsEditingId(false);
        }
    };

    const copyToClipboard = () => {
        navigator.clipboard.writeText(currentProfile.postcode);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    useEffect(() => {
        if (currentProfile?.id) {
            actions.refreshProfile();
            actions.fetchAvailableMonths();
        }
    }, [currentProfile?.id]);

    const nets = state.balances || {};
    const settlements = state.settlements || [];
    const filterDate = state.filterDate;

    const memberTotals = useMemo(() => {
        if (!currentProfile) return {};
        const totals = {};
        currentProfile.members.forEach(m => totals[m.id] = 0);

        currentProfile.receipts.forEach(r => {
            // Apply Date Filter
            if (filterDate?.month && filterDate?.year) {
                const d = new Date(r.created_at);
                if (d.getMonth() + 1 !== filterDate.month || d.getFullYear() !== filterDate.year) {
                    return;
                }
            }

            const payerId = r.payer_id || r.payer;
            if (totals[payerId] !== undefined) {
                totals[payerId] += parseFloat(r.total);
            }
        });
        return totals;
    }, [currentProfile, filterDate]); // Re-calc when filter changes

    const handleAddMember = (e) => {
        e.preventDefault();
        if (newMemberName.trim()) {
            actions.addMember(newMemberName);
            setNewMemberName('');
            // stay on members view
        }
    };

    // --- Sub-Components/Views ---


    const Header = () => {
        const currentUser = currentProfile.members.find(m => m.id === state.currentMemberId);

        const handlePrevMonth = () => {
            let m = filterDate.month || new Date().getMonth() + 1;
            let y = filterDate.year || new Date().getFullYear();
            m -= 1;
            if (m < 1) { m = 12; y -= 1; }
            actions.setFilterDate(m, y);
        };

        const handleNextMonth = () => {
            let m = filterDate.month || new Date().getMonth() + 1;
            let y = filterDate.year || new Date().getFullYear();
            m += 1;
            if (m > 12) { m = 1; y += 1; }
            
            // Prevent going into future months
            const now = new Date();
            if (y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth() + 1)) {
                return;
            }
            
            actions.setFilterDate(m, y);
        };

        const toggleAllTime = () => {
            if (filterDate.month) {
                actions.setFilterDate(null, null);
            } else {
                actions.setFilterDate(new Date().getMonth() + 1, new Date().getFullYear());
            }
        };

        const dateLabel = filterDate.month 
            ? new Date(filterDate.year, filterDate.month - 1).toLocaleString('default', { month: 'short', year: 'numeric' })
            : 'ALL TIME';
            
        // Check if next month is in the future
        const isNextDisabled = () => {
            if (!filterDate.month) return true;
            const now = new Date();
            return filterDate.year > now.getFullYear() || (filterDate.year === now.getFullYear() && filterDate.month >= now.getMonth() + 1);
        };

        const hasData = state.availableMonths?.some(m => m.month === filterDate.month && m.year === filterDate.year);

        return (
            <header className="flex-none pt-4 pb-2 px-6 relative z-30 bg-surface-glass/95 backdrop-blur-xl border-b border-white/20 shadow-[0_4px_20px_rgba(0,0,0,0.02)] transition-all duration-300">
                <div className="flex flex-col gap-3">
                    {/* Top Row: Greeting, Date & ID */}
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 ml-1">
                            <span className="text-sm font-medium text-muted">Hi, <span className="text-text font-bold text-base">{currentUser?.name?.split(' ')[0]}</span></span>
                            <div className="w-1 h-1 rounded-full bg-border"></div>

                            {/* Month Selector */}
                            <div className="flex flex-col items-center">
                                <div className="flex items-center gap-1 bg-surface border border-border rounded-full p-0.5 px-1 relative">
                                    <button onClick={handlePrevMonth} className="p-1 hover:bg-primary/10 hover:text-primary rounded-full transition-colors"><ChevronLeft size={12} /></button>
                                    <button onDoubleClick={toggleAllTime} className="text-[10px] font-bold text-text uppercase tracking-wider min-w-[60px] text-center px-2 py-1 rounded-full hover:bg-surface-hover transition-colors" title="Double tap for All Time">
                                        {dateLabel}
                                    </button>
                                    <button onClick={handleNextMonth} disabled={isNextDisabled()} className={`p-1 rounded-full transition-colors ${isNextDisabled() ? 'text-muted/30 cursor-not-allowed' : 'hover:bg-primary/10 hover:text-primary'}`}><ChevronRight size={12} /></button>
                                </div>
                                {hasData && filterDate.month && <div className="w-1 h-1 rounded-full bg-primary mt-0.5"></div>}
                            </div>
                        </div>

                        {/* Postcode Badge - Top Right */}
                        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/40 border border-white/20 hover:bg-white/60 transition-all cursor-pointer group/id" onClick={copyToClipboard}>
                            <span className="text-[9px] uppercase font-bold text-muted/60 leading-none">POSTCODE</span>
                            <span className="font-mono text-xs text-text font-bold tracking-wider">{currentProfile.postcode}</span>
                            {copied ? <Check size={10} className="text-success" /> : <Copy size={10} className="text-muted opacity-0 group-hover/id:opacity-100 transition-opacity" />}
                        </div>
                    </div>

                    {/* Bottom Row: Group Title & Actions */}
                    <div className="flex items-center justify-between gap-3">
                        {/* Group Name Pill */}
                        <div className="flex-1 min-w-0">
                            <div className="relative bg-gradient-to-br from-white to-white/90 border border-white shadow-[0_2px_12px_rgba(0,0,0,0.04)] px-4 py-2 rounded-2xl flex items-center gap-3 group transition-all hover:shadow-md w-full sm:w-auto overflow-hidden">
                                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-primary/10 to-accent/10 flex items-center justify-center text-primary shrink-0">
                                    <Home size={16} strokeWidth={2.5} />
                                </div>
                                <h1 className="text-lg font-black text-gray-900 tracking-tight leading-none truncate">{currentProfile.name}</h1>
                            </div>
                        </div>

                        {/* Actions Pill */}
                        <div>
                            <div className="flex items-center gap-0.5 bg-white/50 p-1 rounded-full border border-white/30 backdrop-blur-md shadow-sm">
                                <button onClick={actions.refreshProfile} className="p-2 text-muted/70 hover:text-primary hover:bg-white rounded-full transition-all"><RefreshCw size={16} strokeWidth={2} className={state.isLoading ? 'animate-spin' : ''} /></button>
                                <div className="w-px h-4 bg-muted/20 mx-0.5"></div>
                                <button onClick={actions.logout} className="p-2 text-muted/70 hover:text-danger hover:bg-white rounded-full transition-all"><LogOut size={16} strokeWidth={2} /></button>
                            </div>
                        </div>
                    </div>
                </div>
            </header>
        );
    };

    const BalancesList = () => (
        <div className="space-y-3">
            {currentProfile.members.map(member => {
                const net = nets[member.id] || 0;
                const isPositive = net > 0;
                const isNegative = net < 0;

                return (
                    <div key={member.id} className="p-4 rounded-3xl bg-surface border border-border flex items-center justify-between group md:hover:bg-surface-hover transition-colors shadow-sm">
                        <div className="flex items-center gap-3">
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shadow-inner ${isPositive ? 'bg-success/10 text-success' : isNegative ? 'bg-danger/10 text-danger' : 'bg-surface-hover border border-border text-muted'}`}>
                                {member.name.charAt(0).toUpperCase()}
                            </div>
                            <span className="font-medium text-lg text-text">{member.name}</span>
                        </div>
                        <div className={`flex items-center gap-1 font-mono font-bold text-lg ${isPositive ? 'text-success' : isNegative ? 'text-danger' : 'text-muted'}`}>
                            {isPositive && <ArrowUpRight size={18} />}
                            {isNegative && <ArrowDownLeft size={18} />}
                            <span>{net === 0 ? '-' : `£${Math.abs(net).toFixed(2)}`}</span>
                        </div>
                    </div>
                );
            })}
        </div>
    );

    const MembersView = () => (
        <div className="p-4 space-y-4 pb-32 animate-fade-in">
            <h2 className="text-xl font-bold mb-4 text-text">Group Members</h2>
            <form onSubmit={handleAddMember} className="p-4 rounded-3xl bg-surface border border-primary/20 flex gap-3 mb-6 shadow-glow">
                <input
                    type="text"
                    placeholder="Add new member..."
                    className="bg-transparent border-none outline-none text-text w-full placeholder-muted/50"
                    value={newMemberName}
                    onChange={e => setNewMemberName(e.target.value)}
                />
                <button type="submit" className="bg-primary text-white rounded-xl p-2 px-4 font-bold text-sm shadow-md">Add</button>
            </form>

            <div className="space-y-3">
                {currentProfile.members.map(member => (
                    <div key={member.id} onClick={() => { setSelectedMemberForGallery(member.id); setView('member-gallery'); }} className="p-4 rounded-3xl bg-surface border border-border flex items-center justify-between active:scale-98 transition-transform shadow-sm">
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 rounded-full bg-surface-hover border border-border flex items-center justify-center text-lg font-bold text-primary">
                                {member.name.charAt(0).toUpperCase()}
                            </div>
                            <div>
                                <span className="block font-semibold text-lg text-text">{member.name}</span>
                                <span className="text-sm text-primary font-medium">Spent: £{(memberTotals[member.id] || 0).toFixed(2)}</span>
                            </div>
                        </div>
                        <ChevronRight size={20} className="text-muted" />
                    </div>
                ))}
            </div>
        </div>
    );

    const [editingReceipt, setEditingReceipt] = useState(null);

    // --- Main Rendering Logic ---

    // 1. Full Screen Views (Overlays)
    if (view === 'add-receipt') return <AddReceipt onBack={() => setView('dashboard')} />;
    if (view === 'edit-receipt') return <AddReceipt onBack={() => { setView('members'); setEditingReceipt(null); }} initialData={editingReceipt} />;

    if (view === 'settle') return (
        <Settle
            onBack={() => setView('dashboard')}
            settlements={settlements}
            filterDate={filterDate}
        />
    );
    if (view === 'member-gallery' && selectedMemberForGallery) return (
        <MemberGallery
            memberId={selectedMemberForGallery}
            currentProfile={currentProfile}
            filterDate={filterDate}
            onBack={() => setView('members')}
            onEdit={(receipt) => {
                setEditingReceipt(receipt);
                setView('edit-receipt');
            }}
        />
    );
    if (view === 'history') return (
        <History 
            onEdit={(receipt) => {
                setEditingReceipt(receipt);
                setView('edit-receipt');
            }}
        />
    );

    // 2. Dashboard View (with Bottom Nav integration on Mobile)
    return (
        <div className="h-[100dvh] flex flex-col animate-fade-in md:h-full md:p-6 max-w-[1200px] mx-auto w-full overflow-hidden md:overflow-visible">
            <Header />

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto pb-32 md:pb-0 px-4 md:px-0 custom-scrollbar scroll-smooth">

                {/* Mobile View Switcher within Content Area */}
                {view === 'members' ? (
                    <MembersView />
                ) : (
                    // Default Dashboard View
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-4 md:mt-0">

                        {/* Balances Section */}
                        <div className="lg:col-span-12 xl:col-span-5">
                            <div className="glass-panel p-5 flex flex-col gap-6">
                                <div className="flex items-center justify-between">
                                    <button
                                        onClick={() => setView('settle')}
                                        className="text-xs font-bold bg-surface hover:bg-surface-hover text-text px-4 py-2 rounded-full border border-border transition-all flex items-center gap-2 shadow-sm"
                                    >
                                        <Banknote size={14} className="text-primary" /> Settle Up
                                    </button>
                                </div>
                                <BalancesList />
                                <div className="md:hidden">
                                    {/* Mobile-only hint */}
                                    <p className="text-center text-xs text-muted">Tap 'Settle Up' to clear debts.</p>
                                </div>
                            </div>
                        </div>

                        {/* Recent Activity / Spending Summary */}
                        <div className="lg:col-span-12 xl:col-span-7">
                            <div className="glass-panel p-5 min-h-[300px]">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-accent/10 rounded-xl text-accent"><Wallet size={20} /></div>
                                    <h2 className="text-lg font-semibold text-text">Spending Summary</h2>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    {currentProfile.members.map(member => (
                                        <div key={member.id} className="p-4 rounded-3xl bg-surface border border-border flex flex-col gap-1 shadow-sm">
                                            <span className="text-muted text-sm font-medium">{member.name}</span>
                                            <span className="text-2xl font-mono text-text">£{(memberTotals[member.id] || 0).toFixed(2)}</span>
                                            <div className="w-full bg-surface-hover h-2 rounded-full mt-2 overflow-hidden">
                                                <div className="bg-gradient-to-r from-accent to-primary h-full rounded-full" style={{ width: `${Math.min(((memberTotals[member.id] || 0) / 1000) * 100, 100)}%` }}></div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Desktop FAB (Hidden on Mobile, replaced by Bottom Nav FAB) */}
            <div className="hidden md:block fixed bottom-8 right-8 z-50">
                <button
                    onClick={() => setView('add-receipt')}
                    className="h-16 px-8 rounded-full bg-primary text-white font-extrabold shadow-glow flex items-center gap-3 hover:scale-105 transition-transform text-lg"
                >
                    <Plus size={24} /> Add Expense
                </button>
            </div>

            {/* Mobile Bottom Navigation & FAB */}
            <div className="md:hidden fixed bottom-0 left-0 right-0 h-[90px] glass-panel-heavy rounded-t-[32px] rounded-b-none flex items-start justify-between px-6 pt-3 shadow-[0_-5px_30px_rgba(0,0,0,0.05)] z-40 border-t border-white/40 pb-[env(safe-area-inset-bottom,20px)]">
                <div className="flex justify-around w-full relative">
                    <button
                        onClick={() => setView('dashboard')}
                        className={`flex flex-col items-center justify-center gap-1 transition-all mt-1 w-16 ${view === 'dashboard' ? 'text-primary transform scale-105 font-bold' : 'text-muted hover:text-text'}`}
                    >
                        <Home size={26} className={view === 'dashboard' ? 'fill-primary/20 stroke-[2.5px]' : 'stroke-2'} />
                        <span className="text-[10px] font-medium">Home</span>
                    </button>

                    <button
                        onClick={() => setView('history')}
                        className={`flex flex-col items-center justify-center gap-1 transition-all mt-1 w-16 mr-8 ${view === 'history' ? 'text-primary transform scale-105 font-bold' : 'text-muted hover:text-text'}`}
                    >
                        <Clock size={26} className={view === 'history' ? 'fill-primary/20 stroke-[2.5px]' : 'stroke-2'} />
                        <span className="text-[10px] font-medium">History</span>
                    </button>

                    <div className="absolute left-1/2 -translate-x-1/2 -top-10">
                        <button
                            onClick={() => setView('add-receipt')}
                            className="w-[72px] h-[72px] p-4 rounded-full bg-primary text-white shadow-glow-accent flex items-center justify-center transition-transform active:scale-95 border-[6px] border-bg hover:shadow-glow hover:-translate-y-1"
                        >
                            <Plus size={32} strokeWidth={3} />
                        </button>
                    </div>

                    <button
                        onClick={() => setView('members')}
                        className={`flex flex-col items-center justify-center gap-1 transition-all mt-1 w-16 ml-8 ${view === 'members' ? 'text-primary transform scale-105 font-bold' : 'text-muted hover:text-text'}`}
                    >
                        <Users size={26} className={view === 'members' ? 'fill-primary/20 stroke-[2.5px]' : 'stroke-2'} />
                        <span className="text-[10px] font-medium">Members</span>
                    </button>
                </div>
            </div>

        </div>
    );
};

export default Dashboard;

