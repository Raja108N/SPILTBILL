import { createPortal } from 'react-dom';
import { useAppStore } from '../store/AppStore';

const Toast = () => {
    const { toast } = useAppStore();
    return createPortal(
        <div role="status" aria-live="polite" className="fixed top-4 inset-x-4 z-[200] flex justify-center pointer-events-none">
            {toast && (
                <div className={`px-5 py-3 rounded-2xl text-sm font-semibold shadow-lg animate-fade-in ${toast.type === 'error' ? 'bg-red-600 text-white' : 'bg-text text-bg'}`}>
                    {toast.message}
                </div>
            )}
        </div>,
        document.body
    );
};

export default Toast;
