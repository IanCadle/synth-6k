// Node Dawn enqueues a new native callback via setImmediate on every GPU
// completion poll. Bound just that busy loop to avoid hundreds of thousands
// of callback allocations per second. Wall-clock times include all waits.
// Set GENESIS_POLL=0 to reproduce the raw Node Dawn loop. No browser changes.
const delay=Number(process.env.GENESIS_POLL??.33);
if(delay>0){
 const orig=globalThis.setImmediate,pad=new Int32Array(new SharedArrayBuffer(4));
 let last=0;
 globalThis.setImmediate=function(cb,...args){
   if(!cb.name&&!args.length&&Function.prototype.toString.call(cb)==='function () { [native code] }'){
     const elapsed=performance.now()-last;
     if(elapsed<delay)Atomics.wait(pad,0,0,delay-elapsed);
     last=performance.now();
   }
   return orig(cb,...args);
 };
}
