import { ArrowRight, MapPin, Plus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import splitBillIllustration from '../assets/split_bill_illustration.webp';
import { errorMessage } from '../lib/api';
import { clearLink, readLink } from '../lib/link';
import { useAppStore } from '../store/AppStore';
import { ErrorBox, Field, PinField } from './ui';

const Card = ({ title, subtitle, children }) => (
    <div className="flex items-center justify-center min-h-screen animate-fade-in p-4 w-full bg-bg">
        <div className="glass-panel p-6 w-full max-w-sm shadow-xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary to-accent"></div>
            <div className="mb-8 text-center">
                <h1 className="text-3xl font-extrabold mb-2 text-primary tracking-tight">{title}</h1>
                <p className="text-muted font-medium">{subtitle}</p>
            </div>
            {children}
        </div>
    </div>
);

const EMPTY_CREATE = { name: '', creator_name: '', postcode: '', pin: '', creator_pin: '' };
const EMPTY_LOGIN = { name: '', pin: '', group_pin: '' };

const Auth = () => {
    const { actions } = useAppStore();
    const [view, setView] = useState('home'); // home, create, search, group, member
    const [createData, setCreateData] = useState(EMPTY_CREATE);
    const [query, setQuery] = useState('');
    const [groups, setGroups] = useState([]);
    const [group, setGroup] = useState(null);
    const [memberId, setMemberId] = useState(''); // a member's id, or 'new'
    const [loginData, setLoginData] = useState(EMPTY_LOGIN);
    const [error, setError] = useState('');
    const [isBusy, setIsBusy] = useState(false);

    const [invite, setInvite] = useState(null); // the code from an invite link

    // Opened from an invite link: straight to choosing a name.
    const { lookupInvite } = actions;
    useEffect(() => {
        const follow = async () => {
            const link = readLink();
            if (link?.to !== 'invite') return;
            try {
                setGroup(await lookupInvite(link.value));
                setInvite(link.value);
                setMemberId('');
                setLoginData(EMPTY_LOGIN);
                setError('');
                setView('member');
            } catch (e) {
                clearLink();
                setError(errorMessage(e));
                setView('home');
            }
        };
        follow();
        window.addEventListener('hashchange', follow);
        return () => window.removeEventListener('hashchange', follow);
    }, [lookupInvite]);

    const leaveInvite = () => {
        clearLink();
        setInvite(null);
        goTo('home');
    };

    const goTo = (next) => {
        setError('');
        setView(next);
    };

    const submit = (action) => async (e) => {
        e.preventDefault();
        setError('');
        setIsBusy(true);
        try {
            await action();
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setIsBusy(false);
        }
    };

    const selectGroup = (selected) => {
        setGroup(selected);
        setMemberId('');
        setLoginData(EMPTY_LOGIN);
        goTo('member');
    };

    const handleSearch = submit(async () => {
        const found = await actions.lookupGroups(query.trim());
        setGroups(found);
        if (found.length === 0) setError('No groups found. Check the postcode or Group ID.');
        else if (found.length === 1) selectGroup(found[0]);
        else goTo('group');
    });

    const member = group?.members.find(m => m.id === memberId);
    const isNew = memberId === 'new';
    const isJoining = isNew || (member && !member.has_pin);
    const needsGroupPin = isJoining && !invite;

    const handleLogin = submit(async () => {
        await actions.joinGroup({
            group_id: group.id,
            pin: loginData.pin,
            ...(isNew ? { name: loginData.name } : { member_id: memberId }),
            ...(needsGroupPin && { group_pin: loginData.group_pin }),
            ...(isJoining && invite && { invite }),
        });
        clearLink();
    });

    const setCreate = (key) => (e) => setCreateData({ ...createData, [key]: e.target.value });

    const buttons = (label, onBack) => (
        <>
            <ErrorBox>{error}</ErrorBox>
            <div className="pt-2 flex flex-col gap-3">
                <button type="submit" disabled={isBusy} className="btn-primary w-full py-3.5">{isBusy ? 'Please wait...' : label}</button>
                <button type="button" onClick={onBack} className="btn-secondary w-full py-3.5">Back</button>
            </div>
        </>
    );

    if (view === 'create') {
        return (
            <Card title="Create Group" subtitle="Start a new shared expense group">
                <form onSubmit={submit(() => actions.createGroup(createData))} className="flex flex-col gap-5">
                    <Field label="Group Name" placeholder="e.g. Flat 302" maxLength={100} required value={createData.name} onChange={setCreate('name')} />
                    <Field label="Postcode" placeholder="e.g. SW1A 1AA" maxLength={20} required className="uppercase" value={createData.postcode} onChange={setCreate('postcode')} />
                    <PinField label="Group PIN" hint="Share this with people you want to join." required value={createData.pin} onChange={pin => setCreateData({ ...createData, pin })} />
                    <Field label="Your Name" placeholder="John Doe" maxLength={100} required value={createData.creator_name} onChange={setCreate('creator_name')} />
                    <PinField label="Your own PIN" hint="Only for you. Must differ from the group PIN." required value={createData.creator_pin} onChange={creator_pin => setCreateData({ ...createData, creator_pin })} />
                    {buttons('Create & Join', () => goTo('home'))}
                </form>
            </Card>
        );
    }

    if (view === 'search') {
        return (
            <Card title="Join Group" subtitle="Find your group">
                <form onSubmit={handleSearch} className="flex flex-col gap-5">
                    <Field label="Postcode or Group ID" placeholder="e.g. SW1A 1AA" required autoFocus value={query} onChange={e => setQuery(e.target.value)} />
                    {buttons('Search', () => goTo('home'))}
                </form>
            </Card>
        );
    }

    if (view === 'group') {
        return (
            <Card title="Join Group" subtitle="Select your group">
                <div className="space-y-2 max-h-[300px] overflow-y-auto">
                    {groups.map(g => (
                        <button key={g.id} onClick={() => selectGroup(g)} className="w-full text-left p-4 rounded-xl border-2 border-border hover:border-primary bg-surface hover:bg-primary/5 transition-all flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                                <Users size={18} className="text-primary" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="font-bold text-text truncate">{g.name}</p>
                                <p className="text-xs text-muted">{g.members.length} {g.members.length === 1 ? 'member' : 'members'}</p>
                            </div>
                            <ArrowRight size={16} className="text-muted shrink-0" />
                        </button>
                    ))}
                </div>
                <button onClick={() => goTo('search')} className="btn-secondary w-full py-3.5 mt-6">Back</button>
            </Card>
        );
    }

    if (view === 'member') {
        return (
            <Card title={invite ? 'You\'re invited' : 'Join Group'} subtitle={`Joining: ${group.name}`}>
                <form onSubmit={handleLogin} className="flex flex-col gap-5">
                    <div className="space-y-1.5">
                        <label htmlFor="member" className="block text-xs text-muted uppercase tracking-wider font-bold ml-1">Who are you?</label>
                        <select id="member" required className="input-field bg-surface cursor-pointer" value={memberId} onChange={e => { setMemberId(e.target.value); setLoginData(EMPTY_LOGIN); setError(''); }}>
                            <option value="" disabled>Select your name</option>
                            {group.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                            <option value="new">+ I&apos;m new here</option>
                        </select>
                    </div>
                    {isNew && <Field label="Your Name" placeholder="John Doe" maxLength={100} required value={loginData.name} onChange={e => setLoginData({ ...loginData, name: e.target.value })} />}
                    {needsGroupPin && <PinField label="Group PIN" hint="Ask your group admin for this." anyCharacter required value={loginData.group_pin} onChange={group_pin => setLoginData({ ...loginData, group_pin })} />}
                    {memberId && <PinField label={isJoining ? 'Choose your own PIN' : 'Your PIN'} anyCharacter={!isJoining} required value={loginData.pin} onChange={pin => setLoginData({ ...loginData, pin })} />}
                    {buttons(isNew ? 'Join Group' : 'Log in', () => (invite ? leaveInvite() : goTo(groups.length > 1 ? 'group' : 'search')))}
                </form>
            </Card>
        );
    }

    return (
        <div className="flex min-h-screen bg-bg text-text selection:bg-primary selection:text-on-primary overflow-hidden">
            {/* Left Content Section */}
            <div className="w-full lg:w-1/2 flex flex-col items-center justify-center p-6 lg:p-10 relative z-10">
                <div className="w-full max-w-sm flex flex-col items-center text-center">

                    {/* Logo/Icon */}
                    <div className="mb-6">
                        <Users size={64} className="text-primary" strokeWidth={2.5} />
                    </div>

                    {/* Branding */}
                    <h1 className="text-4xl font-extrabold text-primary mb-3 tracking-tight">SplitBill</h1>
                    <p className="text-base text-muted max-w-[280px] font-medium leading-relaxed mb-8">
                        The easiest way to split expenses with friends, roommates, and travel buddies.
                    </p>

                    {/* Action Buttons */}
                    <div className="w-full space-y-4">
                        <ErrorBox>{error}</ErrorBox>
                        {/* Create Group - Primary */}
                        <button
                            onClick={() => goTo('create')}
                            className="group w-full bg-primary hover:bg-primary-dim text-on-primary rounded-[20px] p-4 pl-6 pr-5 flex items-center justify-between transition-all shadow-lg hover:shadow-primary/30"
                        >
                            <div className="flex items-center gap-4">
                                <Plus size={24} className="text-on-primary/90" />
                                <div className="flex flex-col items-start gap-0">
                                    <span className="text-base font-bold leading-tight">Create Group</span>
                                    <span className="text-xs font-medium text-on-primary/80">Start a new shared ledger</span>
                                </div>
                            </div>
                            <ArrowRight size={20} className="opacity-70 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                        </button>

                        {/* Login - Secondary */}
                        <button
                            onClick={() => goTo('search')}
                            className="group w-full bg-surface border-[2px] border-primary text-primary rounded-[20px] p-4 pl-6 pr-5 flex items-center justify-between transition-all hover:bg-primary/5"
                        >
                            <div className="flex items-center gap-4">
                                <MapPin size={24} className="text-primary/90" />
                                <div className="flex flex-col items-start gap-0">
                                    <span className="text-base font-bold leading-tight">Join Group</span>
                                    <span className="text-xs font-medium text-primary/80">By postcode or Group ID</span>
                                </div>
                            </div>
                            <ArrowRight size={20} className="opacity-70 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                        </button>
                    </div>
                </div>

                {/* Mobile Illustration (Visible only on small screens) */}
                <div className="mt-10 lg:hidden w-full max-w-xs flex justify-center">
                    <img src={splitBillIllustration} alt="Split Expenses" className="w-full h-auto rounded-3xl drop-shadow-xl" />
                </div>
            </div>

            {/* Right Illustration Section (Desktop Only) */}
            <div className="hidden lg:flex w-1/2 bg-bg items-center justify-center p-10 relative">
                {/* Decorative blob behind image */}
                <div className="absolute w-[400px] h-[400px] bg-primary/5 rounded-full blur-3xl -z-10"></div>
                <img
                    src={splitBillIllustration}
                    alt="Friends splitting bill"
                    className="w-full max-w-xl object-contain rounded-3xl drop-shadow-2xl animate-fade-in"
                />
            </div>
        </div>
    );
};

export default Auth;
