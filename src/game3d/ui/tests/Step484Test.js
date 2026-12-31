// Step484 Claude external end trough + HUD columns.
import fs from "node:fs";import path from "node:path";import{fileURLToPath}from"node:url";
import*as THREE from"three";import BallReturn from"../../balls/BallReturn.js";
import{TABLE,TABLE_VISUAL}from"../../table/PoolTable.js";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../..");
let p=0,f=0;const check=(n,c,d="")=>{c?(p++,console.log(" PASS",n)):(f++,console.log(" FAIL",n,d))};
const frameZ=-(TABLE.PLAY_LENGTH/2+TABLE.RAIL_WIDTH+TABLE_VISUAL.FRAME_WIDTH);
for(const portrait of[true,false]){
 const scene=new THREE.Scene(),pockets={pocketed:new Set(),animating:new Map()};
 const rack=new BallReturn({scene,gameplay:{pockets,gameplayCamera:{isPortrait:portrait}},hook:false,now:()=>0});
 check(`${portrait?"portrait top":"landscape left"} trough fully external, pocket clear`,
  rack.z+0.24<frameZ&&rack.group.rotation.y===0,`${rack.z} ${frameZ}`);
 const geo=new THREE.SphereGeometry(.14,8,6);
 const ball={number:7,isCueBall:false,mesh:new THREE.Mesh(geo,new THREE.MeshBasicMaterial())};
 ball.mesh.position.set(2.4,0,-4.8);pockets.animating.set(ball,{});
 let now=0;rack.update(1/60,now+=1/60);pockets.animating.delete(ball);pockets.pocketed.add(ball);
 let roll=false;for(let i=0;i<900;i++){rack.update(1/60,now+=1/60);const e=rack.entries[0];
  if(e?.state==="rolling")roll=true;if(e?.state==="rest")break;}
 const e=rack.entries[0];
 check("ball rolls along end trough, collects far end, z external",
  roll&&e.state==="rest"&&e.mesh.position.x<-1.5&&Math.abs(e.mesh.position.z-rack.z)<1e-9,
  JSON.stringify(e.mesh.position));
}
const read=x=>fs.readFileSync(path.join(ROOT,x),"utf8");
// RE-BASELINED 31 Dec: the camera makes room for the wire rack
// (balls/RackUnderTable.js), which hangs on the other end.
check("camera fits the rack + centre shift",
 /alongTable[\s\S]*margin \+ RACK_ROOM/.test(read("src/game3d/camera/GameplayCamera.js"))&&
 /const rackShift = -RACK_ROOM \/ 2;/.test(read("src/game3d/camera/GameplayCamera.js")));
check("landscape spin+fine left, power right (Claude columns)",
 /Step484 Claude landscape: spin in left column/.test(read("src/game3d/ui/CueBallEnglishUI.js"))&&
 /Step484 Claude landscape: fine aim left column/.test(read("src/game3d/ui/FineAim.js"))&&
 /Step484 Claude landscape\/PC: power right column/.test(read("src/game3d/ui/AimPowerUI.js")));
console.log(`\n${p} passed, ${f} failed`);process.exit(f?1:0);
