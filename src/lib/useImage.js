import imageCompression from 'browser-image-compression';
import { useEffect, useRef, useState } from 'react';

/** A photo being attached to a form. Kept apart from ImagePicker so it survives moving between steps. */
export const useImage = (initialUrl = null) => {
    const [image, setImage] = useState(initialUrl); // URL for preview
    const [imageFile, setImageFile] = useState(null); // File object for upload
    const [isCompressing, setIsCompressing] = useState(false);
    const latestJob = useRef(0); // bumped whenever the image changes, so stale compressions are ignored

    // Free the preview's memory once it is replaced or the screen closes.
    useEffect(() => () => {
        if (image?.startsWith('blob:')) URL.revokeObjectURL(image);
    }, [image]);

    const choose = async (file) => {
        const job = ++latestJob.current;
        // Show the original straight away while compressing
        setImage(URL.createObjectURL(file));
        setImageFile(file);
        setIsCompressing(true);
        try {
            const compressed = await imageCompression(file, {
                maxSizeMB: 0.5,
                maxWidthOrHeight: 1600,
                useWebWorker: false, // the worker loads its code from a third-party CDN
                fileType: 'image/jpeg',
                initialQuality: 0.8
            });
            if (job === latestJob.current) {
                setImageFile(new File([compressed], 'photo.jpg', { type: 'image/jpeg' }));
            }
        } catch (err) {
            // Keep the original; the server decides whether it is acceptable.
            console.error('Compression error:', err);
        } finally {
            if (job === latestJob.current) setIsCompressing(false);
        }
    };

    const remove = () => {
        latestJob.current += 1;
        setIsCompressing(false);
        setImage(null);
        setImageFile(null);
    };

    return { image, imageFile, isCompressing, choose, remove };
};
