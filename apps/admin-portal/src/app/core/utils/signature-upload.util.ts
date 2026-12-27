export function processSignatureImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, or WebP).'));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Signature image must be smaller than 5 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the selected image file.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Failed to read image data.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected image file.'));
      img.onload = () => {
        const maxWidth = 480;
        const maxHeight = 180;
        const scale = Math.min(1, maxWidth / (img.width || maxWidth), maxHeight / (img.height || maxHeight));
        const width = Math.max(1, Math.round((img.width || maxWidth) * scale));
        const height = Math.max(1, Math.round((img.height || maxHeight) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.length > 450000) {
          const jpgCanvas = document.createElement('canvas');
          jpgCanvas.width = width;
          jpgCanvas.height = height;
          const jpgCtx = jpgCanvas.getContext('2d');
          if (jpgCtx) {
            jpgCtx.fillStyle = '#ffffff';
            jpgCtx.fillRect(0, 0, width, height);
            jpgCtx.drawImage(img, 0, 0, width, height);
            dataUrl = jpgCanvas.toDataURL('image/jpeg', 0.85);
          }
        }

        resolve(dataUrl);
      };
      img.src = src;
    };

    reader.readAsDataURL(file);
  });
}
