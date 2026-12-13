# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: cp342-four-shot-english.spec.js >> CP342 english isolation >> CP342 four-shot English isolation — A to B to A to B
- Location: e2e\cp342-four-shot-english.spec.js:298:5

# Error details

```
Error: B: selecting FOLLOW left english at zero - the gesture did not take
[B] crashed=false pageerrors=0 consoleErrors=0

expect(received).toBe(expected) // Object.is equality

Expected: false
Received: true
```

# Test source

```ts
  362 | 
  363 |             // ====================================================
  364 |             // The run
  365 |             // ====================================================
  366 | 
  367 |             const openingA = await waitForTurn(A);
  368 | 
  369 |             expect(
  370 |                 openingA.isMyTurn,
  371 |                 "A is not the opening shooter; this spec is " +
  372 |                 "written A -> B -> A -> B and the seat order came " +
  373 |                 "out the other way\n" + report(stateA)
  374 |             ).toBe(true);
  375 | 
  376 |             let serverShotId = null;
  377 |             let previousAuthoritative = null;
  378 |             let previousShooterLabel = null;
  379 | 
  380 |             const observed = [];
  381 |             let extraShots = 0;
  382 | 
  383 |             for (const shot of SHOTS) {
  384 | 
  385 |                 const shooter = shot.who === "A" ? A : B;
  386 |                 const other = shot.who === "A" ? B : A;
  387 | 
  388 |                 // ---- THE HANDOVER CHECKS ----
  389 |                 //
  390 |                 // Read BEFORE this shooter selects anything, so
  391 |                 // they describe what the client was holding when
  392 |                 // the turn arrived.
  393 |                 const live = await englishSnapshot(shooter.page);
  394 | 
  395 |                 const liveController = vec(live.controller);
  396 |                 const liveWidget = vec(live.widget);
  397 | 
  398 |                 if (shot.n > 1) {
  399 | 
  400 |                     console.log(
  401 |                         `\n[CP342 TURN${shot.n} START]\n` +
  402 |                         `${shooter.label} live=` +
  403 |                         `${show(liveController)} ` +
  404 |                         `widget=${show(liveWidget)}`);
  405 | 
  406 |                     expect(
  407 |                         isZero(liveController),
  408 |                         `${shooter.label} did not start its turn at ` +
  409 |                         `zero english: controller=` +
  410 |                         `${show(liveController)}\n` +
  411 |                         report(shooter.state)
  412 |                     ).toBe(true);
  413 | 
  414 |                     expect(
  415 |                         isZero(liveWidget),
  416 |                         `${shooter.label}'s english WIDGET did not ` +
  417 |                         `reset: ${show(liveWidget)}\n` +
  418 |                         report(shooter.state)
  419 |                     ).toBe(true);
  420 | 
  421 |                     // The invariant, stated exactly as the brief
  422 |                     // does: it applies only when the previous
  423 |                     // authoritative english was non-zero, because
  424 |                     // {0,0} == {0,0} is not evidence of a leak.
  425 |                     if (!isZero(previousAuthoritative)) {
  426 | 
  427 |                         expect(
  428 |                             same(previousAuthoritative,
  429 |                                 liveController),
  430 |                             `${shooter.label} INHERITED ` +
  431 |                             `${previousShooterLabel}'s ` +
  432 |                             `authoritative english ` +
  433 |                             `${show(previousAuthoritative)} as its ` +
  434 |                             `own live value\n` +
  435 |                             report(shooter.state)
  436 |                         ).toBe(false);
  437 | 
  438 |                     }
  439 | 
  440 |                 }
  441 | 
  442 |                 // ---- SELECT ----
  443 |                 await selectEnglish(
  444 |                     shooter.page, shot.ux, shot.uy, shooter.state);
  445 | 
  446 |                 const selectedSnap =
  447 |                     await englishSnapshot(shooter.page);
  448 | 
  449 |                 const selected = vec(selectedSnap.controller);
  450 | 
  451 |                 expect(
  452 |                     selected,
  453 |                     `${shooter.label}: no controller english after ` +
  454 |                     `selecting ${shot.name}\n${report(shooter.state)}`
  455 |                 ).not.toBeNull();
  456 | 
  457 |                 expect(
  458 |                     isZero(selected),
  459 |                     `${shooter.label}: selecting ${shot.name} left ` +
  460 |                     `english at zero - the gesture did not take\n` +
  461 |                     report(shooter.state)
> 462 |                 ).toBe(false);
      |                   ^ Error: B: selecting FOLLOW left english at zero - the gesture did not take
  463 | 
  464 |                 // The selection is in the intended direction, not
  465 |                 // merely non-zero. Without this a widget that
  466 |                 // always produced the same vector would pass.
  467 |                 expect(
  468 |                     shot.expect(selected),
  469 |                     `${shooter.label}: ${shot.name} produced ` +
  470 |                     `${show(selected)}, which is not in the ` +
  471 |                     `expected direction`
  472 |                 ).toBe(true);
  473 | 
  474 |                 // ---- SHOOT ----
  475 |                 const { shooterSnap, otherSnap } =
  476 |                     await playShot(shooter, other, serverShotId);
  477 | 
  478 |                 const shooterBroadcast = shooterSnap.broadcast;
  479 |                 const otherBroadcast = otherSnap.broadcast;
  480 | 
  481 |                 expect(
  482 |                     shooterBroadcast,
  483 |                     `${shooter.label}: no authoritative broadcast`
  484 |                 ).not.toBeNull();
  485 | 
  486 |                 expect(
  487 |                     otherBroadcast,
  488 |                     `${other.label}: no authoritative broadcast - ` +
  489 |                     `the opponent never received the shot`
  490 |                 ).not.toBeNull();
  491 | 
  492 |                 const authShooter = vec(shooterBroadcast);
  493 |                 const authOther = vec(otherBroadcast);
  494 | 
  495 |                 console.log(
  496 |                     `\n[CP342 SHOT${shot.n}]\n` +
  497 |                     `selected=${show(selected)} (${shot.name})\n` +
  498 |                     `authoritative=${show(authShooter)}\n` +
  499 |                     `A=${show(shot.who === "A"
  500 |                         ? authShooter : authOther)}\n` +
  501 |                     `B=${show(shot.who === "B"
  502 |                         ? authShooter : authOther)}\n` +
  503 |                     `serverShotId=${shooterBroadcast.serverShotId}`);
  504 | 
  505 |                 // ---- THE AUTHORITATIVE ASSERTIONS ----
  506 | 
  507 |                 expect(
  508 |                     same(authShooter, selected),
  509 |                     `${shooter.label}: the server's english ` +
  510 |                     `${show(authShooter)} does not match what ` +
  511 |                     `${shooter.label} selected ${show(selected)}`
  512 |                 ).toBe(true);
  513 | 
  514 |                 // The strong one: this browser sent nothing, so
  515 |                 // its copy can only have come from the server.
  516 |                 expect(
  517 |                     same(authOther, selected),
  518 |                     `${other.label} received english ` +
  519 |                     `${show(authOther)} but ${shooter.label} sent ` +
  520 |                     `${show(selected)} - the two clients do not ` +
  521 |                     `agree on the authoritative value`
  522 |                 ).toBe(true);
  523 | 
  524 |                 // ---- ID MONOTONICITY, BOTH CLIENTS ----
  525 | 
  526 |                 expect(
  527 |                     otherBroadcast.serverShotId,
  528 |                     `the clients disagree on serverShotId: ` +
  529 |                     `${shooter.label}=` +
  530 |                     `${shooterBroadcast.serverShotId} ` +
  531 |                     `${other.label}=${otherBroadcast.serverShotId}`
  532 |                 ).toBe(shooterBroadcast.serverShotId);
  533 | 
  534 |                 expect(
  535 |                     typeof shooterBroadcast.serverShotId
  536 |                 ).toBe("number");
  537 | 
  538 |                 if (serverShotId !== null) {
  539 | 
  540 |                     expect(
  541 |                         shooterBroadcast.serverShotId,
  542 |                         `serverShotId did not advance: was ` +
  543 |                         `${serverShotId}, now ` +
  544 |                         `${shooterBroadcast.serverShotId}`
  545 |                     ).toBeGreaterThan(serverShotId);
  546 | 
  547 |                 }
  548 | 
  549 |                 expect(
  550 |                     typeof shooterBroadcast.shotId
  551 |                 ).not.toBe("undefined");
  552 | 
  553 |                 assertClean(clients, `after shot ${shot.n}`);
  554 | 
  555 |                 // ---- NO LOCAL AUTHORITY ----
  556 |                 //
  557 |                 // The authoritative result must have come from the
  558 |                 // server, and the proof is that the OPPONENT holds
  559 |                 // the same serverShotId - a locally-simulated shot
  560 |                 // cannot produce one on a browser that never sent
  561 |                 // anything. Asserted above; recorded here so the
  562 |                 // requirement is not merely implied.
```