/** The table selects one rules edition; untagged authored content is neutral. */
export const selectedEdition=rules=>rules?.edition==='2024'?'2024':'2014';
export const matchesEdition=(data,edition)=>data?.rulesEdition==null||data.rulesEdition===''||data.rulesEdition===edition;
export const visibleItems=(items,edition='2014')=>(Array.isArray(items)?items:[]).filter(item=>matchesEdition(item?.data,edition));
export function requireEdition(data,edition){
  if(!matchesEdition(data,edition))throw Object.assign(new Error('source_edition_mismatch'),{code:'source_edition_mismatch'});
}
