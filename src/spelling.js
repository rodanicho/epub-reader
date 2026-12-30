// Generate only distance-one edits. The number of probes depends on the
// selected word's length, not on the number of entries in the dictionary.
function edits(word){
  const options=new Map();
  function add(key,bonus){
    if(key!==word)options.set(key,Math.max(options.get(key)||0,bonus));
  }
  for(let i=0;i<=word.length;i++){
    const left=word.slice(0,i),right=word.slice(i),tail=right.slice(1);
    if(right)add(left+tail,left.endsWith(right[0])?1.5:0);
    if(right.length>1)add(left+right[1]+right[0]+right.slice(2),1);
    for(const c of 'abcdefghijklmnopqrstuvwxyz'){
      add(left+c+right,left.endsWith(c)?0.8:0);
      if(right)add(left+c+tail,0);
    }
  }
  return options;
}

export function suggest(word,shard,frequency,context){
  const before=context?.sentenceBefore.trim().toLowerCase()||'';
  const after=context?.sentenceAfter.trim().toLowerCase()||'';
  const verb=/\b(?:to|could|would|will|must|should|please)$/.test(before);
  const noun=/\b(?:the|a|an|his|my|her|our|their)$/.test(before);
  const terms=new Set((before+' '+after).match(/[a-z]{5,}/g)||[]);
  let best,top=-Infinity,second=-Infinity;
  edits(word).forEach((bonus,key)=>{
    const count=Object.prototype.hasOwnProperty.call(frequency,key)?frequency[key]:0;
    const gloss=Object.prototype.hasOwnProperty.call(shard,key)?shard[key]:'';
    if(!count&&!gloss)return;
    if(!count&&(/\b(?:surname|given name|initialism|acronym|obsolete|archaic)\b/i.test(gloss)||word.length<7))return;
    let score=bonus+Math.min(4,Math.log10(count+1));
    if(gloss){
      const action=/^(?:\([^)]*\)\s*)*To /m.test(gloss);
      if(verb&&action||noun&&/^(?:\([^)]*\)\s*)*(?:A|An|The) /m.test(gloss))score+=0.7;
      if((gloss.toLowerCase().match(/[a-z]{5,}/g)||[]).some(t=>terms.has(t)))score+=0.7;
    }
    if(score>top){second=top;top=score;best=key}else second=Math.max(second,score);
  });
  // Avoid guessing between near ties or weak short-word matches.
  return top-second>=0.85&&top>=(word.length<7?1.6:0)?best:null;
}
