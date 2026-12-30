import assert from 'node:assert';
import {freshAdaptiveState,recordAdaptiveMatch,skillForNextMatch,ADAPTIVE_SKILL_CEILING} from '../practice/adaptivePractice.js';
let s=freshAdaptiveState('ADAPTIVE_10');
// win match1 -> ceiling matches2-10
let r=recordAdaptiveMatch(s,'ADAPTIVE_10',true);s=r.state;
assert.equal(skillForNextMatch(s,'ADAPTIVE_10'),ADAPTIVE_SKILL_CEILING);
for(let i=0;i<8;i++){r=recordAdaptiveMatch(s,'ADAPTIVE_10',false);s=r.state;assert.equal(skillForNextMatch(s,'ADAPTIVE_10'),ADAPTIVE_SKILL_CEILING);}
r=recordAdaptiveMatch(s,'ADAPTIVE_10',false);s=r.state; // match10 completes
assert.equal(s.blockMatches,0);assert.equal(s.blockHumanWins,0);
assert.ok(skillForNextMatch(s,'ADAPTIVE_10')<ADAPTIVE_SKILL_CEILING);
// no win: easing spread by match10
s=freshAdaptiveState('ADAPTIVE_10');let skills=[skillForNextMatch(s,'ADAPTIVE_10')];
for(let i=0;i<9;i++){s=recordAdaptiveMatch(s,'ADAPTIVE_10',false).state;skills.push(skillForNextMatch(s,'ADAPTIVE_10'));}
assert.ok(skills[9]<skills[0]-0.4,skills.join(','));
// One/Two unaffected by block fields
for(const id of ['ADAPTIVE_40','ADAPTIVE_30']){let x=freshAdaptiveState(id);x=recordAdaptiveMatch(x,id,true).state;assert.ok(skillForNextMatch(x,id)<ADAPTIVE_SKILL_CEILING);}
console.log('Step489HigherBlockTest PASS');
// isolation: separate keys/state per adaptive model; Easy/Medium/Hard fixed levels record nothing
import {createAdaptiveStore} from '../practice/adaptivePractice.js';
let mem={};const io={getItem:k=>mem[k]??null,setItem:(k,v)=>mem[k]=v};
const store=createAdaptiveStore(io);
store.record('ADAPTIVE_10',true);store.record('ADAPTIVE_10',false);
assert.equal(store.load('ADAPTIVE_40').matches,0);
assert.equal(store.load('ADAPTIVE_30').matches,0);
store.record('ADAPTIVE_40',true);
assert.equal(store.load('ADAPTIVE_10').matches,2);
assert.equal(store.load('ADAPTIVE_30').matches,0);
console.log('isolation PASS');
