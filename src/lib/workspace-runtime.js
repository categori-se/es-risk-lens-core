// A loopback web preview is still web mode. Only the native shell or its
// explicit caller can select the local storage transport.
export function workspaceRuntime(view,{mode}={}){
 if(['local','hosted','demo'].includes(mode))return mode;
 if(view?.document?.documentElement?.dataset?.esiaRuntime==='local')return 'local';
 return new URL(view.location.href).searchParams.get('preview')==='demo'?'demo':'hosted';
}
