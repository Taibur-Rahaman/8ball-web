# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: gameplay-shot.spec.js >> gameplay shot >> a real mouse shot reaches the server and both clients
- Location: e2e\gameplay-shot.spec.js:2570:5

# Error details

```
Error: B is about to shoot carrying english nobody selected: {"x":0,"y":-0.900000254313151}

expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 1

  Object {
    "x": 0,
-   "y": 0,
+   "y": -0.900000254313151,
  }
```

# Test source

```ts
  4311 |                     ["B", pageB, stateB]
  4312 |                 ]) {
  4313 | 
  4314 |                     await expect
  4315 |                         .poll(
  4316 |                             async () =>
  4317 |                                 (await gameplaySnapshot(pg))
  4318 |                                     .currentPlayerId,
  4319 |                             {
  4320 |                                 message:
  4321 |                                     `${who} never adopted the ` +
  4322 |                                     "authoritative turn after shot " +
  4323 |                                     `#2 (server said ` +
  4324 |                                     `${nextAfterShot2})\n${report(st)}`,
  4325 |                                 timeout: 20_000
  4326 |                             }
  4327 |                         )
  4328 |                         .toBe(nextAfterShot2);
  4329 | 
  4330 |                 }
  4331 | 
  4332 |                 console.log(
  4333 |                     "\n[CP90 TURN AGREEMENT] " +
  4334 |                     `server nextPlayerId=${nextAfterShot2} ` +
  4335 |                     `- both clients adopted it\n`
  4336 |                 );
  4337 | 
  4338 |                 // Both pages: the leakage assertions further down
  4339 |                 // read CONTROLLER state, which turn.onShotComplete
  4340 |                 // only resets when the replay ends.
  4341 |                 await shotSettled(pageB, stateB, "B (centre)");
  4342 |                 await shotSettled(pageA, stateA, "A (centre)");
  4343 | 
  4344 |                 // ====================================
  4345 |                 // CP88 - THE RESET ASSERTIONS, RELOCATED
  4346 |                 // ====================================
  4347 |                 //
  4348 |                 // Moved here from before B's turn. A's replay of
  4349 |                 // shot #1 is now guaranteed finished:
  4350 |                 // shotSettled(pageA) above requires A out of
  4351 |                 // SHOOTING and BALLS_MOVING, which is exactly the
  4352 |                 // condition _isVisualShotActive() gates on, so the
  4353 |                 // held authoritative result has been applied and
  4354 |                 // shot.reset() + _rearmEnglishUI() have run.
  4355 |                 //
  4356 |                 // One fresh read, because drawA was captured
  4357 |                 // mid-replay and is frozen at that moment.
  4358 |                 const resetA = await englishSnapshot(pageA);
  4359 | 
  4360 |                 console.log(
  4361 |                     "\n[CP88 RESET CHECK] A after both shots\n  " +
  4362 |                     `controller=${JSON.stringify(resetA.controller)} ` +
  4363 |                     `widget=${JSON.stringify(resetA.widget)} ` +
  4364 |                     `tip=${JSON.stringify(resetA.tipTransform)}\n`
  4365 |                 );
  4366 | 
  4367 |                 // ---- THE DRAWER IS BACK AT CENTRE ----
  4368 |                 //
  4369 |                 // A is the player who dragged the tip, so A's
  4370 |                 // controller is where a leak would show regardless
  4371 |                 // of whose turn it is now.
  4372 |                 expect(
  4373 |                     resetA.controller.y,
  4374 |                     "A DREW, and the offset survived its own shot " +
  4375 |                     "- this is the sticky-english defect: " +
  4376 |                     JSON.stringify(resetA.controller)
  4377 |                 ).toBe(0);
  4378 | 
  4379 |                 expect(resetA.controller.x, "A controller x").toBe(0);
  4380 | 
  4381 |                 expect(
  4382 |                     resetA.widget,
  4383 |                     "the widget still shows the old selection - it " +
  4384 |                     `disagrees with the controller: ` +
  4385 |                     JSON.stringify(resetA)
  4386 |                 ).toEqual({ x: 0, y: 0 });
  4387 | 
  4388 |                 expect(
  4389 |                     resetA.tipTransform,
  4390 |                     "the tip indicator never returned to centre: " +
  4391 |                     String(resetA.tipTransform)
  4392 |                 ).toBe("translate(0px, 0px)");
  4393 | 
  4394 |                 // ---- THE NEXT SHOOTER CARRIES NOTHING ----
  4395 |                 //
  4396 |                 // B's own controller, BEFORE B's stroke. Sourced
  4397 |                 // from bPreShot rather than a post-shot read,
  4398 |                 // because "B was clean going in" is the claim -
  4399 |                 // reading it after the stroke would instead prove
  4400 |                 // the post-shot reset, which is a different and
  4401 |                 // weaker statement. bPreShot already carries
  4402 |                 // englishX/englishY, so this costs nothing and
  4403 |                 // keeps the original timing.
  4404 |                 expect(
  4405 |                     { x: bPreShot.englishX, y: bPreShot.englishY },
  4406 |                     "B is about to shoot carrying english nobody " +
  4407 |                     "selected: " + JSON.stringify({
  4408 |                         x: bPreShot.englishX,
  4409 |                         y: bPreShot.englishY
  4410 |                     })
> 4411 |                 ).toEqual({ x: 0, y: 0 });
       |                   ^ Error: B is about to shoot carrying english nobody selected: {"x":0,"y":-0.900000254313151}
  4412 | 
  4413 |                 // ---- 12g-3. A GENUINELY NEW AUTHORITATIVE SHOT --
  4414 |                 expect(
  4415 |                     leakShooter.broadcast.shotId,
  4416 |                     "the second shot never superseded the draw - " +
  4417 |                     "this is the same broadcast, not a new one"
  4418 |                 ).not.toBe(echoB.broadcast.shotId);
  4419 | 
  4420 |                 expect(
  4421 |                     leakShooter.broadcast.shotId,
  4422 |                     "the two browsers describe different shots"
  4423 |                 ).toBe(leakWatcher.broadcast.shotId);
  4424 | 
  4425 |                 // ---- 12a/12g-4. THE AUTHORITATIVE ENGLISH IS 0 --
  4426 |                 //
  4427 |                 // Read on BOTH pages. A never sent this shot, so
  4428 |                 // A's copy came from the server.
  4429 |                 for (const [who, s] of [
  4430 |                     ["shooter B", leakShooter],
  4431 |                     ["the opponent", leakWatcher]
  4432 |                 ]) {
  4433 | 
  4434 |                     expect(
  4435 |                         s.broadcast.englishY,
  4436 |                         `${who}: an untouched shot must be ` +
  4437 |                         "centre-ball, and the draw LEAKED into it " +
  4438 |                         "through the server. broadcast=" +
  4439 |                         JSON.stringify(s.broadcast)
  4440 |                     ).toBe(0);
  4441 | 
  4442 |                     expect(
  4443 |                         s.broadcast.englishX,
  4444 |                         `${who}: side english leaked`
  4445 |                     ).toBe(0);
  4446 | 
  4447 |                     expect(
  4448 |                         FORBIDDEN_SPIN.test(
  4449 |                             JSON.stringify(s.broadcast)),
  4450 |                         `${who}: the authoritative broadcast ` +
  4451 |                         "carries a raw angular velocity: " +
  4452 |                         JSON.stringify(s.broadcast.keys)
  4453 |                     ).toBe(false);
  4454 | 
  4455 |                 }
  4456 | 
  4457 |                 // ---- 12g-5. AND THE SERVER REALLY SIMULATED IT --
  4458 |                 //
  4459 |                 // An echo alone would be satisfied by a server
  4460 |                 // that validated the number and threw it away.
  4461 |                 // These are the fields only a completed
  4462 |                 // authoritative Rapier simulation produces.
  4463 |                 //
  4464 |                 // leakResult/leakOther were captured above, before
  4465 |                 // the replay barrier, for the CP66 reason.
  4466 |                 expect(
  4467 |                     leakResult.serverShotId,
  4468 |                     "both clients must see the same authoritative " +
  4469 |                     "second shot"
  4470 |                 ).toBe(leakOther.serverShotId);
  4471 | 
  4472 |                 expect(
  4473 |                     leakResult.serverShotId,
  4474 |                     "the second shot did not advance the counter"
  4475 |                 ).not.toBe(postA.serverShotId);
  4476 | 
  4477 |                 expect(
  4478 |                     leakOther.resultCueBall,
  4479 |                     "the authoritative result carried no cue ball " +
  4480 |                     "- the server did not simulate the second shot"
  4481 |                 ).not.toBeNull();
  4482 | 
  4483 |                 expect(
  4484 |                     leakResult.resultBallCount,
  4485 |                     "the authoritative result carried no board"
  4486 |                 ).toBeGreaterThan(0);
  4487 | 
  4488 |                 expect(
  4489 |                     Array.isArray(leakResult.pocketedBalls),
  4490 |                     "pocketedBalls must be an array"
  4491 |                 ).toBe(true);
  4492 | 
  4493 |                 expect(
  4494 |                     leakOther.gameOver,
  4495 |                     "the second shot must not end the game"
  4496 |                 ).toBe(false);
  4497 | 
  4498 |                 // The board physically moved, against the SERVER's
  4499 |                 // cue ball rather than a live mesh. Both terms are
  4500 |                 // read from A, so this is one browser's account of
  4501 |                 // two consecutive authoritative results.
  4502 |                 const leakMoved = Math.hypot(
  4503 |                     leakOther.resultCueBall.x -
  4504 |                         postA.resultCueBall.x,
  4505 |                     leakOther.resultCueBall.z -
  4506 |                         postA.resultCueBall.z
  4507 |                 );
  4508 | 
  4509 |                 expect(
  4510 |                     leakMoved,
  4511 |                     "the cue ball did not move on the second shot: " +
```