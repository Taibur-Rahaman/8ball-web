// Step480: Claude integrated side slider trough + Safari sizing.
// Screenshot cases: 390x664 / 420x719 / 440x763 portrait empty
// side strip, 390x844 home screen, 844x340 vs 844x342 sideways.
//
// Step486 re-baseline (2026-12-30): Step484 deliberately replaced
// the Step480 side apron trough with an external end trough
// (z=-5.70 beyond the foot frame; landscape left vertical,
// portrait top horizontal) and retired the apron
// (GameplayCamera.returnApron hard 0, BallReturn apronMesh
// hidden). The camera now fits the trough extent (+0.66u,
// centre shift 0.33u), so the table is a little smaller in
// every case below and the portrait empty side strip (~84px)
// is back by that design. Step484Test pins the trough itself;
// this suite keeps guarding the Safari sizing reserves and
// pins the new table sizes / strip so they cannot drift
// silently. No check below was weakened: reserves unchanged,
// sizes pinned to the Step484 design values.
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
 // Step486 (2026-12-30): apron retired by Step484, so this
 // projects the table's right edge (x=2.96, apron 0); "empty"
 // below is the deliberate portrait side strip beside it.
 const tp=new THREE.Vector3(2.96+gc.returnApron,0,0).project(cam);
 return{ins,apron:gc.returnApron,left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys),
   w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys),troughRight:(tp.x+1)/2*w};
}
// Step486 (2026-12-30): table minima re-baselined 265/294/319
// -> 250/279/302 (actual 251.3/280.1/303.1) for the Step484
// trough fit; apron>0.8 + strip-filled replaced by apron===0
// and the deliberate ~84px strip pinned both ways (76..92),
// so a silent layout drift either way fails. Safari reserves
// (top 136, bottom 48) unchanged and still pinned exact.
for(const[w,h,minW]of[[390,664,250],[420,719,279],[440,763,302]]){
 const f=frame(w,h), empty=(w-54)-f.troughRight;
 check(`Safari ${w}x${h}: compact reserve, table >=${minW}, apron retired, ~84px strip by Step484 design`,
  f.ins.top===136&&f.ins.bottom===48&&f.w>=minW&&f.apron===0&&empty>76&&empty<92,
  JSON.stringify({...f,empty}));
}
// Step486 (2026-12-30): home-screen table 334 -> ~315
// (actual 314.7) for the Step484 trough fit; apron ~0 and
// top reserve 181 unchanged.
{const f=frame(390,844);
 check("home screen 390x844 Step484 fit: table 315, apron ~0",
  Math.abs(f.w-315)<1&&f.apron<0.01&&f.ins.top===181,JSON.stringify(f));}
{const a=frame(844,340),b=frame(844,342),c=frame(844,390);
 check("sideways continuous: 340->342 table does not shrink",
  b.w>=a.w-1&&a.w>520&&b.w>520,`${a.w.toFixed(1)} ${b.w.toFixed(1)}`);
 // Step486 (2026-12-30): sideways table 592 -> ~584
 // (actual 584.3) for the Step484 trough fit; design
 // columns 112/112 unchanged and still pinned exact.
 check("sideways 844x390 table 584 design columns",
  Math.abs(c.w-584)<1&&c.ins.left===112&&c.ins.right===112,JSON.stringify(c));}
// trough collect: Step486 (2026-12-30) — Step484 external end
// trough replaces the portrait side apron: ball enters at +X,
// rolls along z=rack.z (-5.70, beyond the foot frame) and
// collects at the far -X slot; apron mesh stays hidden even
// though the mock camera still claims returnApron 1.2.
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
 check("pocketed ball rolls along external end trough and collects at far -X slot, apron hidden",
  sawRoll&&e.state==="rest"&&e.mesh.position.x<-1.5&&
  Math.abs(e.mesh.position.z-rack.z)<1e-9&&!rack.apronMesh.visible,
  JSON.stringify(e.mesh.position));
}
{const hud=fs.readFileSync(path.join(ROOT,"src/game3d/ui/GameplayHUD.js"),"utf8");
 check("compact Safari HUD CSS max-height:800 present",
  /Step480 Safari portrait[\s\S]*max-height:800px/.test(hud));}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
