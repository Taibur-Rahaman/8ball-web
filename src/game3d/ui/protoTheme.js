// Step 317 (2026-12-22): first .px button and .px input/select/textarea rules removed whole (every declaration redeclared by the identical-selector rules right after the token block) and dead .px .msgs min-height:0 pruned (later .px .msgs min-height:14em wins).
// Step 293 (2026-12-22): dead fr/mb rules removed; provably selector-only in production, no dynamic construction.
// Step 295 (2026-12-22): dead short proto classes removed (dock/hero/tile/side/nav/lg/mid/glass/tl/pass/pf/pu/idx/pod/phr/pk/felt/spin/stars/flash/fn/hide/rd + orphaned fl keyframes); markup-class inventory proves none is ever assigned (Final fh-/p3d- markup replaced them), no dynamic construction.
// Wave 26: Claude prototype design system ported 100% (scoped .px, rem->em, fitProto scales like prototype fit()).
// Source: hidden_files/8BallX-prototype-claude-2026-12-17.html
// Step483 (2026-12-30): fluid-em labels <=1.2em floored with
// max(11px,Xem) here and in the per-view sheets. fitProto root
// is 9.07px at 844x390, so 1.05/1.15/1.2em computed 9.5/10.4/
// 10.9px, under Sir's 11px label floor (Step479 exemption).
// Root/artboard scaling untouched; only the small labels grow,
// and their em-sized pills/tags grow with them (reflow).
const CSS = ".px{font-family:var(--fb);color:var(--tx)} .px *{box-sizing:border-box} \n.px{--bg:#070A07;--c1:#0D120D;--c2:#161F16;--tx:#EEF1E8;--mu:#A9B2A2;--li:#C6FF5A;--l2:#9BE22D;--l3:#78B81C;--l4:#4F7D12;--go:#F7D250;--ink:#0B0F05;--rd:#FF7A7A;--ln:#283528;--ll:rgba(198,255,90,.42);--gl:rgba(247,210,80,.5);--fc:'Barlow Condensed','Arial Narrow',sans-serif;--fb:'Barlow',system-ui,sans-serif}.px button,.px input,.px select,.px textarea{font:inherit;color:inherit}.px button{border:0;background:none;padding:0;cursor:pointer;text-align:inherit}.px button:focus-visible,.px input:focus-visible,.px a:focus-visible{outline:2px solid var(--tx);outline-offset:2px}\n@media (prefers-reduced-motion:reduce){.px *,.px *::before,.px *::after{animation:none!important;transition:none!important}}.px ::-webkit-scrollbar{width:.5em;height:.5em}.px ::-webkit-scrollbar-thumb{background:rgba(198,255,90,.28)}.px .app{position:relative;width:min(100vw,112em);height:min(100dvh,56em);display:flex;flex-direction:column;background:var(--bg);overflow:hidden}.px.P .app{width:100%;height:100dvh}.px .bgx{background:radial-gradient(70% 90% at 50% -30%,rgba(198,255,90,.15),rgba(5,6,5,0) 62%),radial-gradient(50% 50% at 50% 118%,rgba(198,255,90,.12),rgba(5,6,5,0) 70%),var(--bg)}.px.P .bgx{background:radial-gradient(120% 40% at 50% -8%,rgba(198,255,90,.16),rgba(5,6,5,0) 62%),radial-gradient(90% 28% at 50% 104%,rgba(198,255,90,.1),rgba(5,6,5,0) 70%),var(--bg)}.px .ly{position:absolute;inset:0;display:flex}.px .ly.ov{align-items:center;justify-content:center;background:rgba(2,3,2,.74);animation:fd .16s}.px .ly.dr{background:rgba(2,3,2,.62);animation:fd .16s}.px .ly.dr.R{justify-content:flex-end}.px .ly.pg{flex-direction:column}.px.P .ly.ov{align-items:flex-end}\n@keyframes fd{from{opacity:0}}@keyframes up{from{transform:translateY(1.2em);opacity:0}}@keyframes inR{from{transform:translateX(3em);opacity:0}}@keyframes inL{from{transform:translateX(-3em);opacity:0}}.px .cut,.px .b,.px .sg button{--c:1em;--k:var(--ln);--f:linear-gradient(180deg,#161f16,#070a07);position:relative;isolation:isolate;clip-path:polygon(var(--c) 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%,0 var(--c));background:var(--k)}.px .cut::before,.px .b::before,.px .sg button::before{content:\"\";position:absolute;inset:1px;z-index:-1;clip-path:inherit;background:var(--f)}.px .cut.on{--k:var(--li);--f:linear-gradient(180deg,#1b2812,#070a07 75%)}.px .cut.gd{--k:var(--gl)}.px button.cut:hover,.px a.cut:hover{--k:var(--ll)}.px button.cut.on:hover{--k:var(--li)}.px .pad{padding:1.2em}.px .dlg{--c:1.4em;--k:var(--ll);--f:linear-gradient(180deg,#161f16,#070a07 9em);width:min(var(--w,46em),calc(100% - 3em));max-height:calc(100% - 1.6em);display:flex;flex-direction:column;animation:up .2s}.px.P .dlg{width:100%;max-height:93%;clip-path:polygon(1.4em 0,100% 0,100% 100%,0 100%,0 1.4em)}.px .dh{flex:none;display:flex;align-items:center;gap:.8em;padding:1.2em 1.4em .9em}.px .dh .h{--z:2.2em;flex:1;min-width:0}.px .x{width:3.4em;height:3.4em;display:grid;place-items:center;color:var(--mu);border:1px solid var(--ln);border-radius:1.2em;flex:none}.px .x:hover{color:var(--tx);border-color:var(--tx)}.px .db{flex:1;min-height:0;overflow:auto;padding:.2em 1.4em 1.4em;display:flex;flex-direction:column;gap:1.1em}.px .df{flex:none;display:flex;gap:.8em;padding:1em 1.4em 1.3em;border-top:1px solid var(--ln);flex-wrap:wrap}.px .drw{width:min(var(--w,33em),92%);height:100%;display:flex;flex-direction:column;background:linear-gradient(180deg,#161f16,#080a07);border-left:1px solid var(--ll);animation:inR .2s}.px .ly.L .drw{border-left:0;border-right:1px solid var(--ll);animation-name:inL}.px .pt{flex:none;display:flex;align-items:center;gap:1em;min-height:4.8em;padding:.5em 1.2em;border-bottom:1px solid var(--ln);background:rgba(9,11,8,.82)}.px .pt .h{--z:2.4em}.px .bk{--c:.6em;display:flex;align-items:center;gap:.3em;height:3.4em;padding:0 1em 0 .5em;font:800 1.4em/1 var(--fc);letter-spacing:.05em;text-transform:uppercase;flex:none}.px .pbd{flex:1;min-height:0;overflow:auto;padding:1.2em;display:flex;flex-direction:column;gap:1.2em}.px .pst{flex:none;padding:0 1.2em;border-bottom:1px solid var(--ln);background:rgba(9,11,8,.6)}.px.P .pt .tb{display:none}.px:not(.P) .pst{display:none}.px.P .pt .wm{display:none}.px .h{font:italic 800 var(--z,1.8em)/1 var(--fc);text-transform:uppercase;letter-spacing:.03em}.px .t{font:600 1.3em/1.35 var(--fb)}.px .sm{font-size:max(11px,1.15em)}.px .m{color:var(--mu)}.px .go{color:var(--go)}.px .lm{color:var(--li)}.px .lb{font:700 max(11px,1.15em)/1 var(--fc);letter-spacing:.08em;text-transform:uppercase;color:var(--mu)}.px .nm{font:700 1.4em/1.15 var(--fb);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.px .pl{font:inherit;color:inherit;text-decoration:underline;text-decoration-color:rgba(198,255,90,.45);text-underline-offset:.25em}.px .pl:hover{color:var(--li)}.px .big{font:italic 800 var(--z,5em)/.86 var(--fc);text-transform:uppercase;text-shadow:0 1px 0 var(--l2),0 2px 0 var(--l3),0 3px 0 var(--l4),0 .8em 1.6em rgba(0,0,0,.7)}.px .r{display:flex;align-items:center;gap:var(--g,1em)}.px .c{display:flex;flex-direction:column;gap:var(--g,1em)}.px .sb{justify-content:space-between}.px .f1{flex:1 1 0;min-width:0}.px .wr{flex-wrap:wrap}.px .ce{align-items:center;text-align:center}.px .gd2{display:grid;gap:var(--g,1em);grid-template-columns:repeat(auto-fill,minmax(var(--m,14em),1fr))}.px .two{display:grid;gap:1.2em;grid-template-columns:var(--cols,1fr 1fr);min-height:0}.px.P .two{grid-template-columns:1fr}.px .fill{flex:1;min-height:0}.px .scy{overflow:auto;min-height:0}.px .b{--c:.7em;--k:var(--ll);--f:rgba(198,255,90,.09);display:inline-flex;align-items:center;justify-content:center;gap:.6em;min-height:4em;padding:0 1.5em;font:800 1.6em/1 var(--fc);letter-spacing:.05em;text-transform:uppercase;color:var(--li);white-space:nowrap;flex:none}.px .b:hover{filter:brightness(1.12)}.px .b:active{transform:translateY(1px);filter:brightness(.9)}.px .b.l{--k:#C6FF5A;--f:linear-gradient(180deg,#D8FF8A,var(--li) 45%,var(--l2));color:var(--ink);padding-bottom:.45em}.px .b.y{--k:var(--gl);--f:rgba(247,210,80,.08);color:var(--go)}.px .b.q{--k:var(--ln);--f:rgba(237,239,232,.05);color:var(--tx)}.px .b.d{--k:rgba(255,122,122,.5);--f:rgba(255,122,122,.08);color:var(--rd)}.px .b.s{min-height:max(41px,3.2em);padding:0 1em;font-size:1.35em;--c:.5em}.px .b.s.l{padding-bottom:.3em}.px .b.w{width:100%;flex:1 1 auto}.px .c>.b.w,.px .db>.b.w,.px .pbd>.b.w,.px .emp>.b.w{flex:none}.px .b.xl{min-height:5em;font-size:2.2em;font-weight:800}.px .b[disabled],.px .b.off{--k:rgba(237,239,232,.14);--f:#0d100c;color:#8b9486;cursor:not-allowed;filter:none;transform:none;padding-bottom:0}.px .ib{--c:.7em;width:4.4em;height:4.4em;display:grid;place-items:center;flex:none}.px .pc{height:2em;padding:0 .6em;border:1px dashed var(--gl);border-radius:999px;font:700 max(11px,1.05em)/1 var(--fb);color:var(--go);white-space:nowrap;flex:none}.px .pc:hover{background:rgba(247,210,80,.1)}.px .tg{display:inline-flex;align-items:center;gap:.3em;height:1.7em;padding:0 .5em;border:1px solid var(--gl);border-radius:999px;font:700 max(11px,1.05em)/1 var(--fb);letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;color:var(--go);flex:none}.px .tg.l{background:var(--li);border-color:var(--li);color:var(--ink)}.px .tg.g{background:var(--go);border-color:var(--go);color:var(--ink)}.px .tg.m{color:var(--mu);border-color:var(--ln)}.px .tg.k{color:var(--li);border-color:var(--ll)}.px .tg.v{color:var(--rd);border-color:rgba(255,122,122,.6)}.px .tg.v::before{content:\"\";width:.6em;height:.6em;border-radius:50%;background:var(--rd);animation:bk 1.2s infinite}@keyframes bk{50%{opacity:.25}}.px .bdg{min-width:1.9em;height:1.9em;padding:0 .5em;border-radius:1em;background:var(--li);color:var(--ink);font:800 1.3em/1.9em var(--fc);text-align:center;box-shadow:0 0 0 2px var(--bg)}.px .dot{width:.8em;height:.8em;border-radius:50%;background:var(--mu);flex:none}.px .dot.on{background:var(--li);box-shadow:0 0 .6em var(--li)}.px .dot.pl2{background:var(--go)}.px .i{display:inline-block;width:var(--s,3em);height:var(--s,3em);flex:none;background-repeat:no-repeat;background-size:600% 400%;background-position:calc(var(--x)*20%) calc(var(--y)*33.3333%);filter:drop-shadow(0 .3em .4em rgba(0,0,0,.7))}.px .av{display:block;width:100%;height:100%;background-repeat:no-repeat;background-size:600% 100%;background-position:calc(var(--x)*20%) 0}.px .avw{display:block;--c:.6em;--k:var(--ll);--f:radial-gradient(circle at 50% 30%,#22301a,#070a07 75%);width:var(--s,4em);height:var(--s,4em);flex:none;padding:.2em}.px .avx{position:relative;flex:none;display:inline-flex;vertical-align:middle}.px .avx .lv{position:absolute;right:-.4em;bottom:-.3em;min-width:1.9em;height:1.6em;padding:0 .3em;background:var(--li);color:var(--ink);font:800 max(11px,1.2em)/1.6em var(--fc);text-align:center;clip-path:polygon(.4em 0,100% 0,100% 100%,0 100%,0 .4em)}.px .avx .dot{position:absolute;left:-.2em;top:-.2em;box-shadow:0 0 0 2px var(--bg)}.px .cq{display:block;width:100%;aspect-ratio:8/1;background-repeat:no-repeat;background-size:100% 600%;background-position:0 calc(var(--y)*20%);filter:drop-shadow(0 .4em .5em rgba(0,0,0,.7))}.px .vn{display:block;width:var(--s,12em);aspect-ratio:8/5;flex:none;background-repeat:no-repeat;background-size:400% 400%;background-position:calc(var(--x)*33.3333%) calc(var(--y)*33.3333%);filter:drop-shadow(0 .6em .7em rgba(0,0,0,.75))}.px .am{display:inline-flex;align-items:center;gap:.35em;font:800 var(--z,1.6em)/1 var(--fc);white-space:nowrap}.px .am .i{--s:1.15em;filter:none}.px .am.u{color:var(--go)}.px .li{display:flex;align-items:center;gap:1em;padding:.7em 1em;background:linear-gradient(180deg,#161F16,#0D120D);border:1px solid var(--ln);border-radius:1.4em;min-height:4.8em}.px .li.me{background:linear-gradient(90deg,rgba(198,255,90,.24),rgba(198,255,90,.04));box-shadow:inset 2px 0 0 var(--li)}.px .li.un{box-shadow:inset 2px 0 0 var(--go)}.px button.li{width:100%}.px button.li:hover{background:rgba(198,255,90,.1)}.px .lst{display:flex;flex-direction:column;gap:.4em}.px .rk{width:2.4em;font:800 1.9em/1 var(--fc);color:var(--mu);text-align:center;flex:none}.px .rk.t1{color:var(--go)}.px .st{display:flex;flex-direction:column;gap:.5em;padding:1em;background:linear-gradient(180deg,#161F16,#0D120D);border:1px solid var(--ln);border-radius:1.4em}.px .st b{font:800 2.2em/1 var(--fc)}.px .kv{display:flex;justify-content:space-between;align-items:center;gap:1em;padding:.75em 0;border-bottom:1px solid var(--ln)}.px .kv:last-child{border:0}.px .mt{display:grid;grid-template-columns:5.2em 1fr 2.6em;align-items:center;gap:.8em}.px .br{height:.8em;background:rgba(237,239,232,.13);transform:skewX(-18deg);overflow:hidden}.px .br>i{display:block;height:100%;width:var(--v,50%);background:linear-gradient(90deg,var(--l3),var(--li));-webkit-mask:repeating-linear-gradient(90deg,#000 0 calc(10% - 2px),transparent 0 10%);mask:repeating-linear-gradient(90deg,#000 0 calc(10% - 2px),transparent 0 10%)}.px .br.gold>i{background:linear-gradient(90deg,#c9a44a,var(--go))}.px .br.flat>i{-webkit-mask:none;mask:none}.px .in{height:4em;width:100%;min-width:0;padding:0 1.1em;background:#0D120D;border:1px solid var(--ln);border-radius:1.2em;font:600 1.4em var(--fb);color:var(--tx)}.px .in::placeholder{color:#7f887a}.px .in:focus{outline:0;border-color:var(--li)}.px textarea.in{height:7em;padding:.9em 1.1em;resize:none}.px input[type=range]{width:100%;accent-color:var(--li);height:2.4em}.px .sw{width:4.8em;height:2.6em;border-radius:1.3em;background:#1a2017;border:1px solid var(--ln);position:relative;flex:none}.px .sw::after{content:\"\";position:absolute;left:.3em;top:.3em;width:1.8em;height:1.8em;border-radius:50%;background:var(--mu);transition:.15s}.px .sw.on{background:var(--l4);border-color:var(--li)}.px .sw.on::after{left:2.5em;background:var(--li)}.px .sg{display:flex;gap:.5em;flex-wrap:wrap}.px .sg button{--c:.5em;min-height:3.6em;padding:0 1.2em;font:800 1.45em/1 var(--fc);letter-spacing:.05em;text-transform:uppercase;color:var(--mu);flex:1 1 auto;text-align:center}.px .sg button.on{--k:var(--li);--f:linear-gradient(180deg,#263a18,#10160c);color:var(--li)}.px .sg button[disabled]{color:#6f786a;cursor:not-allowed}.px .tb{display:flex;gap:.2em;overflow-x:auto;flex:none;scrollbar-width:none}.px .tb::-webkit-scrollbar{display:none}.px .tb button{flex:none;height:3.6em;padding:0 1.1em;font:800 1.5em/1 var(--fc);letter-spacing:.05em;text-transform:uppercase;color:var(--mu);border-bottom:2px solid transparent;white-space:nowrap;display:flex;align-items:center;gap:.5em}.px .tb button.on{color:var(--li);border-color:var(--li)}.px .tb button:hover{color:var(--tx)}.px .pn{display:none}.px .pn.on{display:flex;flex-direction:column;gap:1.1em;min-height:0}.px .emp{display:flex;flex-direction:column;align-items:center;gap:.8em;padding:2.4em 1em;text-align:center}.px .emp .i{--s:6em;filter:grayscale(.7) opacity(.55)}.px .sec{display:flex;align-items:center;gap:.8em}.px .sec .h{--z:1.7em}.px .sec::after{content:\"\";flex:1;height:1px;background:var(--ln);order:5}.px .sec>.pc,.px .sec>.b{order:6}.px .note{padding:.9em 1em;border-left:2px solid var(--go);background:rgba(247,210,80,.07);font:600 max(11px,1.2em)/1.4 var(--fb);color:#e9dfb8}.px .note.k{border-color:var(--li);background:rgba(198,255,90,.07);color:#dcefb9}.px .tst{position:absolute;left:50%;bottom:7.5em;transform:translateX(-50%);z-index:90;--c:.6em;--k:var(--li);--f:#0f160b;padding:1em 1.6em;font:700 1.4em/1.2 var(--fb);display:flex;gap:.7em;align-items:center;animation:up .2s;white-space:nowrap;max-width:94%}.px .home{isolation:isolate;position:absolute;inset:0;display:flex;flex-direction:column;gap:.8em;padding:1em}.px .hud{display:flex;align-items:center;gap:.8em;flex:none;height:4.6em}.px .prof{display:flex;align-items:center;gap:.9em;min-width:0}.px .pill{--c:.7em;--k:var(--gl);display:flex;align-items:center;gap:.6em;height:4.4em;padding:0 .4em 0 .7em;flex:none}.px .pill .pls{width:3.2em;height:3.2em;display:grid;place-items:center;background:rgba(198,255,90,.14);color:var(--li);clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em)}.px .pill .pls:hover{background:var(--li);color:var(--ink)}.px .tn{position:absolute;right:.6em;top:.5em;font:800 max(11px,1.15em)/1 var(--fc);color:var(--mu);z-index:3}.px .chatbar{--c:.7em;display:flex;align-items:center;gap:.8em;height:4.6em;padding:0 1em 0 .7em;width:21em;flex:none}.px.P .home{padding:.8em .9em 0;gap:.7em}.px .vcard{--c:1em;position:relative;display:flex;flex-direction:column;gap:.5em;padding:5.2em 1em 1em;margin-top:1.6em;overflow:visible;width:100%}.px .vcardw{position:relative}.px .vcardw>.vn{position:absolute;left:50%;top:-.2em;--s:11.5em;transform:translateX(-50%);z-index:2;pointer-events:none}.px .radar{position:relative;width:15em;height:15em;display:grid;place-items:center;flex:none}.px .radar::before,.px .radar::after,.px .radar i.rg{content:\"\";position:absolute;inset:0;border-radius:50%;border:1px solid var(--li);animation:rd 2.4s infinite;opacity:0}.px .radar::after{animation-delay:.8s}.px .radar i.rg{animation-delay:1.6s}@keyframes rd{0%{transform:scale(.35);opacity:.9}100%{transform:scale(1);opacity:0}}.px .dots::after{content:\"\";animation:dt 1.2s steps(4) infinite}@keyframes dt{25%{content:\".\"}50%{content:\"..\"}75%{content:\"...\"}}.px .vs{font:800 5em/1 var(--fc);color:var(--li);text-shadow:0 0 2em rgba(198,255,90,.6)}.px .clock{width:5.6em;height:5.6em;border-radius:50%;display:grid;place-items:center;font:800 2.6em/1 var(--fc);background:conic-gradient(var(--li) var(--p,70%),rgba(237,239,232,.14) 0);position:relative;flex:none}.px .clock::before{content:\"\";position:absolute;inset:.4em;border-radius:50%;background:#0a0d09}.px .clock span{position:relative}.px .msgs{flex:1;overflow:auto;display:flex;flex-direction:column;gap:.7em;padding:.2em .2em .6em}.px .msg{display:flex;gap:.8em;align-items:flex-start}.px .msg .bub{background:rgba(237,239,232,.06);padding:.6em .9em;font:600 1.3em/1.35 var(--fb);clip-path:polygon(0 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%)}.px .msg.me{flex-direction:row-reverse}.px .msg.me .bub{background:rgba(198,255,90,.16)}.px .msg .who{display:flex;align-items:center;gap:.5em;font:700 max(11px,1.15em)/1 var(--fb);color:var(--mu);margin-bottom:.3em}.px .sys{align-self:center;font:600 max(11px,1.15em)/1.2 var(--fb);color:var(--mu);padding:.3em .8em;border:1px solid var(--ln);border-radius:999px;text-align:center}.px .cin{display:flex;gap:.6em;flex:none}.px .trk2{display:flex;gap:.6em;overflow-x:auto;padding:.4em .2em 1em;scroll-snap-type:x proximity}.px .tier{flex:none;width:9em;display:flex;flex-direction:column;gap:.5em;align-items:stretch;scroll-snap-align:start}.px .tier .no{font:800 1.6em/2.4em var(--fc);text-align:center;background:rgba(237,239,232,.08)}.px .tier.done .no{background:var(--l4);color:var(--tx)}.px .tier.cur .no{background:var(--li);color:var(--ink)}.px .rw{--c:.6em;height:7.2em;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.3em;padding:.4em;position:relative}.px .rw.lk{opacity:.55}.px .rw.cl{--k:var(--li)}.px .rw .tg{position:absolute;top:.3em;right:.3em}.px .bkt{display:flex;gap:2.4em;overflow:auto;padding:.4em .2em 1em;align-items:stretch;min-height:22em}.px .rnd{display:flex;flex-direction:column;gap:1em;flex:none;width:18em}.px .mtc{--c:.6em;display:flex;flex-direction:column;position:relative}.px .mtc.mine{--k:var(--li)}.px .mtc>div{display:flex;align-items:center;gap:.6em;padding:.55em .8em;font:700 1.3em/1 var(--fb)}.px .mtc>div+div{border-top:1px solid var(--ln)}.px .mtc .wn{color:var(--li)}.px .mtc .ls{color:var(--mu)}.px .mtc b{margin-left:auto;font:800 1.5em/1 var(--fc)}.px .rnd:not(:last-child) .mtc::after{content:\"\";position:absolute;left:100%;top:50%;width:2.4em;height:1px;background:var(--ll);clip-path:none}.px .share{--c:1.4em;--k:var(--li);position:relative;width:min(100%,44em);aspect-ratio:1.91;display:flex;flex-direction:column;justify-content:space-between;padding:1.6em}.px .share .bg{position:absolute;inset:1px;z-index:-1;clip-path:inherit;background-size:cover;background-position:80% 60%}.px .share .bg::after{content:\"\";position:absolute;inset:0;background:linear-gradient(100deg,rgba(5,6,5,.92),rgba(5,6,5,.5) 55%,rgba(5,6,5,.1))}.px.P .lon{display:none!important}.px:not(.P) .pon{display:none!important}.px .gate .cin{display:none}.px .lkrow{display:none}.px .gate .lkrow{display:flex}.px .two>*{min-height:0;min-width:0}.px .pn.fill.on{flex:1;min-height:0;overflow:auto}.px .msgs{min-height:14em}.px .rnd .rm{flex:1;display:flex;flex-direction:column;justify-content:space-around;gap:1em}.px .mw{position:relative}.px .rnd:not(:last-child) .mw::after{content:\"\";position:absolute;left:100%;top:50%;width:2.4em;height:1px;background:var(--ll)}.px .mtc>div>span:not(.avx):not(.tg):not(.cut){flex:1;min-width:0}.px .lbl{position:absolute;transform:translate(-50%,-50%);padding:.3em .55em;background:rgba(5,6,5,.88);box-shadow:inset 0 0 0 1px var(--ll);font:700 max(11px,1.15em)/1.1 var(--fb);white-space:nowrap;color:var(--tx);pointer-events:none;z-index:2}.px .lbl.g{box-shadow:inset 0 0 0 1px var(--gl);color:var(--go)}.px .tl2{position:relative;display:block;width:100%;height:1.2em;background:rgba(237,239,232,.12);cursor:pointer}.px .tl2>i{position:absolute;left:0;top:0;bottom:0;width:var(--v,0%);background:linear-gradient(90deg,var(--l3),var(--li))}.px .tl2>b{position:absolute;top:-.3em;bottom:-.3em;width:2px;background:var(--go)}.px .step{display:flex;gap:1em;align-items:flex-start}.px .step>b{width:3em;height:3em;flex:none;display:grid;place-items:center;background:var(--li);color:var(--ink);font:800 1.8em/1 var(--fc);clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em)}.px .st.r{flex-direction:row}.px .pbd>:not(.fill),.px .db>:not(.fill){flex-shrink:0}.px.P .hud{flex-wrap:wrap;height:auto;row-gap:.7em;column-gap:.6em}.px.P .hud .sp{display:none}.px.P .prof{order:2;flex:1;min-width:0}.px.P .pill .lb{font-size:max(11px,1.05em);letter-spacing:.02em}.px.P .prof .br{width:9em!important}.px.P .uidb{font-size:max(11px,1.05em)}.px.P .chatbar{order:-3;flex:1 1 14em;width:auto}.px.P .chatbar{min-width:0}.px.P .radar{width:9.5em;height:9.5em}.px.P .radar .i{--s:4.4em}\n\n";
let done=false;
// Wave 26 integration corrections, appended after the
// ported sheet: rem->em inflation fixes (components that
// set their own font-size scaled their box too), tile
// title wrapping, venue thumb size, legacy wallet card
// height cap inside proto pages. See protoPage.js.
const EXTRA = `
.px .b{min-height:2.5em;padding:0 .94em;gap:.38em}
.px .b.s{min-height:2.37em;padding:0 .74em}
.px .b.xl{min-height:2.27em}

.px .bk{height:2.43em;padding:0 .71em 0 .36em;gap:.21em}
.px .sg button{min-height:2.48em;padding:0 .83em}
.px .tb button{height:2.4em;padding:0 .73em}
.px .bdg{min-width:1.46em;height:1.46em}



.px .p3d-wallet{max-height:none;overflow:visible}
.px .pbd .two{flex-shrink:0}







/* Wave 26 home-fit containment (2026-12-17 live clip):
   grid/flex children default to min-width:auto, so a wide
   tile/HUD child could force its column past the design
   box and overlap the next column instead of shrinking.
   Every home row/column child may shrink; tile content
   clips inside its own tile (no tile carries an outside
   badge, so overflow:hidden cannot cut one). */
.px .home{min-width:0;min-height:0}
.px .hud{min-width:0}
.px .hud>*{min-width:0}
.px .hud .prof{flex:0 1 auto}
.px .hud .pill{flex:0 1 auto;min-width:0;overflow:hidden}
.px .hud .pill>*{min-width:0}








/* Wave 26 round 2 Group A (2026-12-17 live QA): the port
   dropped the prototype's heading margin reset, so the
   hero h1 carried the UA .67em margin and slid under the
   PLAY NOW CTA at every landscape size (measured 33px
   overlap at 1920x1008); the venues h2 margin likewise
   inflated the centre column. Headings are gap-laid-out
   everywhere in the design, so margins are zero. */
.px h1,.px h2,.px h3{margin:0}
/* Hero stake glass must wrap inside the hero instead of
   running past its right edge (portrait clip). */





/* Tile words wrap fully; ellipsis hid TOURNAMENTS /
   PRACTICE / "Free vs computer" at design sizes. The
   tile itself still clips (containment rule above). */

/* League empty/loading line wraps in full instead of
   ellipsising ("League unavail..."). */

/* Invite: root-em box (its inline 4.2em min-height was
   scaled by the .b.s 1.35em type and overflowed the
   dock at 1280x720). */

/* Step 289 (2026-12-22): dead prototype classes pruned
   from this sheet and the quoted sheet above (selector-
   only in production, no dynamic construction); live
   rules and cascade order unchanged. */
/* Portrait dock: a fixed 4-column grid instead of the
   wrapping flex row (FRIENDS label wider than its 4.8em
   button, COLLECT/INVITE landing on stray rows).
   Row 1 Friends/Mail/League/Cues, row 2 Clubs/Collect/
   Invite (span 2), row 3 the world-chat bar full width. */





/* Wave 26 round 3 Group B (2026-12-17 live QA): the season
   pass tile clipped its label beside the tier badge
   ("SEASOI / PASS" at 1920x1008, label scrollWidth 92px in
   an 83px box). The side column is 15.5em; icon 4em +
   padding/gaps left the label+badge row 9.5em, but the
   one-line label at the side-tile 1.3em plus a BRONZE
   badge needs ~12em. Shrink this tile's icon, label and
   badge so both fit on one line, and let the row wrap
   (badge under the label) instead of clipping if a longer
   tier name ever arrives. No ellipsis, no mid-word clip. */





/* ---- Step460G FINAL ratio rule (Sir, cycle28,
   supersedes earlier portrait-lock): PC all landscape;
   phone portrait = all portrait; phone auto-rotate
   landscape = all landscape; phone desktop-site =
   landscape. Device orientation decides fully, every
   page, no mixed ratios, no sideways text. .P is set
   by fitProto from the same rule (isProtoPortrait). */
/* PC landscape ratio: page body spans the viewport width
   on every page (no centred phone column, no side void).
   Per-page wide grids live in their own sheets. */
@media (min-width:900px){
 .px.ly.pg .pbd{max-width:none}
 .px .p3d-seasons__card{max-width:none}
 .px .p3d-notifications .pbd{max-width:none}
}


/* Desktop-site / PC tall window (portrait shape, >=900
   wide): landscape layout, not the phone portrait stack.
   Home grid + floating dock mirror the landscape rules
   (HomeView/PageNav internals untouched, wrapper only). */
@media (min-width:900px) and (orientation:portrait){
 .fh{--u:min(1.185vw,1.76dvh)!important}
 .fh .fh-main{display:grid!important;
  grid-template-columns:calc(var(--u)*21) minmax(0,1fr)
   calc(var(--u)*16.6);
  grid-template-rows:calc(var(--u)*20.2) calc(var(--u)*6.2) calc(var(--u)*14);align-content:start;
  gap:calc(var(--u)*.8)}
 .fh .fh-friends{grid-column:1;grid-row:1/3}
 .fh .fh-hero{grid-column:2;grid-row:1;height:auto!important;
  min-height:0!important}
 .fh .fh-rail{display:flex!important;flex-direction:column;
  grid-column:3;grid-row:1;gap:calc(var(--u)*.8)}
 .fh .fh-modes{grid-column:2/4;grid-row:2;
  grid-template-columns:repeat(4,minmax(0,1fr))!important}
 .fh .fh-tile{flex-direction:row!important;text-align:left!important}
 .fh .fh-tile-chat{display:flex!important}
 .fh .fh-bottom{display:grid!important;grid-column:1/4;
  grid-row:3;grid-template-columns:minmax(0,1.15fr)
   minmax(0,1fr) minmax(0,1fr);gap:calc(var(--u)*.8)}
 .fh .fh-free{display:none!important}
 .fh .fh-main>*,.fh .fh-modes>*,.fh .fh-bottom>*{min-width:0}
 .fh .fh-ftabs{display:flex;gap:calc(var(--u)*1.2);align-items:center}
 .fh .fh-friends .fh-online{margin-left:auto}
 .fh .fh-tabs{width:min(860px,calc(100% - 24px))!important;
  margin:0 auto 8px!important;height:56px!important;
  border-radius:18px!important;padding:0 10px 4px!important;
  border:1px solid rgba(198,255,90,.32)!important;
  box-sizing:border-box!important;gap:2px!important}
 .fh .fh-tab{flex-direction:row!important;gap:7px!important;
  height:48px!important;min-height:48px!important}
 .fh .fh-tab-play{margin-top:-16px!important;height:64px!important;
  min-height:64px!important;flex-direction:row!important;
  gap:8px!important}/* Step460N identical dock, desktop-site too */
 .p3d-pagenav{left:50%!important;right:auto!important;
  transform:translateX(-50%)!important;
  width:min(860px,calc(100% - 24px))!important;height:56px!important;
  bottom:8px!important;border-radius:18px!important;
  padding:0 10px 4px!important;gap:2px!important;
  border:1px solid rgba(198,255,90,.32)!important;
  box-sizing:border-box!important}
 .p3d-pagenav__item{flex-direction:row!important;gap:7px!important;
  height:48px!important;min-height:48px!important}
 .p3d-pagenav__item--play{margin-top:-16px!important;
  height:64px!important;min-height:64px!important;gap:8px!important}/* Step460N raised centre PLAY, same as PageNav landscape */
 .mp-practice-nav{left:50%!important;right:auto!important;
  transform:translateX(-50%)!important;
  width:min(860px,calc(100% - 24px))!important;height:56px!important;
  bottom:8px!important;border-radius:18px!important;
  padding:0 10px 4px!important;gap:2px!important;
  border:1px solid rgba(198,255,90,.32)!important;
  box-sizing:border-box!important}
 .mp-practice-nav__item{flex-direction:row!important;gap:7px!important;
  height:48px!important;min-height:48px!important}
 .mp-practice-nav__item--play{margin-top:-16px!important;
  height:64px!important;min-height:64px!important;gap:8px!important}/* Step460N raised centre PLAY */
}

`;

export function ensureProtoTheme(){ if(done||typeof document==='undefined')return; const st=document.createElement('style'); if(st.dataset)st.dataset.protoTheme='1'; done=true; st.textContent=CSS+EXTRA; document.head.appendChild(st); }
// Prototype fit(): the design box is 80em x 43em, so the
// root font is the largest size whose box still fits the
// space actually available. Pure, so tests can pin it:
// 1920x1008 -> 23.44px (80em = 1875px <= 1920), never a
// size whose 80em design width exceeds the container.
// Step460G FINAL ratio rule: orientation decides.
// Portrait ONLY for a phone held portrait (w<h, w<=600).
// Phone rotated landscape (844x390), PC any window
// >=900 wide or landscape, and phone desktop-site
// (layout viewport ~980 wide, short edge >520) are all
// the landscape layout. No mixed ratios.
export function isProtoPortrait(w,h){
    if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)
        return false;
    return w<h&&w<=600;
}
export function protoFontSize(w,h){
    if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return null;
    return isProtoPortrait(w,h)
        ? Math.max(6,Math.min(16,w*.029))
        : Math.max(7,Math.min(24,w/80,h/43));
}
// Stage roots (.app home wrap, .ly pages/layers, the
// popups layer) are sized BY their container (100% /
// inset:0), so their own box IS the available space and
// the fit must scale from it, not from the window: a
// capped card inside a bigger window otherwise gets a
// font scaled for the window and clips at the card edge
// (2026-12-17 live defect). Component roots (.hud,
// .drw, embedded chat) are em-sized FROM the font, so
// measuring them would feed back and shrink them; those
// keep the prototype's window fit. A stage root with no
// box yet (pre-mount / display:none) also falls back to
// the window, and watchProtoFit re-fits once it is sized.
// Nested .px stages (popups inside the home wrap) measure
// the same box and set the same px font, so em sizes do
// not compound.
function isProtoStage(el){
    const c=el&&el.classList;
    return !!(c&&typeof c.contains==='function'&&
        (c.contains('app')||c.contains('ly')||
         c.contains('px-popups')));
}
export function fitProto(el){
    if(!el||typeof window==='undefined')return;
    let w=window.innerWidth,h=window.innerHeight;
    if(isProtoStage(el)&&el.clientWidth>0&&el.clientHeight>0){
        w=el.clientWidth; h=el.clientHeight;
    }
    const size=protoFontSize(w,h);
    if(size===null)return;
    if(el.classList&&typeof el.classList.toggle==='function'){
        el.classList.toggle('P',isProtoPortrait(w,h));
    }
    // Only write on change: a ResizeObserver watching this
    // element must not loop on its own font writes.
    const px=size+'px';
    if(el.style&&el.style.fontSize!==px)el.style.fontSize=px;
}
export function watchProtoFit(el){
    fitProto(el);
    if(typeof window==='undefined')return ()=>{};
    const f=()=>fitProto(el);
    window.addEventListener('resize',f);
    // Container resizes that are not window resizes (mount
    // after construction, card/overlay sizing, dvh shifts)
    // re-fit too; the observer's first callback also covers
    // the post-mount size. Guarded: fake DOMs in tests and
    // older engines simply keep the resize listener.
    let ro=null;
    if(typeof ResizeObserver!=='undefined'&&el&&
       typeof el==='object'){
        try{ ro=new ResizeObserver(f); ro.observe(el); }
        catch{ ro=null; }
    }
    if(typeof requestAnimationFrame==='function'){
        requestAnimationFrame(f);
    }
    return ()=>{
        window.removeEventListener('resize',f);
        if(ro)ro.disconnect();
    };
}
