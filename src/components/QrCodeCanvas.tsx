import {useEffect, useRef} from 'react';
import QRCode from 'qrcode';

interface QrCodeCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

export function QrCodeCanvas({value, size = 188, className = ''}: QrCodeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    QRCode.toCanvas(canvas, value, {
      width: size,
      margin: 2,
      color: {
        dark: '#141517',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    }).catch(() => {
      // Invalid value; keep canvas blank rather than drawing a fake QR.
    });
  }, [value, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-label="Pairing QR code"
      className={`rounded-lg bg-white p-2 ${className}`}
    />
  );
}
