// Step480: Claude integrated side slider trough + Safari sizing.
// Screenshot cases: 390x664 / 420x719 / 440x763 portrait empty
// side strip, 390x844 home screen, 844x340 vs 844x342 sideways.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url"; import * as THREE from "three";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes } from "../../camera/CameraModes.js";
import { hudSafeArea } from "../../camera/hudSafeArea.js";
import BallReturn from "../../balls/BallReturn.js";
import { TABLE } from "../../table/PoolTable.js";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../..");
let passed=0,failed=0;
const check=(n,c,d="")=>{c?(passed++,console.log(" PASS",n)):(failed++,console.log(" FAIL",n,d));};
function frame(w,h){
 const cam=new THREE.PerspectiveCamera(45,w/h,1,300),gc=new GameplayCamera(cam);
 gc.setAspect(w/h); const ins=hudSafeArea(w,h); gc.setSafeArea(ins,w,h);
 const s=CAMERA_SETTINGS[CameraModes.TOP_DOWN]; cam.fov=s.fov;
 cam.position.set(0,gc._fitDistance(s.fov)*s.distanceScale,0); cam.lookAt(0,0,0);
 cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
 const hw=TABLE.PLAY_WIDTH/2+TABLE.RAIL_WIDTH+0.1, hl=TABLE.PLAY_LENGTH/2+TABLE.RAIL_WIDTH+0.1;
 const xs=[],ys=[];
 for(const x of[-hw,hw])for(const z of[-hl,hl]){const p=new THREE.Vector3(x,0,z).project(cam);xs.push((p.x+1)/2*w);ys.push((1-p.y)/2*h);}
 // trough outer edge x=2.72+apron+0.24 at z=0
 const tp=new THREE.Vector3(2.96+gc.returnApron,0,0).project(cam);
 return{ins,apron:gc.returnApron,left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys),
   w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys),troughRight:(tp.x+1)/2*w};
}
for(const[w,h,minW]of[[390,664,265],[420,719,294],[440,763,319]]){
 const f=frame(w,h), empty=(w-54)-f.troughRight;
 check(`Safari ${w}x${h}: compact reserve, table >=${minW}, trough fills strip`,
  f.ins.top===136&&f.ins.bottom===48&&f.w>=minW&&f.apron>0.8&&Math.abs(empty)<8,
  JSON.stringify({...f,empty}));
}
{const f=frame(390,844);
 check("home screen 390x844 unchanged: table 334, apron ~0",
  Math.abs(f.w-334)<1&&f.apron<0.01&&f.ins.top===181,JSON.stringify(f));}
{const a=frame(844,340),b=frame(844,342),c=frame(844,390);
 check("sideways continuous: 340->342 table does not shrink",
  b.w>=a.w-1&&a.w>520&&b.w>520,`${a.w.toFixed(1)} ${b.w.toFixed(1)}`);
 check("sideways 844x390 table 592 design columns",
  Math.abs(c.w-592)<1&&c.ins.left===112&&c.ins.right===112,JSON.stringify(c));}
// trough collect: portrait apron, ball rolls down side to slot
{
 const scene=new THREE.Scene(),pockets={pocketed:new Set(),animating:new Map()};
 const gameplay={pockets,gameplayCamera:{isPortrait:true,returnApron:1.2}};
 let now=0; const rack=new BallReturn({scene,gameplay,hook:false,now:()=>now});
 const geo=new THREE.SphereGeometry(0.14,8,6);
 const ball={number:7,isCueBall:false,mesh:new THREE.Mesh(geo,new THREE.MeshBasicMaterial())};
 ball.mesh.position.set(2.4,0,-4.8); pockets.animating.set(ball,{});
 rack.update(1/60,now+=1/60); pockets.animating.delete(ball); pockets.pocketed.add(ball);
 let sawRoll=false;
 for(let i=0;i<600;i++){rack.update(1/60,now+=1/60);const e=rack.entries[0];
  if(e&&e.state==="rolling")sawRoll=true; if(e&&e.state==="rest")break;}
 const e=rack.entries[0];
 check("pocketed ball rolls along side trough and collects at far slot",
  sawRoll&&e.state==="rest"&&Math.abs(e.mesh.position.x-rack.x)<1e-9&&
  e.mesh.position.z>1.5&&rack.apronMesh.visible,
  JSON.stringify(e.mesh.position));
}
{const hud=fs.readFileSync(path.join(ROOT,"src/game3d/ui/GameplayHUD.js"),"utf8");
 check("compact Safari HUD CSS max-height:800 present",
  /Step480 Safari portrait[\s\S]*max-height:800px/.test(hud));}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
