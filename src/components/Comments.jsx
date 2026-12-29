import { Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { timeStamp } from '../lib/format';
import { useAppStore } from '../store/AppStore';

const Comments = ({ billId }) => {
    const { currentUser, isAdmin, actions } = useAppStore();
    const { fetchComments, notify } = actions;
    const [comments, setComments] = useState(null); // null until loaded
    const [text, setText] = useState('');
    const [isSending, setIsSending] = useState(false);

    const load = useCallback(() => fetchComments(billId)
        .then(setComments)
        .catch(e => e.response?.status !== 401 && notify(errorMessage(e), 'error')), [billId, fetchComments, notify]);

    useEffect(() => { load(); }, [load]);

    const handleSend = async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setIsSending(true);
        try {
            await actions.addComment(billId, text.trim());
            setText('');
            await load();
        } catch (err) {
            notify(errorMessage(err), 'error');
        } finally {
            setIsSending(false);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Delete this comment?')) return;
        try {
            await actions.deleteComment(id);
            await load();
        } catch (err) {
            notify(errorMessage(err), 'error');
        }
    };

    return (
        <section className="space-y-3">
            <h3 className="text-sm text-muted uppercase tracking-wider font-semibold ml-1">Comments</h3>
            {comments?.length === 0 && <p className="text-sm text-muted ml-1">Nothing yet. Ask a question about this bill.</p>}
            <ul className="space-y-2">
                {comments?.map(c => (
                    <li key={c.id} className="rounded-2xl bg-surface border border-border px-4 py-3 flex gap-2">
                        <div className="flex-1 min-w-0">
                            <p className="text-xs text-muted"><strong className="text-text">{c.author_name}</strong> • {timeStamp(c.created_at)}</p>
                            <p className="text-text break-words whitespace-pre-wrap mt-0.5">{c.text}</p>
                        </div>
                        {(isAdmin || c.author === currentUser.id) && (
                            <button onClick={() => handleDelete(c.id)} aria-label="Delete comment" className="self-start p-2 -mr-2 text-muted hover:text-danger"><Trash2 size={14} /></button>
                        )}
                    </li>
                ))}
            </ul>
            <form onSubmit={handleSend} className="flex gap-2">
                <input aria-label="Write a comment" placeholder="Write a comment..." maxLength={1000} className="input-field py-3 bg-surface" value={text} onChange={e => setText(e.target.value)} />
                <button type="submit" disabled={isSending || !text.trim()} aria-label="Send comment" className="shrink-0 px-4 rounded-2xl bg-primary text-on-primary disabled:opacity-50"><Send size={18} /></button>
            </form>
        </section>
    );
};

export default Comments;
