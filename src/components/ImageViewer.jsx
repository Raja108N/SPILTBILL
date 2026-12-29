import { X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

/** Full-screen image. Rendered in the body so no parent can clip it. */
const ImageViewer = ({ src, title, subtitle, onClose }) => {
    useEffect(() => {
        const onKey = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    return createPortal(
        // Clicks also bubble to React parents through the portal, so they stop here.
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/95 backdrop-blur-md animate-fade-in p-4" onClick={e => { e.stopPropagation(); onClose(); }}>
            <button type="button" onClick={onClose} className="absolute top-6 right-6 p-2 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors z-[110]" title="Close" aria-label="Close image">
                <X size={32} />
            </button>
            <div className="relative flex-1 w-full flex items-center justify-center overflow-hidden min-h-0">
                <img src={src} alt={title} onClick={e => e.stopPropagation()} className="max-w-full max-h-full object-contain shadow-2xl rounded-lg select-none" />
            </div>
            <div className="mt-4 text-center max-w-2xl px-4 z-[110]" onClick={e => e.stopPropagation()}>
                <h3 className="text-xl md:text-2xl font-bold text-white mb-1">{title}</h3>
                <p className="text-white/60 font-mono text-lg">{subtitle}</p>
            </div>
        </div>,
        document.body
    );
};

export default ImageViewer;
