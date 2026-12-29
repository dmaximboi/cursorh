export interface RuntimeCapabilities {
  webSocket: boolean;
  deviceOrientation: boolean;
  deviceOrientationNeedsPermission: boolean;
  deviceMotion: boolean;
  camera: boolean;
  barcodeDetector: boolean;
  webBluetooth: boolean;
  vibration: boolean;
  secureContext: boolean;
  platformLabel: string;
}

export function detectCapabilities(): RuntimeCapabilities {
  if (typeof window === 'undefined') {
    return {
      webSocket: false,
      deviceOrientation: false,
      deviceOrientationNeedsPermission: false,
      deviceMotion: false,
      camera: false,
      barcodeDetector: false,
      webBluetooth: false,
      vibration: false,
      secureContext: false,
      platformLabel: 'Unknown',
    };
  }

  const ua = navigator.userAgent || '';
  let platformLabel = 'Browser';
  if (/Android/i.test(ua)) platformLabel = 'Android Browser';
  else if (/iPhone|iPad|iPod/i.test(ua)) platformLabel = 'iOS Browser';
  else if (/Mac OS X/i.test(ua)) platformLabel = 'macOS Browser';
  else if (/Windows/i.test(ua)) platformLabel = 'Windows Browser';
  else if (/Linux/i.test(ua)) platformLabel = 'Linux Browser';

  const doe = window.DeviceOrientationEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };

  return {
    webSocket: typeof WebSocket === 'function',
    deviceOrientation: typeof window.DeviceOrientationEvent !== 'undefined',
    deviceOrientationNeedsPermission: typeof doe?.requestPermission === 'function',
    deviceMotion: typeof window.DeviceMotionEvent !== 'undefined',
    camera: Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'),
    barcodeDetector: typeof (window as unknown as {BarcodeDetector?: unknown}).BarcodeDetector === 'function',
    webBluetooth: Boolean((navigator as unknown as {bluetooth?: unknown}).bluetooth),
    vibration: typeof navigator.vibrate === 'function',
    secureContext: Boolean(window.isSecureContext),
    platformLabel,
  };
}

export function buildWsUrl(endpointBase?: string): string {
  if (endpointBase && endpointBase.trim().length > 0) {
    const trimmed = endpointBase.trim().replace(/\/+$/, '');
    if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
      return trimmed.endsWith('/ws') ? trimmed : `${trimmed}/ws`;
    }
    if (trimmed.startsWith('http://')) {
      return `ws://${trimmed.slice('http://'.length)}/ws`;
    }
    if (trimmed.startsWith('https://')) {
      return `wss://${trimmed.slice('https://'.length)}/ws`;
    }
    return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${trimmed}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function buildHttpBase(endpointBase?: string): string {
  if (endpointBase && endpointBase.trim().length > 0) {
    const trimmed = endpointBase.trim().replace(/\/+$/, '');
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed.replace(/\/ws$/, '');
    }
    if (trimmed.startsWith('ws://')) {
      return `http://${trimmed.slice('ws://'.length).replace(/\/ws$/, '')}`;
    }
    if (trimmed.startsWith('wss://')) {
      return `https://${trimmed.slice('wss://'.length).replace(/\/ws$/, '')}`;
    }
    return `${window.location.protocol}//${trimmed}`;
  }
  return window.location.origin;
}

export function getSuggestedDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Mobile Controller';
  const ua = navigator.userAgent || '';
  if (/Pixel/i.test(ua)) return 'Pixel Phone';
  if (/Samsung|SM-/i.test(ua)) return 'Galaxy Phone';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android Phone';
  if (/Mac/i.test(ua)) return 'Mac Controller';
  if (/Windows/i.test(ua)) return 'Windows Controller';
  if (/Linux/i.test(ua)) return 'Linux Controller';
  return 'Web Controller';
}
