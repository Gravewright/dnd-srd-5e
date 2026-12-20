// A retry belongs to the same native dice operation until a valid result arrives.
export function createHitPointRoll({sides,roll,signal,newRequestId=()=>crypto.randomUUID()}){
  if(!Number.isInteger(sides)||sides<1||sides>100)throw new RangeError('Invalid hit die');
  let requestId,pending;
  return function rollHitPoints(){
    if(signal?.aborted)return Promise.resolve(null);
    if(pending)return pending;
    pending=Promise.resolve().then(async()=>{
      if(signal?.aborted)return null;
      if(typeof roll!=='function')throw new Error('Native hit point roll unavailable');
      requestId??=newRequestId();
      const value=await roll({expression:`1d${sides}`,requestId,signal});
      if(signal?.aborted)return null;
      if(!Number.isInteger(value)||value<1||value>sides)throw new RangeError('Invalid native hit point roll');
      requestId=undefined;
      return value;
    }).finally(()=>{pending=undefined;});
    return pending;
  };
}
