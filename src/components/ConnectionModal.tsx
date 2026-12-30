import {useCallback,useEffect,useRef,useState} from 'react';
import {Camera,Check,AlertCircle,Trash2,X} from 'lucide-react';
import type {ActiveHostSessionSummary,ConnectionState,HostInfo,SavedDevice} from '../shared/protocol';
import type {RuntimeCapabilities} from '../lib/capabilities';

interface ConnectionModalProps {
 open:boolean;onClose:()=>void;state:ConnectionState;errorMessage:string|null;hostInfo:HostInfo|null;
 discoveredHosts:ActiveHostSessionSummary[];isDiscovering:boolean;savedDevices:SavedDevice[];capabilities:RuntimeCapabilities;
 onDiscover:(endpointBase?:string)=>void;
 onPair:(params:{pin:string;endpointBase?:string;sessionId?:string;deviceName?:string})=>Promise<boolean>;
 onDisconnect:()=>void;onForgetDevice:(id:string)=>void;
}

export function ConnectionModal({open,onClose,state,errorMessage,hostInfo,savedDevices,capabilities,onPair,onDisconnect,onForgetDevice}:ConnectionModalProps){
 const [scanning,setScanning]=useState(false);
 const [qrError,setQrError]=useState<string|null>(null);
 const [deviceName,setDeviceName]=useState('');
 const [manualPin,setManualPin]=useState('');
 const [manualEndpoint,setManualEndpoint]=useState('');
 const videoRef=useRef<HTMLVideoElement|null>(null);
 const streamRef=useRef<MediaStream|null>(null);
 const timerRef=useRef<number|null>(null);
 const scannerRef=useRef<{stop:()=>void}|null>(null);
 const busyRef=useRef(false);
 const pairedRef=useRef(false);
 const stopCamera=useCallback(()=>{
  if(timerRef.current!==null){window.clearInterval(timerRef.current);timerRef.current=null;}
  scannerRef.current?.stop();scannerRef.current=null;
  streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;busyRef.current=false;setScanning(false);
 },[]);
 useEffect(()=>{if(!open)stopCamera();return()=>stopCamera();},[open,stopCamera]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};if(open)window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[open,onClose]);
 const parseAndPairQr=useCallback(async(raw:string)=>{
  setQrError(null);
  try{
   const parsed=JSON.parse(raw.trim()) as {v?:string;s?:string;p?:string;u?:string};
   if(parsed.v!=='1.0.0'||!parsed.s||!parsed.p||!parsed.u||!/^\d{6}$/.test(parsed.p))throw new Error('This is not a valid CURSORH desktop pairing QR.');
   const url=new URL(parsed.u);
   if(url.protocol!=='http:'&&url.protocol!=='https:')throw new Error('Unsupported desktop connection address.');
   const ok=await onPair({pin:parsed.p,sessionId:parsed.s,endpointBase:parsed.u,deviceName:deviceName.trim()||undefined});
   if(ok){pairedRef.current=true;stopCamera();onClose();}
  }catch(e){setQrError(e instanceof Error?e.message:'Unable to read this CURSORH pairing QR.');}
 },[deviceName,onPair,onClose,stopCamera]);
 const startCamera=async()=>{
  setQrError(null);pairedRef.current=false;
  if(!capabilities.camera||!capabilities.secureContext){setQrError('Camera scanning needs camera permission and a secure app context.');return;}
  try{
   const {BrowserMultiFormatReader}=await import('@zxing/browser');
   const reader=new BrowserMultiFormatReader();
   const video=videoRef.current;
   if(!video)throw new Error('Camera preview is unavailable.');
   setScanning(true);
   const controls=await reader.decodeFromVideoDevice(undefined,video,(result)=>{
    if(result&&!pairedRef.current&&!busyRef.current){busyRef.current=true;void parseAndPairQr(result.getText()).finally(()=>{busyRef.current=false;});}
   });
   scannerRef.current=controls;
  }catch(e){setQrError(e instanceof Error?e.message:'Camera permission was denied or the camera is unavailable.');stopCamera();}
 };
 if(!open)return null;
 const busy=state==='pairing'||state==='connecting'||state==='authenticating';
 return <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Pair CURSORH desktop">
  <div className="hw-panel w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden pb-safe">
   <div className="flex items-center justify-between px-4 sm:px-5 py-4 border-b border-[var(--border-hairline)]">
    <div><h2 className="font-display text-base font-semibold tracking-tight">Connect CURSORH</h2><p className="text-xs text-[var(--text-muted)] mt-1">One scan. Your desktop is ready.</p></div>
    <button type="button" onClick={onClose} aria-label="Close" className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center"><X className="w-5 h-5"/></button>
   </div>
   <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
    {state==='connected'&&hostInfo&&<div className="rounded-xl p-4 hw-well flex items-center justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2 text-sm font-medium"><Check className="w-4 h-4 text-emerald-500"/><span className="truncate">{hostInfo.hostname}</span></div><p className="text-xs text-[var(--text-muted)] mt-1">{hostInfo.platform} · Connected</p></div><button type="button" onClick={onDisconnect} className="hw-cap min-h-[40px] px-3 rounded-lg text-xs">Disconnect</button></div>}
    {errorMessage&&<div className="rounded-lg p-3 border border-red-500/40 bg-red-500/10 text-xs flex gap-2"><AlertCircle className="w-4 h-4 shrink-0"/>{errorMessage}</div>}
    <div className="rounded-2xl border border-[var(--border-hairline)] p-4 space-y-4">
     <div className="text-center space-y-1"><div className="text-sm font-semibold">Scan the QR on your computer</div><p className="text-xs text-[var(--text-muted)]">Open CURSORH Desktop Engine. Its pairing QR appears automatically when it starts.</p></div>
     <a href="https://cursorh.vercel.app/#downloads" target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 py-3 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]">Get the desktop engine for Windows, Linux or macOS <span aria-hidden="true">↗</span></a>
     <div className="hw-well rounded-xl overflow-hidden aspect-[4/3] max-h-[280px] mx-auto w-full relative flex items-center justify-center">
      <video ref={videoRef} playsInline muted className={scanning?'w-full h-full object-cover':'hidden'}/>
      {!scanning&&<div className="p-6 text-center space-y-3"><Camera className="w-9 h-9 mx-auto text-[var(--text-muted)]"/><p className="text-xs text-[var(--text-secondary)]">Point your camera at the QR code displayed by the desktop engine.</p><button type="button" onClick={startCamera} disabled={busy} className="hw-cap-accent min-h-[44px] px-5 rounded-xl text-xs font-semibold">Open QR Scanner</button></div>}
     </div>
     {scanning&&<button type="button" onClick={stopCamera} className="w-full h-10 rounded-lg hw-cap text-xs">Stop scanner</button>}
     <div><label htmlFor="cursorh-device-name" className="block text-xs text-[var(--text-secondary)] mb-1.5">Give this phone a name (optional)</label><input id="cursorh-device-name" value={deviceName} onChange={e=>setDeviceName(e.target.value)} maxLength={40} placeholder="My phone" className="w-full h-10 px-3 rounded-lg hw-well text-xs outline-none"/></div>
     {qrError&&<div className="rounded-lg p-3 border border-red-500/40 bg-red-500/10 text-xs flex gap-2"><AlertCircle className="w-4 h-4 shrink-0"/>{qrError}</div>}
     <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
      <div className="text-xs font-semibold">Pair with a code instead</div>
      <p className="text-[11px] text-[var(--text-muted)]">Enter the six-digit code shown in the desktop window and its local address, for example 192.168.1.20:47832.</p>
      <input aria-label="Desktop address" value={manualEndpoint} onChange={e=>setManualEndpoint(e.target.value)} placeholder="http://192.168.1.20:47832" className="w-full h-10 px-3 rounded-lg hw-well text-xs outline-none"/>
      <div className="flex gap-2">
       <input aria-label="Six-digit pairing code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={manualPin} onChange={e=>setManualPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="6-digit pairing code" className="min-w-0 flex-1 h-10 px-3 rounded-lg hw-well text-xs outline-none tracking-[0.2em]"/>
       <button type="button" disabled={busy||manualPin.length!==6||!manualEndpoint.trim()} onClick={()=>void onPair({pin:manualPin,endpointBase:manualEndpoint.trim(),deviceName:deviceName.trim()||undefined})} className="hw-cap-accent min-h-[40px] px-4 rounded-lg text-xs font-semibold disabled:opacity-40">Pair</button>
      </div>
     </div>
     <details className="text-xs text-[var(--text-muted)]"><summary className="cursor-pointer">QR scanner not working? Paste pairing data</summary><PastePair onPair={parseAndPairQr} disabled={busy}/></details>
    </div>
    {savedDevices.length>0&&<div className="space-y-2"><div className="text-xs font-medium text-[var(--text-secondary)]">Paired devices</div>{savedDevices.map(dev=><div key={dev.id} className="hw-well rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"><div className="min-w-0"><div className="text-xs font-medium truncate">{dev.hostName}</div><div className="text-[11px] text-[var(--text-muted)] truncate">{dev.hostOs}</div></div><button type="button" onClick={()=>onForgetDevice(dev.id)} aria-label={`Forget ${dev.hostName}`} className="min-h-[36px] min-w-[36px] rounded-lg"><Trash2 className="w-4 h-4"/></button></div>)}</div>}
   </div>
  </div>
 </div>;
}
function PastePair({onPair,disabled}:{onPair:(raw:string)=>void;disabled:boolean}){
 const [value,setValue]=useState('');
 return <div className="pt-3 space-y-2"><textarea value={value} onChange={e=>setValue(e.target.value)} rows={3} placeholder="Paste the CURSORH QR text here" className="w-full rounded-lg hw-well p-2 font-mono text-[10px]"/><button type="button" disabled={!value.trim()||disabled} onClick={()=>onPair(value)} className="hw-cap-accent rounded-lg px-4 py-2 disabled:opacity-40">Pair desktop</button></div>;
}
