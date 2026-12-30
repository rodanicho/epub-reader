// Related words can identify a sense even when the sentence and gloss share no words.
const concepts = [
  {gloss:/\b(?:child|adolescent|young adult|schoolchild|student)\b/, context:/\b(?:school|parents?|children|teenagers?|bullying|classroom|teachers?|playground|childhood|schoolmates)\b/},
  {gloss:/\bgoat\b/, context:/\b(?:goats?|doe|bleat\w*|hooves|herd|pasture|barn|graz\w*)\b/},
  {gloss:/\b(?:machine|device|machinery)\b/, context:/\b(?:construction|operator|hydraulic|hoist\w*|steel|girders?|engine|machinery)\b/},
  {gloss:/\b(?:bird|birds|avian)\b/, context:/\b(?:wings?|feathers?|flew|flock|migrating|beak|nesting)\b/},
  {gloss:/\b(?:look|glimpse|peek|peer|see|glance|gaze|stare)\b/, context:/\b(?:book|page|pages|picture|pictures|window|keyhole|doorway|eyes|read|reading|watched|saw|seen)\b/},
  {gloss:/\b(?:sound|noise|voice|chirp|whistle)\b/, context:/\b(?:heard|hearing|audible|bird|birds|chick|chicks|nest|cried|chirped|squeaked)\b/},
  {gloss:/\b(?:rest|sleep|sleepy|weary|fatigue)\b/, context:/\b(?:sitting|walking|running|working|yawned|sleep|sleeping|exhausted|rest|bed)\b/},
  {gloss:/\b(?:river|lake|watercourse|shore|waterway)\b/, context:/\b(?:river|lake|stream|creek|shore|water|fishing|fished|canoe|flood|flooded)\b/},
  {gloss:/\b(?:money|finance|financial|funds|currency)\b/, context:/\b(?:money|cash|cheque|check|deposit|deposited|withdraw|withdrew|account|loan|mortgage|teller)\b/},
  {gloss:/\b(?:illumination|light|brightness|shine|glow)\b/, context:/\b(?:lamp|bulb|candle|switch|dark|darkness|sunlight|room)\b/},
  {gloss:/\b(?:weight|heavy|weigh)\b/, context:/\b(?:carry|carried|lift|lifted|kilos|kilograms|pounds|luggage|suitcase)\b/}
];

const stopWords = new Set('about after again also another before being between could especially first from have having into more must once only other over same shall should some such than that their them then there these they thing this those through very what when where which while will with without would your'.split(' '));

function words(text){
  return (text.toLowerCase().match(/[a-z]{4,}/g)||[]).filter(word=>!stopWords.has(word));
}

const domains=[
  [/\b(?:nautical|naval|maritime)\b/, /\b(?:sailors?|ships?|aboard|vessels?|deck|galley|navy|crew|seamen|mess deck)\b/],
  [/\b(?:medical|medicine|pathology|anatomy)\b/, /\b(?:patients?|doctor|hospital|diagnosis|surgery|symptoms?|disease)\b/],
  [/\b(?:legal|law)\b/, /\b(?:court|law|lawyer|judge|jury|trial|statute|legal)\b/],
  [/\b(?:sports?|baseball|football|cricket)\b/, /\b(?:team|players?|match|ball|game|score|goal|stadium)\b/],
  [/\b(?:computing|programming)\b/, /\b(?:computer|code|software|data|program|server|network)\b/]
];

function unpack(sense){
  const text=sense.replace(/^(?:plural|past tense|present participle|past participle) of [^:]+:\s*/i,'').toLowerCase();
  const labels=text.match(/^(?:\([^)]*\)\s*)+/)?.[0]||'';
  return {sense,labels,body:text.slice(labels.length)};
}

// A relational adjective can refer back to a noun with exactly the same spelling.
// Expand that reference from the dictionary rather than displaying a tautology.
function definitions(senses,query){
  const entries=senses.map(unpack);
  const usable=[];
  for(const entry of entries){
    const ref=entry.body.match(/^(?:(?:of or )?relating to|pertaining to|of or pertaining to|of) (?:an? |the )?(.+?)\.?$/);
    if(ref?.[1]!==query){usable.push(entry);continue}
    const noun=entries.find(e=>/^(?:an?|the) /.test(e.body)&&!words(e.body).includes(query)&&e.body.length>12);
    if(noun)usable.push({...entry,adjective:true,sense:'Relating to '+noun.body});
  }
  return usable.length?usable:entries;
}

export function orderSenses(senses, context, query){
  const entries=definitions(senses,query);
  if(!context||entries.length<2)return entries.map(e=>e.sense);
  const before=context.sentenceBefore.trim().toLowerCase(),after=context.sentenceAfter.trim().toLowerCase();
  const sentence=before+' '+after, paragraph=(context.surrounding||'').toLowerCase();
  const nearby=before.split(/\s+/).slice(-7).join(' ')+' '+after.split(/\s+/).slice(0,7).join(' ');
  const sentenceWords=new Set(words(sentence));
  const nearbyWords=new Set(words(nearby));
  const afterAuxiliary=/\b(?:had|has|have|was|were|been|being|is|are|am|did|does|do|could|would|should|will|can|may|might|must|to)\s+(?:(?:not|never|just|already|\w+ly)\s+)*$/i.test(context.before);
  const verbal=afterAuxiliary&&/(?:ed|ing)$/.test(query);
  const directional=/^(?:into|through|inside|out\s+of|over)\b/.test(after);
  const waking=/\b(?:bed|waking|woke|alarm|morning)\b/.test(sentence);
  const climbing=/\b(?:climb|climbed|climbing|ladder|stairs|hill|slope)\b/.test(sentence);
  const determiner=/\b(?:a|an|the|this|these|those|her|his|their|my|your|our|its|own)$/.test(before);
  const subject=/^(?:is|are|was|were|has|have|had|will|would|can|could)\b/.test(after);
  const modifier=determiner&&!subject&&/^[a-z]/.test(after)&&!/^(?:of|in|on|to|with|from|and|or|for|by|that|who|which)\b/.test(after);
  const nounUse=determiner||subject;
  const verbUse=verbal||/\b(?:to|did|does|do|can|could|would|should|will|must|please)(?: not)?$/.test(before);
  const recipient=/^(?:(?:were|was|are|is|had been) (?:each |all )?(?:given|told|taught|asked|allowed|encouraged|invited|sent)|(?:quickly )?(?:learned|laughed|spoke|argued|decided|shouted|wanted))\b/.test(after);
  return entries.map((entry,index)=>{
    const sense=entry.sense,gloss=entry.body,labels=entry.labels,adjective=entry.adjective;
    const terms=new Set(words(gloss));
    // Entry order is a weak default, not a measured usage frequency.
    let score=0.45/(1+index);
    let overlap=0;
    for(const word of terms){
      if(sentenceWords.has(word))overlap+=nearbyWords.has(word)?2:1;
    }
    score+=Math.min(1.5,overlap/Math.sqrt(terms.size+1));
    for(const pair of domains){
      const domain=pair[0],cues=pair[1];
      if(domain.test(labels))score+=cues.test(sentence)?2:cues.test(paragraph)?0.25:-3;
    }
    if(/\b(?:obsolete|archaic|rare|historical)\b/.test(labels))score-=1;
    if(/^(?:a surname|a given name)\b/.test(gloss))score-=1;
    if(recipient&&/^(?:an? |the )?(?:child|person|individual|man|woman|student|worker|someone|one who)\b/.test(gloss))score+=2;
    if(adjective||/^(?:relating to|pertaining to)\b/.test(gloss))score+=modifier?3:-1;
    for(const concept of concepts){
      if(concept.gloss.test(gloss))score+=concept.context.test(nearby)?2:concept.context.test(sentence)?1:concept.context.test(paragraph)?0.55:0;
    }
    const verb=/^(?:\([^)]*\)\s*)*(?:to\s|(?:simple\s+)?past\s+tense\b)/.test(gloss);
    if(nounUse&&!verb)score+=8;
    if(nounUse&&verb)score-=2;
    if(verbUse&&verb)score+=8;
    if(verbal&&verb)score+=1;
     if(directional&&verb&&/\b(?:look|peek|peer|gaze|glance|stare)\b/.test(gloss))score+=2;
    if(query==='get up'){
      // Prefer standing for an unqualified "get up"; waking and ascent have distinct clues.
      if(waking&&/\bbed\b/.test(gloss))score+=6;
      else if(climbing&&/\bascend\b/.test(gloss))score+=6;
      else if(!waking&&!climbing&&/\bstanding position\b/.test(gloss))score+=4;
    }
    return {sense,index,score};
  }).sort((a,b)=>b.score-a.score||a.index-b.index).map(entry=>entry.sense);
}
