import { Copy } from 'lucide-react';
import { useState } from 'react';
import { useAppStore } from '../store/AppStore';
import Categories from './Categories';
import InviteLink from './InviteLink';
import NotificationSettings from './NotificationSettings';
import { PayDetailsForm } from './PayDetails';
import ThemeToggle from './ThemeToggle';
import { Field, PinField, SaveForm } from './ui';

const HEADING = 'text-sm font-bold text-muted uppercase tracking-widest pt-3';

const Section = ({ title, description, children }) => (
    <section className="glass-panel p-5 space-y-4">
        <div>
            <h3 className="font-bold text-lg text-text">{title}</h3>
            {description && <p className="text-sm text-muted">{description}</p>}
        </div>
        {children}
    </section>
);

const Settings = () => {
    const { group, isAdmin, actions } = useAppStore();
    const [details, setDetails] = useState({ name: group.name, postcode: group.postcode, public_id: group.public_id });
    const [groupPin, setGroupPin] = useState('');
    const [currentPin, setCurrentPin] = useState('');
    const [newPin, setNewPin] = useState('');

    const setDetail = (key) => (e) => setDetails({ ...details, [key]: e.target.value });

    const copyInvite = async () => {
        const text = `Join "${group.name}" on SplitBill: ${window.location.origin} - tap Join Group and enter the Group ID ${group.public_id}`;
        try {
            await navigator.clipboard.writeText(text);
            actions.notify('Invite copied');
        } catch {
            actions.notify('Could not copy. The Group ID is shown above.', 'error');
        }
    };

    return (
        <div className="py-4 space-y-4 animate-fade-in max-w-xl mx-auto w-full">
            <h2 className="text-2xl font-bold text-gradient">Settings</h2>

            <h3 className={HEADING}>You</h3>
            {group.features.pay_details && (
                <Section title="Payment details" description="Only people who owe you can see these, when they go to pay.">
                    <PayDetailsForm />
                </Section>
            )}
            <Section title="Your PIN" description="Only for you. Don't share it.">
                <SaveForm button="Change my PIN" saved="Your PIN was changed" onSave={async () => {
                    await actions.changePin(currentPin, newPin);
                    setCurrentPin('');
                    setNewPin('');
                }}>
                    <PinField label="Current PIN" value={currentPin} onChange={setCurrentPin} anyCharacter required />
                    <PinField label="New PIN" value={newPin} onChange={setNewPin} required />
                </SaveForm>
            </Section>

            <h3 className={HEADING}>This device</h3>
            <Section title="Colours" description="Auto follows your phone or computer."><ThemeToggle /></Section>
            <Section title="Notifications"><NotificationSettings /></Section>

            <h3 className={HEADING}>Group</h3>
            {isAdmin && (
                <Section title="Invite link" description="Anyone with the link can join for 7 days, without the group PIN. They choose their own PIN.">
                    <InviteLink />
                </Section>
            )}
            <Section title="Group ID" description="Without a link, people need this ID and the group PIN, which your admin can tell them.">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs text-muted uppercase tracking-wider font-bold">Group ID</p>
                        <p className="font-mono font-bold text-text break-all">{group.public_id}</p>
                    </div>
                    <button onClick={copyInvite} className="shrink-0 bg-primary/10 text-primary rounded-xl px-4 py-3 font-bold text-sm flex items-center gap-2">
                        <Copy size={16} /> Copy invite
                    </button>
                </div>
            </Section>

            {isAdmin && (
                <>
                    <Section title="Categories" description="Tap a name to change it."><Categories /></Section>
                    <Section title="Group details">
                        <SaveForm button="Save details" saved="Group details saved" onSave={() => actions.updateGroup(details)}>
                            <Field label="Group name" value={details.name} onChange={setDetail('name')} maxLength={100} required />
                            <Field label="Postcode" value={details.postcode} onChange={setDetail('postcode')} maxLength={20} className="uppercase" hint="People can find the group with this." />
                            <Field label="Group ID" value={details.public_id} onChange={setDetail('public_id')} maxLength={100} hint="Letters, numbers, - and _ only." required />
                        </SaveForm>
                    </Section>
                    <Section title="Group PIN" description="New members need this to join. Share it with people you trust.">
                        <SaveForm button="Change group PIN" saved="Group PIN changed" onSave={async () => {
                            await actions.updateGroup({ pin: groupPin });
                            setGroupPin('');
                        }}>
                            <PinField label="New group PIN" value={groupPin} onChange={setGroupPin} required />
                        </SaveForm>
                    </Section>
                </>
            )}
        </div>
    );
};

export default Settings;
