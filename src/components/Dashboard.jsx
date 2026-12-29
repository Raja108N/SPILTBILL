import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, ChevronLeft, ChevronRight, Clock, Home, LogOut, Plus, RefreshCw, Settings as SettingsIcon, Users, Wallet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ALL_TIME, currentMonth, isCurrentOrLater, money, periodLabel, shiftMonth } from '../lib/format';
import { clearLink, readLink } from '../lib/link';
import { paidByMember, sum } from '../lib/spending';
import { useAppStore } from '../store/AppStore';
import AddReceipt from './AddReceipt';
import BillDetails from './BillDetails';
import Budgets from './Budgets';
import History from './History';
import MemberGallery from './MemberGallery';
import Members from './Members';
import Settings from './Settings';
import Settle from './Settle';
import SpendingChart from './SpendingChart';

const TABS = [
    ['home', 'Home', Home],
    ['history', 'History', Clock],
    ['members', 'Members', Users],
    ['settings', 'Settings', SettingsIcon],
];

const MonthSelector = () => {
    const { filterDate, actions } = useAppStore();
    const isAllTime = !filterDate.month;
    const isNextDisabled = isAllTime || isCurrentOrLater(filterDate);

    return (
        <div className="flex items-center gap-1 bg-surface border border-border rounded-full p-0.5">
            <button onClick={() => actions.setFilterDate(shiftMonth(isAllTime ? currentMonth() : filterDate, isAllTime ? 0 : -1))} aria-label="Previous month" className="p-2 hover:bg-primary/10 hover:text-primary rounded-full transition-colors"><ChevronLeft size={16} /></button>
            <span className="text-xs font-bold text-text uppercase tracking-wider min-w-[70px] text-center" aria-live="polite">{periodLabel(filterDate, 'short')}</span>
            <button onClick={() => actions.setFilterDate(shiftMonth(filterDate, 1))} disabled={isNextDisabled} aria-label="Next month" className="p-2 rounded-full transition-colors hover:bg-primary/10 hover:text-primary disabled:opacity-30 disabled:pointer-events-none"><ChevronRight size={16} /></button>
            <button onClick={() => actions.setFilterDate(isAllTime ? currentMonth() : ALL_TIME)} aria-pressed={isAllTime} className={`text-xs font-bold px-3 py-2 rounded-full transition-colors ${isAllTime ? 'bg-primary text-on-primary' : 'text-muted hover:bg-surface-hover'}`}>All</button>
        </div>
    );
};

const Header = ({ view, setView }) => {
    const { group, currentUser, isLoading, actions } = useAppStore();

    return (
        <header className="flex-none pt-4 pb-3 px-4 md:px-6 relative z-30 bg-surface/80 backdrop-blur-xl border-b border-border md:border md:rounded-3xl md:mt-4">
            <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-sm text-muted truncate">Hi, <span className="text-text font-bold">{currentUser.name.split(' ')[0]}</span></p>
                        <h1 className="text-xl font-black text-text tracking-tight truncate">{group.name}</h1>
                    </div>
                    <div className="flex items-center gap-0.5 bg-surface p-1 rounded-full border border-border shadow-sm shrink-0">
                        <button onClick={actions.refresh} aria-label="Refresh" title="Refresh" className="p-2 text-muted hover:text-primary rounded-full"><RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} /></button>
                        <button onClick={actions.logout} aria-label="Log out" title="Log out" className="p-2 text-muted hover:text-danger rounded-full"><LogOut size={18} /></button>
                    </div>
                </div>
                <div className="flex items-center justify-between gap-3">
                    {view === 'settings' ? <span /> : <MonthSelector />}
                    <nav className="hidden md:flex gap-1" aria-label="Main">
                        {TABS.map(([id, label, Icon]) => (
                            <button key={id} onClick={() => setView(id)} aria-current={view === id ? 'page' : undefined} className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold transition-colors ${view === id ? 'bg-primary/10 text-primary' : 'text-muted hover:text-text'}`}>
                                <Icon size={18} /> {label}
                            </button>
                        ))}
                    </nav>
                </div>
            </div>
        </header>
    );
};

const BalancesList = () => {
    const { group, balances } = useAppStore();
    return (
        <div className="space-y-3">
            {group.members.map(member => {
                const net = balances[member.id] || 0;
                const tone = net > 0 ? 'bg-success/10 text-good' : net < 0 ? 'bg-danger/10 text-bad' : 'bg-surface-hover text-muted';
                return (
                    <div key={member.id} className="p-4 rounded-3xl bg-surface border border-border flex items-center justify-between gap-3 shadow-sm">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-sm font-bold ${tone}`}>
                                {member.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                                <span className="block font-medium text-lg leading-tight text-text truncate">{member.name}</span>
                                <span className="text-xs text-muted">{net > 0 ? 'is owed' : net < 0 ? 'owes' : 'settled'}</span>
                            </div>
                        </div>
                        <div className={`flex items-center gap-1 font-mono font-bold text-lg bg-transparent ${tone.split(' ')[1]}`}>
                            {net > 0 && <ArrowUpRight size={18} />}
                            {net < 0 && <ArrowDownLeft size={18} />}
                            <span>{net === 0 ? '-' : money(net)}</span>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

const HomeView = ({ spent, setView }) => {
    const { group, payments, availableMonths, filterDate, pinIsGroupPin, isAdmin, actions } = useAppStore();
    const toConfirm = payments.filter(p => p.can_confirm).length;
    const totalSpent = sum(spent);
    // Without this, last month's debts would drop out of sight on the 1st.
    const unsettled = availableMonths.filter(m => !m.settled && (m.month !== filterDate.month || m.year !== filterDate.year));

    return (
        <div className="py-4 space-y-4">
            {isAdmin && pinIsGroupPin && (
                <button onClick={() => setView('settings')} className="w-full text-left p-4 rounded-2xl bg-warn-bg border border-warn-border text-warn text-sm flex gap-3 items-center">
                    <AlertTriangle size={20} className="shrink-0" />
                    <span>Your PIN is the same as the group PIN, so anyone you invite could log in as you. <strong>Change it in Settings.</strong></span>
                </button>
            )}
            {toConfirm > 0 && (
                <button onClick={() => setView('settle')} className="w-full text-left p-4 rounded-2xl bg-primary/10 border border-primary/20 text-primary text-sm font-bold flex gap-3 items-center">
                    <Banknote size={20} className="shrink-0" />
                    <span className="flex-1">{toConfirm} {toConfirm === 1 ? 'payment' : 'payments'} waiting for you to confirm</span>
                    <ChevronRight size={18} className="shrink-0" />
                </button>
            )}
            {unsettled.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-muted font-medium">{filterDate.month ? 'Also unsettled:' : 'Unsettled:'}</span>
                    {unsettled.map(({ month, year }) => (
                        <button key={`${year}-${month}`} onClick={() => actions.setFilterDate({ month, year })} className="px-3 py-1.5 rounded-full bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20">
                            {periodLabel({ month, year }, 'short')}
                        </button>
                    ))}
                </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
                <div className="lg:col-span-5 space-y-4 lg:space-y-6">
                    <div className="glass-panel p-5 flex flex-col gap-5">
                        <div className="flex items-center justify-between">
                            <h2 className="text-lg font-semibold text-text">Balances</h2>
                            <button onClick={() => setView('settle')} className="text-xs font-bold bg-surface hover:bg-surface-hover text-text px-4 py-2 rounded-full border border-border transition-all flex items-center gap-2 shadow-sm">
                                <Banknote size={14} className="text-primary" /> Settle Up
                                {toConfirm > 0 && <span className="min-w-5 h-5 px-1.5 rounded-full bg-primary text-on-primary text-[11px] flex items-center justify-center" aria-label={`${toConfirm} to confirm`}>{toConfirm}</span>}
                            </button>
                        </div>
                        <BalancesList />
                    </div>
                    <Budgets />
                </div>

                <div className="lg:col-span-7 space-y-4 lg:space-y-6">
                    <div className="glass-panel p-5">
                        <div className="flex items-center gap-2 mb-5">
                            <div className="p-2 bg-accent/10 rounded-xl text-accent"><Wallet size={20} /></div>
                            <h2 className="text-lg font-semibold text-text">Spending Summary</h2>
                            <span className="ml-auto font-mono font-bold text-text">{money(totalSpent)}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {group.members.map(member => (
                                <div key={member.id} className="p-4 rounded-3xl bg-surface border border-border flex flex-col gap-1 shadow-sm">
                                    <span className="text-muted text-sm font-medium truncate">{member.name}</span>
                                    <span className="text-2xl font-mono text-text">{spent[member.id] < 0 && '−'}{money(spent[member.id])}</span>
                                    <div className="w-full bg-surface-hover h-2 rounded-full mt-2 overflow-hidden">
                                        <div className="bg-gradient-to-r from-accent to-primary h-full rounded-full" style={{ width: `${totalSpent > 0 ? Math.min(100, Math.max(0, (spent[member.id] / totalSpent) * 100)) : 0}%` }}></div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                    <SpendingChart />
                </div>
            </div>
        </div>
    );
};

const Dashboard = () => {
    const { group, filterDate, actions } = useAppStore();
    const [view, setView] = useState('home'); // a tab, or: add-receipt, settle, member-gallery
    const [selectedMemberId, setSelectedMemberId] = useState(null);
    const [editing, setEditing] = useState(null); // a bill

    const [openBillId, setOpenBillId] = useState(null);

    // What each member paid out in the chosen period, not counting settlements.
    const spent = useMemo(() => paidByMember(group.members, group.receipts, filterDate), [group, filterDate]);

    // Tapped notifications and links arrive as #settle or #bill=<id>.
    const { notify, refresh } = actions;
    useEffect(() => {
        const follow = () => {
            const link = readLink();
            if (!link) return;
            clearLink();
            if (link.to === 'invite') {
                notify('You are already in a group. Log out, then open the invite link again.', 'error');
                return;
            }
            setEditing(null);
            setOpenBillId(link.to === 'bill' ? link.value : null);
            if (link.to === 'settle') setView('settle');
            refresh();
        };
        follow();
        window.addEventListener('hashchange', follow);
        return () => window.removeEventListener('hashchange', follow);
    }, [notify, refresh]);

    // Shown over the current screen, so going back finds it as it was.
    let overlay = null;
    if (editing) overlay = <AddReceipt initialData={editing} onBack={() => setEditing(null)} />;
    else if (openBillId) overlay = <BillDetails key={openBillId} billId={openBillId} onBack={() => setOpenBillId(null)} onEdit={setEditing} />;

    const withOverlay = (screen) => (
        <>
            <div inert={overlay ? '' : undefined}>{screen}</div>
            {overlay && <div className="fixed inset-0 z-50 bg-bg overflow-y-auto">{overlay}</div>}
        </>
    );

    if (view === 'add-receipt') return withOverlay(<AddReceipt onBack={() => setView('home')} />);
    if (view === 'settle') return withOverlay(<Settle onBack={() => setView('home')} />);
    if (view === 'member-gallery') return withOverlay(<MemberGallery memberId={selectedMemberId} onBack={() => setView('members')} onOpen={setOpenBillId} />);

    const mobileTab = ([id, label, Icon]) => (
        <button key={id} onClick={() => setView(id)} aria-current={view === id ? 'page' : undefined} className={`flex flex-col items-center gap-1 w-16 pt-1 ${view === id ? 'text-primary font-bold' : 'text-muted'}`}>
            <Icon size={24} strokeWidth={view === id ? 2.5 : 2} />
            <span className="text-[11px]">{label}</span>
        </button>
    );

    return withOverlay(
        <div className="h-[100dvh] flex flex-col max-w-[1200px] mx-auto w-full overflow-hidden md:px-6">
            <Header view={view} setView={setView} />

            <div className="flex-1 overflow-y-auto pb-32 px-4 md:px-0 custom-scrollbar">
                {view === 'home' && <HomeView spent={spent} setView={setView} />}
                {view === 'history' && <History onOpen={setOpenBillId} />}
                {view === 'members' && <Members spent={spent} onSelect={(id) => { setSelectedMemberId(id); setView('member-gallery'); }} />}
                {view === 'settings' && <Settings />}
            </div>

            {view !== 'settings' && (
                <div className="hidden md:block fixed bottom-8 right-8 z-50">
                    <button onClick={() => setView('add-receipt')} className="h-16 px-8 rounded-full bg-primary text-on-primary font-extrabold shadow-glow flex items-center gap-3 hover:scale-105 transition-transform text-lg">
                        <Plus size={24} /> Add Expense
                    </button>
                </div>
            )}

            <nav aria-label="Main" className="md:hidden fixed bottom-0 inset-x-0 glass-panel-heavy rounded-t-[32px] px-3 pt-3 pb-[max(env(safe-area-inset-bottom),14px)] z-40 flex justify-between items-start">
                {TABS.slice(0, 2).map(mobileTab)}
                <button onClick={() => setView('add-receipt')} aria-label="Add expense" className="w-[68px] h-[68px] -mt-9 shrink-0 rounded-full bg-primary text-on-primary shadow-glow-accent flex items-center justify-center transition-transform active:scale-95 border-[6px] border-bg">
                    <Plus size={30} strokeWidth={3} />
                </button>
                {TABS.slice(2).map(mobileTab)}
            </nav>
        </div>
    );
};

export default Dashboard;
