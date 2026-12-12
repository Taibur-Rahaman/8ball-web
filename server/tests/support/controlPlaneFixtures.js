// ============================================================
// CONTROL-PLANE FIXTURES - TEST SUPPORT - CP246
// ============================================================
//
// The chain builders CP245 proved, lifted out of that suite so a
// second suite can use them without a second, subtly different
// copy.
//
// ---- WHY THIS IS AN EXTRACTION AND NOT A REWRITE ----
//
// CP246 needs the same seven-node chain CP245 needed. A first
// attempt at re-deriving it by hand failed on
// `pad_evidence_identity_is_sha256` within minutes - the
// evidence identity is a 64-character digest, not a label - and
// that is exactly the class of mistake a second copy invites.
// Every builder here is byte-for-byte the one CP245's suite
// runs, with only the bound variables (`q`, `db`, `nextId`)
// turned into parameters.
//
// ---- TEST-ONLY, AND STRUCTURALLY SO ----
//
// This module lives under server/tests/ and is imported by
// nothing outside it. It writes SCRATCH artifacts directly,
// around the services, because CP245 established the reason:
// this is a suite about artifacts that became wrong AFTER they
// were written, and a service refuses to write most of them at
// all. CP243 and CP244 are where the services are driven.
//
// It creates no PRODUCTION row and cannot: CP239-CP242's
// production locks make a PRODUCTION artifact impossible to
// write, and every scope this module hands out is SCRATCH.
//
// It imports no activation service, no NetworkRegistry mutator,
// no provider writer, no rail. It inserts rows and reads them
// back.

/** A 64-character digest-shaped string from one character. */
export const digest = (c) => String(c).repeat(64).slice(0, 64);

/** The scope every fixture uses unless a test overrides it. */
export const SCRATCH_SCOPE = Object.freeze({
    environment: "SCRATCH",
    direction: "DEPOSIT",
    network: "USDT_TRON",
    provider: "SYNTHETIC_PROVIDER"
});

/**
 * Binds the builders to one suite's database handle.
 *
 * @param {object} deps
 * @param {object} deps.db a pg Pool for the scratch database
 * @param {Function} deps.nextId a unique correlation-id source
 * @param {string} [deps.prefix] username prefix, so two suites
 *   running against one database cannot collide
 */
export function controlPlaneFixtures({ db, nextId, prefix = "cp" }) {

    const q = async (sql, args = []) =>
        (await db.query(sql, args)).rows;

    let serial = 0;

    const makeUser = async () => {
        serial += 1;
        const name = `${prefix}_${serial}_` +
            `${Math.floor(Math.random() * 1e6)}`;
        return (await q(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1,$2,'x') RETURNING id`,
            [name, `${name}@example.test`]))[0].id;
    };

    const scopeOf = (over = {}) =>
        Object.freeze({ ...SCRATCH_SCOPE, ...over });

    const grant = async (table, capability, holder,
        over = SCRATCH_SCOPE, seconds = 30 * 86_400) =>
        (await q(
            `INSERT INTO ${table}
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,
                     now() + ($8 || ' seconds')::interval)
             RETURNING id`,
            [holder, capability, over.environment, over.direction,
                over.network, over.provider, await makeUser(),
                String(seconds)]))[0].id;

    /** A whole seven-node chain, written directly. */
    const buildChain = async (over = SCRATCH_SCOPE) => {
        const P = await makeUser();
        const A = await makeUser();
        const O = await makeUser();
        const E = await makeUser();

        const provisioning = await grant(
            "production_approval_provisioning_authorities",
            "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER", P, over);

        const approval = (await q(
            `INSERT INTO production_approval_authorities
             (user_id, capability, environment, direction,
              network, provider, granted_by, expires_at,
              provisioned_by)
             VALUES ($1,'PRODUCTION_ACTIVATION_APPROVER',
                     $2,$3,$4,$5,$6,
                     now() + interval '30 days', $7)
             RETURNING id`,
            [A, over.environment, over.direction, over.network,
                over.provider, P, provisioning]))[0].id;

        const decision = (await q(
            `INSERT INTO production_approval_decisions
             (authority_id, approver_id, decision, environment,
              direction, network, provider, evidence_identity,
              evidence_digest, eligibility_state,
              verification_status, correlation_id)
             VALUES ($1,$2,'APPROVED',$3,$4,$5,$6,$7,$8,
                     'ACTIVATION_ELIGIBLE','VALID',$9)
             RETURNING id, evidence_identity`,
            [approval, A, over.environment, over.direction,
                over.network, over.provider,
                digest("a"), digest("b"), nextId()]))[0];

        const activation = await grant(
            "production_activation_authorities",
            "PRODUCTION_ACTIVATION_OPERATOR", O, over);

        const identity = digest("c");

        const handoff = (await q(
            `INSERT INTO production_activation_handoffs
             (decision_id, activation_authority_id, requested_by,
              environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, state, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,'ELIGIBLE',$10)
             RETURNING id`,
            [decision.id, activation, O, over.environment,
                over.direction, over.network, over.provider,
                identity, decision.evidence_identity,
                nextId()]))[0].id;

        const executor = await grant(
            "production_activation_executor_authorities",
            "PRODUCTION_ACTIVATION_EXECUTOR", E, over);

        return Object.freeze({
            P, A, O, E, provisioning, approval, decision,
            activation, handoff, executor, identity, scope: over
        });
    };

    /** Gives a handoff its audit row, so MISSING_AUDIT is quiet. */
    const auditHandoff = async (chain) => {
        await q(
            `INSERT INTO production_activation_handoff_audit
             (handoff_id, decision_id, activation_authority_id,
              provisioner_id, approver_id, activation_operator_id,
              event, environment, direction, network, provider,
              decision_identity, evidence_identity,
              current_evidence_identity, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,'HANDOFF_ELIGIBLE',
                     $7,$8,$9,$10,$11,$12,$12,$13)`,
            [chain.handoff, chain.decision.id, chain.activation,
                chain.P, chain.A, chain.O,
                chain.scope.environment, chain.scope.direction,
                chain.scope.network, chain.scope.provider,
                chain.identity, chain.decision.evidence_identity,
                nextId()]);
        return chain;
    };

    /**
     * Gives an execution its audit row.
     *
     * The mirror of auditHandoff, for the second MISSING_AUDIT
     * detector. CP245 never needed it because its execution
     * fixtures were all meant to be found; CP246 needs a quiet
     * execution to prove a finding DISAPPEARS.
     */
    // The shape is MEASURED, not guessed. The execution audit
    // carries a NOT NULL foreign key to the HANDOFF audit row -
    // which is CP243's finding that the audit chain is itself a
    // chain - and it names all four people separately, because
    // six pairwise CHECKs enforce the separation of duties in
    // the evidence rather than only in the code. So this writes
    // the handoff audit first when there is not one already.
    const auditExecution = async (chain, executionId) => {
        const existing = (await q(
            `SELECT id FROM production_activation_handoff_audit
             WHERE handoff_id = $1 LIMIT 1`, [chain.handoff]))[0];
        if (!existing) {
            await auditHandoff(chain);
        }
        const handoffAudit = (await q(
            `SELECT id FROM production_activation_handoff_audit
             WHERE handoff_id = $1 LIMIT 1`, [chain.handoff]))[0];
        await q(
            `INSERT INTO production_activation_execution_audit
             (execution_id, handoff_audit_id, handoff_id,
              decision_id, executor_authority_id, provisioner_id,
              approver_id, activation_operator_id, executor_id,
              event, outcome, environment, direction, network,
              provider, decision_identity, evidence_identity,
              current_evidence_identity, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
                     'EXECUTION_REFUSED','NOT_IMPLEMENTED',
                     $10,$11,$12,$13,$14,$15,$15,$16)`,
            [executionId, handoffAudit.id, chain.handoff,
                chain.decision.id, chain.executor,
                chain.P, chain.A, chain.O, chain.E,
                chain.scope.environment, chain.scope.direction,
                chain.scope.network, chain.scope.provider,
                chain.identity, chain.decision.evidence_identity,
                nextId()]);
        return executionId;
    };

    /**
     * An execution, written around the trigger on purpose.
     *
     * The trigger is disabled inside a transaction and the
     * transaction is committed, so the DISABLE is scoped to that
     * one statement's lock and the table is left as it was.
     */
    const plantExecution = async (chain, over = {}) => {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_activation_executions
                 DISABLE TRIGGER pae_needs_handoff`);
            const id = (await client.query(
                `INSERT INTO production_activation_executions
                 (handoff_id, decision_id, executor_authority_id,
                  executed_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, outcome,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,
                         'NOT_IMPLEMENTED',$11)
                 RETURNING id`,
                [over.handoffId ?? chain.handoff,
                    over.decisionId ?? chain.decision.id,
                    over.executorAuthorityId ?? chain.executor,
                    over.executedBy ?? chain.E,
                    chain.scope.environment,
                    chain.scope.direction,
                    over.network ?? chain.scope.network,
                    chain.scope.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()])).rows[0].id;
            await client.query("COMMIT");
            return id;
        } finally {
            await client.query("ROLLBACK").catch(() => undefined);
            client.release();
        }
    };

    /** A handoff, written around the trigger on purpose. */
    const plantHandoff = async (chain, over = {}) => {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(
                `ALTER TABLE production_activation_handoffs
                 DISABLE TRIGGER pah_needs_decision`);
            const id = (await client.query(
                `INSERT INTO production_activation_handoffs
                 (decision_id, activation_authority_id,
                  requested_by, environment, direction, network,
                  provider, decision_identity, evidence_identity,
                  current_evidence_identity, state,
                  correlation_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,
                         'ELIGIBLE',$10)
                 RETURNING id`,
                [over.decisionId ?? chain.decision.id,
                    over.authorityId ?? chain.activation,
                    over.requestedBy ?? chain.O,
                    chain.scope.environment,
                    chain.scope.direction,
                    over.network ?? chain.scope.network,
                    chain.scope.provider, chain.identity,
                    chain.decision.evidence_identity,
                    nextId()])).rows[0].id;
            await client.query("COMMIT");
            return id;
        } finally {
            await client.query("ROLLBACK").catch(() => undefined);
            client.release();
        }
    };

    const revoke = async (table, id) => q(
        `UPDATE ${table}
         SET status = 'REVOKED', revoked_at = now(),
             revoked_by = granted_by
         WHERE id = $1`, [id]);

    /**
     * Un-revokes an authority.
     *
     * CP246 needs a finding to DISAPPEAR, which means putting an
     * authority back. The lifecycle services refuse this - a
     * revocation is terminal, and CP238's whole point is that it
     * is - so this is a raw UPDATE, and it is exactly the kind
     * of write-around-the-service that MISSING_AUDIT exists to
     * notice. Tests that use it say so.
     */
    const restore = async (table, id) => q(
        `UPDATE ${table}
         SET status = 'ACTIVE', revoked_at = NULL,
             revoked_by = NULL
         WHERE id = $1`, [id]);

    return {
        makeUser, grant, scopeOf, buildChain, auditHandoff,
        auditExecution, plantExecution, plantHandoff, revoke,
        restore, digest, SCRATCH_SCOPE
    };

}

export default controlPlaneFixtures;
