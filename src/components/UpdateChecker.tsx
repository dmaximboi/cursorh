import {useCallback,useEffect,useRef,useState} from 'react';
import {App} from '@capacitor/app';
import {Download,X} from 'lucide-react';

type ReleaseAsset={name:string;browser_download_url:string};
type Release={tag_name:string;draft:boolean;published_at:string|null;assets:ReleaseAsset[]};

function compareVersions(a:string,b:string){
 const parse=(v:string)=>v.replace(/^v/i,'').split(/[.+-]/).slice(0,3).map(x=>Number.parseInt(x,10)||0);
 const av=parse(a),bv=parse(b);
 for(let i=0;i<3;i++){if((av[i]??0)!==(bv[i]??0))return (av[i]??0)-(bv[i]??0);}
 return 0;
}

function findCanonicalApk(assets:ReleaseAsset[]){
 return assets.find(asset=>asset.name==='Cursorh.apk')
  ?? assets.find(asset=>asset.name==='CURSORH-Android.apk')
  ?? null;
}

export type AndroidUpdate = {version:string;url:string};
export type UpdateStatus = 'checking'|'up-to-date'|'update-available'|'error';

export function useAndroidUpdates(){
 const [update,setUpdate]=useState<AndroidUpdate|null>(null);
 const [dismissed,setDismissed]=useState(false);
 const [checking,setChecking]=useState(false);
 const [status,setStatus]=useState<UpdateStatus>('checking');
 const [installedVersion,setInstalledVersion]=useState('—');
 const checkingRef=useRef(false);

 const check=useCallback(async()=>{
  if(checkingRef.current)return;
  checkingRef.current=true;
  setChecking(true);
  setStatus('checking');
  try{
   const info=await App.getInfo();
   setInstalledVersion(info.version);
   const response=await fetch('https://api.github.com/repos/dmaximboi/cursorh/releases?per_page=20',{cache:'no-store',headers:{Accept:'application/vnd.github+json'}});
   if(!response.ok)throw new Error('Release check failed');
   const releases=(await response.json()) as Release[];
   const candidates=releases
    .filter(release=>!release.draft&&findCanonicalApk(release.assets??[]))
    .sort((a,b)=>Date.parse(b.published_at??'')-Date.parse(a.published_at??''));
   const release=candidates[0];
   const apk=release?findCanonicalApk(release.assets??[]):null;
   if(release&&apk&&compareVersions(release.tag_name,info.version)>0){
    setUpdate({version:release.tag_name.replace(/^v/i,''),url:apk.browser_download_url});
    setDismissed(false);
    setStatus('update-available');
   }else{
    setUpdate(null);
    setStatus('up-to-date');
   }
  }catch(error){
   console.warn('[CURSORH] Could not check for Android updates',error);
   setStatus('error');
  }finally{
   checkingRef.current=false;
   setChecking(false);
  }
 },[]);

 useEffect(()=>{
  let active=true;
  let removeListener:(()=>void)|undefined;
  void check();
  void App.addListener('appStateChange',({isActive})=>{if(isActive)void check();}).then(handle=>{
   if(active)removeListener=()=>{void handle.remove();};
   else void handle.remove();
  });
  return()=>{active=false;removeListener?.();};
 },[check]);

 return {update,dismissed,checking,status,installedVersion,check,dismiss:()=>setDismissed(true)};
}

export function UpdateChecker({update,dismissed,onDismiss}:{update:AndroidUpdate|null;dismissed:boolean;onDismiss:()=>void}){
 if(!update||dismissed)return null;
 return <div className="mx-3 mt-2 mb-1 rounded-xl border border-[#2878f0]/40 bg-[#2878f0]/10 px-3 py-3 flex items-center gap-3" role="status">
  <div className="min-w-0 flex-1"><div className="text-xs font-semibold text-[var(--text-primary)]">CURSORH {update.version} is available</div><p className="text-[11px] text-[var(--text-secondary)] mt-0.5">Download the latest APK to update this app.</p></div>
  <a href={update.url} target="_blank" rel="noreferrer" className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#2878f0] text-white px-3 py-2 text-xs font-semibold"><Download className="w-3.5 h-3.5"/> Update</a>
  <button type="button" onClick={onDismiss} aria-label="Dismiss update notice" className="shrink-0 p-1 text-[var(--text-muted)]"><X className="w-4 h-4"/></button>
 </div>;
}
