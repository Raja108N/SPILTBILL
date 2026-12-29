import { Camera, Image as ImageIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../store/AppStore';

/** Take or choose a photo. `picked` comes from useImage. */
const ImagePicker = ({ picked, alt }) => {
    const { actions } = useAppStore();
    const isMounted = useRef(true);
    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);

    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
            stopCamera();
        };
    }, []);

    const stopCamera = () => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
        setIsCameraOpen(false);
    };

    // Effect to attach stream to video element when it becomes available
    useEffect(() => {
        if (isCameraOpen && videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
        }
    }, [isCameraOpen]);

    const startCamera = async () => {
        try {
            // Prefers the back camera on phones, and falls back to whatever there is.
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } }
            });
            if (!isMounted.current) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }
            streamRef.current = stream;
            setIsCameraOpen(true);
        } catch (err) {
            console.error('Camera error:', err);
            actions.notify('Could not open the camera. Check permissions, or pick a photo instead.', 'error');
        }
    };

    const handleImageUpload = (e) => {
        const file = e.target.files[0];
        e.target.value = ''; // so the same photo can be picked again
        if (file) picked.choose(file);
    };

    const capturePhoto = () => {
        if (videoRef.current && canvasRef.current) {
            const video = videoRef.current;
            const canvas = canvasRef.current;

            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;

            const ctx = canvas.getContext('2d');
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

            canvas.toBlob((blob) => {
                if (blob) {
                    const file = new File([blob], "camera_capture.jpg", { type: "image/jpeg" });
                    picked.choose(file);
                    stopCamera();
                }
            }, 'image/jpeg', 0.9);
        }
    };

    return (
        <>
            <div className="h-48 border border-dashed border-border rounded-2xl flex flex-col items-center justify-center bg-surface relative overflow-hidden transition-all">
                {picked.image ? (
                    <>
                        <img src={picked.image} alt={alt} className="absolute inset-0 w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-black/20" />
                        <button
                            type="button"
                            onClick={picked.remove}
                            aria-label="Remove image"
                            className="absolute top-2 right-2 p-2 bg-black/50 text-white rounded-full hover:bg-danger transition-colors z-10 backdrop-blur-sm"
                        >
                            <X size={16} />
                        </button>
                    </>
                ) : (
                    <div className="flex w-full h-full divide-x divide-border">
                        <button type="button" onClick={startCamera} className="flex-1 flex flex-col items-center justify-center hover:bg-surface-hover group active:bg-primary/5 transition-colors">
                            <div className="p-3.5 bg-primary/10 rounded-full mb-3 group-hover:scale-110 transition-transform shadow-sm">
                                <Camera size={26} className="text-primary" />
                            </div>
                            <span className="text-xs font-bold text-muted uppercase tracking-wider group-hover:text-primary transition-colors">Camera</span>
                        </button>
                        <label className="flex-1 flex flex-col items-center justify-center hover:bg-surface-hover cursor-pointer group active:bg-accent/5 transition-colors">
                            <div className="p-3.5 bg-accent/10 rounded-full mb-3 group-hover:scale-110 transition-transform shadow-sm">
                                <ImageIcon size={26} className="text-accent" />
                            </div>
                            <span className="text-xs font-bold text-muted uppercase tracking-wider group-hover:text-accent transition-colors">Gallery / Files</span>
                            <input
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                onChange={handleImageUpload}
                            />
                        </label>
                    </div>
                )}
            </div>
            {isCameraOpen && createPortal(
                <div className="fixed inset-0 z-[90] bg-black flex flex-col animate-fade-in">
                    {/* Hidden Canvas for Capture */}
                    <canvas ref={canvasRef} className="hidden" />

                    <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
                        <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            className="absolute inset-0 w-full h-full object-cover"
                        />

                        {/* Overlay Guides */}
                        <div className="absolute inset-8 border-2 border-white/20 rounded-xl pointer-events-none">
                            <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-primary rounded-tl-xl" />
                            <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-primary rounded-tr-xl" />
                            <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-primary rounded-bl-xl" />
                            <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-primary rounded-br-xl" />
                        </div>
                    </div>

                    <div className="h-32 bg-black/80 backdrop-blur-md flex items-center justify-around px-8 pb-4">
                        <button
                            type="button"
                            onClick={stopCamera}
                            aria-label="Close camera"
                            className="p-4 rounded-full bg-surface/20 text-white hover:bg-surface/40 transition-colors"
                        >
                            <X size={24} />
                        </button>

                        <button
                            type="button"
                            onClick={capturePhoto}
                            aria-label="Take photo"
                            className="w-20 h-20 rounded-full border-4 border-white flex items-center justify-center active:scale-95 transition-transform"
                        >
                            <div className="w-16 h-16 bg-white rounded-full" />
                        </button>

                        <div className="w-12" /> {/* Spacer for balance */}
                    </div>
                </div>,
                document.body
            )}
        </>
    );
};

export default ImagePicker;
