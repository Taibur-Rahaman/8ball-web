import*as THREE from"three";import BallReturn from"../../balls/BallReturn.js";
let pass=0,fail=0;const ok=(n,c)=>c?pass++:(fail++,console.log("FAIL",n));
for(const portrait of[false,true])for(const z of[-4.8,0,4.8]){
 const scene=new THREE.Scene(),pockets={pocketed:new Set(),animating:new Map()},sounds=[];
 const sound={rackRoll:(...a)=>sounds.push(["roll",...a]),rackEnd:id=>sounds.push(["end",id]),rackClick:(...a)=>sounds.push(["click",...a])};
 const rack=new BallReturn({scene,gameplay:{pockets,gameplayCamera:{isPortrait:portrait}},sound,hook:false,now:()=>0});
 let now=0;rack.update(0,now); // initial restored snapshot
 const ball={number:7,mesh:new THREE.Mesh(new THREE.SphereGeometry(.14),new THREE.MeshBasicMaterial())};
 ball.mesh.position.set(2,0,z);pockets.pocketed.add(ball); // drop missed between draws
 rack.update(0,now);ok(`missed drop animates ${portrait} ${z}`,rack.entries[0].state==="under"&&!rack.entries[0].mesh.visible);
 // Step488: one slow frame is capped (no teleport); following
 // frames collect it, sound roll+end+click in sync
 rack.update(3,now+=3);
 for(let i=0;i<600&&rack.entries[0].state!=="rest";i++)rack.update(1/60,now+=1/60);
 ok(`collects external trough ${portrait} ${z}`,rack.entries[0].state==="recoil"||rack.entries[0].state==="rest");
 ok(`visible in trough ${portrait} ${z}`,rack.entries[0].mesh.visible&&Math.abs(rack.entries[0].mesh.position.z-rack.z)<.2);
 ok(`sound sync ${portrait} ${z}`,sounds.map(s=>s[0]).join(",")==="roll,end,click");
}
console.log(`Step487 ${pass}/${pass+fail}`);process.exit(fail?1:0);
