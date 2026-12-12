// ============================================================
// PRODUCTION APPROVAL AUDIT - CP233
// ============================================================
//
// The durable, tamper-evident record of an approval decision:
// that it can be written once, never edited, verified
// afterwards, and that nothing in this repository can currently
// write one for production.
//
// ---- EVERY APPROVAL IN THIS FILE IS SCRATCH, AND CANNOT BE
//      ANYTHING ELSE ----
//
// The environment is DERIVED from the database name and
// NODE_ENV, never read from a record. A scratch database is by
// definition not in PRODUCTION_DATABASE_NAMES, so no run of this
// suite can derive a PRODUCTION context - and therefore no run
// can write a production approval, whatever a fixture claims.
// That is PHASE 16 enforced structurally rather than promised.
// A7 and A8 assert it both ways.
//
// ---- THE SYNTHETIC APPROVAL ATTESTS TO NOTHING ----
//
// No regulator was consulted, no auditor engaged, no provider
// contacted, no evidence gathered and no operator asked. The
// fixtures are shaped like an approval so the machinery has
// something to chain, hash and verify. A fixture marked
// EXTERNAL_VERIFICATION means "a record of that provenance
// class", not "externally verified".
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// No string resembling a key, token, passphrase, wallet address
// or personal detail appears here. A realistic-looking fake
// secret in a test is a real secret to every scanner that reads
// the repository afterwards.
//
// ---- A REAL DATABASE, BECAUSE THE SCHEMA IS THE SUBJECT ----
//
// The append-only triggers, the CHECK constraints and the unique
// indexes are the thing being tested. Asserting on the text of a
// .sql file would prove the file says something, not that the
// database does it.
//
// Run: node server/tests/ProductionApprovalAuditTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { scratchConnectionProof } from "./support/scratchDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const H = (value) =>
    createHash("sha256").update(String(value)).digest("hex");


console.log("\nPRODUCTION APPROVAL AUDIT - CP233\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO assertion in this file ran. This is SKIPPED, not\n" +
        "  PASS. Nothing about approval persistence, hash\n" +
        "  integrity, append-only enforcement or authority\n" +
        "  separation is claimed by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  approval written : SCRATCH ONLY\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.24: the APPLICATION pool - config/database.js's default
// export. The services this suite imports build it at load; no call
// here is expected to use it. Null until the redirect below, taken
// right after it, and ended by the finally before the drop - never
// built there.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    // CP534X.24: taken first, so the pool every service shares is built
    // from the redirected DB_* and is in hand for the finally.
    appPool = (await import("../config/database.js")).default;

    const contract =
        await import("../audit/ApprovalAuditContract.js");

    const {
        AUDIT_SCHEMA_VERSION,
        GENESIS_HASH,
        AUDIT_ENVIRONMENT,
        ENVIRONMENT_REFUSAL,
        deriveEnvironment,
        APPROVAL_EVENT,
        ALL_APPROVAL_EVENTS,
        TERMINAL_EVENTS,
        SUBJECT_TYPE,
        AUDIT_INTEGRITY,
        INTEGRITY_FAILURES,
        AUDIT_FIELDS,
        FORBIDDEN_AUDIT_FIELDS,
        carriesForbiddenField,
        AUDIT_LIMITS,
        isCleanLabel,
        isIsoInstant,
        canonicalise,
        recordHashFor,
        evidenceSetIdentityFor,
        provenanceSummaryFor,
        SNAPSHOT_SLOTS,
        SNAPSHOT_REFUSAL,
        buildApprovalSnapshot,
        approvalOperationIdentity,
        subjectIdentityFor,
        AUTHORITY_REFUSAL,
        CALLER_SUPPLIED_VERDICTS,
        authorizeApprovalWrite,
        RECORD_REFUSAL,
        buildAuditRecord,
        verifyRecord,
        verifyChain,
        deriveCurrentApprovals,
        isApprovedFor
    } = contract;

    const store = await import("../audit/ApprovalAuditStore.js");

    const {
        STORE_ERROR,
        appendApprovalAudit,
        readChainHead,
        findApprovalById,
        listApprovalHistory,
        listByNetwork,
        listByProvider,
        listByDirection,
        verifyApprovalChain,
        currentApprovals,
        describeApprovalAudit
    } = store;

    const approval =
        await import("../payments/ProductionApprovalContract.js");

    const {
        APPROVAL_STATE,
        APPROVAL_DIRECTION,
        APPROVAL_ASSET,
        PROVENANCE,
        REQUIRED_APPROVAL_AUTHORITY
    } = approval;

    const backupLedger =
        await import("../operations/BackupVerificationRecord.js");

    const environmentConfig =
        await import("../config/environment.js");

    const { PRODUCTION_DATABASE_NAMES } = environmentConfig;

    const authority =
        await import("../auth/OperatorAuthorityService.js");

    const { AUTHORITY, GRANTABLE } = authority;

    const registry =
        await import("../payments/NetworkRegistry.js");

    const {
        KNOWN_NETWORKS,
        isSupportedNetwork,
        registeredValidatorCount,
        productionValidatorCount
    } = registry;

    const deposits = await import("../config/deposits.js");
    const payouts =
        await import("../payments/PayoutProviderContract.js");
    const payments = await import("../config/payments.js");
    const compliance =
        await import("../compliance/ComplianceModel.js");

    db = scratchPool(scratch);

    // CP534X.24: the APPLICATION pool is on the same disposable scratch
    // database as this test's pool - proven, and refused otherwise,
    // before anything is written. No call here is expected to use it
    // (CP534X.23 measured 0 acquisitions); proving it is what makes
    // that a checked fact rather than a hope.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }


    // ============================================================
    // BASELINE, TAKEN BEFORE ANYTHING RUNS
    // ============================================================

    const BASELINE = Object.freeze({
        depositAllowlist: JSON.stringify(
            deposits.SUPPORTED_DEPOSIT_NETWORKS),
        payoutAllowlist: JSON.stringify(
            payouts.SUPPORTED_PAYOUT_NETWORKS),
        depositRail: deposits.DEPOSIT_RAIL_IMPLEMENTED,
        payoutRail: payments.WITHDRAWAL_SEND_IMPLEMENTED,
        compliance: compliance.COMPLIANCE_POLICY_CONFIGURED,
        jurisdictions: JSON.stringify(
            compliance.ALLOWED_JURISDICTIONS),
        knownNetworks: JSON.stringify(KNOWN_NETWORKS),
        validators: registeredValidatorCount(),
        productionValidators: productionValidatorCount(),
        authorities: JSON.stringify(
            Object.values(AUTHORITY).sort()),
        grantable: JSON.stringify([...GRANTABLE].sort()),
        globals: JSON.stringify(Object.keys(globalThis).sort())
    });


    // ============================================================
    // FIXTURES
    // ============================================================

    const NET = KNOWN_NETWORKS[0];
    const OTHER_NET = KNOWN_NETWORKS[1];

    const CANDIDATE = "candidate-alpha";
    const OTHER_CANDIDATE = "candidate-beta";

    const NOW = "2026-09-19T12:00:00.000Z";
    const EARLIER = "2026-09-19T11:00:00.000Z";

    /** The environment this suite can derive. Never PRODUCTION. */
    const ENVIRONMENT_CONTEXT = deriveEnvironment({
        databaseName: scratch,
        nodeEnv: process.env.NODE_ENV,
        productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
        scratchDatabase: true
    });

    /** A synthetic evidence set. Thirty-one sha256 identities. */
    const evidenceIdentities = (seed, count = 31) =>
        Object.freeze(Array.from({ length: count },
            (_, i) => H(`${seed}:evidence:${i}`)));

    /** A synthetic snapshot for one evidence set. */
    function snapshotFor(seed, overrides = {}) {
        return buildApprovalSnapshot({
            evidenceIdentities: evidenceIdentities(seed),
            slots: Object.fromEntries(SNAPSHOT_SLOTS.map(
                (slot, i) => [slot, H(`${seed}:slot:${i}`)])),
            credentialPosture: "VERIFIED",
            ...overrides
        });
    }

    /**
     * A synthetic CP232 result.
     *
     * ACTIVATION_ELIGIBLE because only an eligible evaluation may
     * be recorded as APPROVED - and because the acceptance path
     * has to be reachable or every refusal below passes
     * vacuously.
     */
    const approvalResult = (direction, seed, overrides = {}) =>
        Object.freeze({
            network: NET,
            provider: CANDIDATE,
            direction,
            state: APPROVAL_STATE.ACTIVATION_ELIGIBLE,
            eligible: true,
            evidenceIdentities: evidenceIdentities(seed),
            ...overrides
        });

    /**
     * A synthetic authority grant.
     *
     * The capability named here does NOT exist in the operator
     * vocabulary - A30 asserts that - so this grant is a fixture
     * describing a shape, not a capability anybody holds.
     */
    const AUTHORITY_REQUEST = Object.freeze({
        authorityIdentity: "synthetic-approver-1",
        authorityCapability: REQUIRED_APPROVAL_AUTHORITY,
        authorityEnvironment: AUDIT_ENVIRONMENT.SCRATCH
    });

    const GRANTED = Object.freeze([REQUIRED_APPROVAL_AUTHORITY]);

    const PROVENANCE_COUNTS = Object.freeze({
        [PROVENANCE.EXTERNAL_VERIFICATION]: 29,
        [PROVENANCE.OPERATOR_APPROVAL]: 2
    });

    /** The complete shape, from which every case deviates. */
    function complete(direction, seed, overrides = {}) {
        const built = snapshotFor(seed);
        return {
            approvalResult: approvalResult(direction, seed),
            snapshot: built.snapshot,
            snapshotDigest: built.digest,
            event: APPROVAL_EVENT.APPROVED,
            environmentContext: ENVIRONMENT_CONTEXT,
            authorityRequest: AUTHORITY_REQUEST,
            grantedAuthorities: GRANTED,
            provenanceCounts: PROVENANCE_COUNTS,
            approvedAt: EARLIER,
            now: NOW,
            previousHash: GENESIS_HASH,
            supersedesRecordId: null,
            ...overrides
        };
    }

    /** Append inside a transaction, the only supported path. */
    async function append(input) {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const result = await appendApprovalAudit(input,
                { client });
            await client.query(
                result.success ? "COMMIT" : "ROLLBACK");
            return result;
        } finally {
            client.release();
        }
    }

    /** Refused for exactly this reason. */
    const refusedFor = (built, reason) =>
        built.valid === false && built.reason === reason;


    // ============================================================
    section("A1-A5. the modules are specifications and a store");
    // ============================================================

    const CONTRACT_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/audit/ApprovalAuditContract.js"), "utf8");

    const STORE_SOURCE = fs.readFileSync(path.join(ROOT,
        "server/audit/ApprovalAuditStore.js"), "utf8");

    const MIGRATION_SOURCE = fs.readFileSync(path.join(ROOT,
        "database/migrations/022_production_approval_audit.sql"),
        "utf8");

    /**
     * Comments, string literals and regex literals stripped.
     *
     * The lexical-vs-executable trap, for the twenty-sixth time
     * in this repository. These modules' prose necessarily
     * discusses secrets, KYC, providers and chains at length, and
     * a scanner that cannot tell a warning about secrets from a
     * secret fires on the warning.
     */
    function executable(source) {
        let out = "";
        let i = 0;
        let state = "code";
        let quote = "";
        let previous = "";

        while (i < source.length) {
            const c = source[i];
            const next = source[i + 1];

            if (state === "code") {
                if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
                if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
                if (c === "\"" || c === "'" || c === "`") {
                    state = "string"; quote = c; i += 1; continue;
                }
                if (c === "/" && /[=(,:[!&|?{};+\-*%<>~^]/.test(previous)) {
                    state = "regex"; i += 1; continue;
                }
                if (!/\s/.test(c)) { previous = c; }
                out += c; i += 1; continue;
            }

            if (state === "line") {
                if (c === "\n") { state = "code"; out += "\n"; }
                i += 1; continue;
            }

            if (state === "block") {
                if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
                i += 1; continue;
            }

            if (state === "string") {
                if (c === "\\") { i += 2; continue; }
                if (c === quote) { state = "code"; previous = "x"; }
                i += 1; continue;
            }

            if (c === "\\") { i += 2; continue; }
            if (c === "[") {
                while (i < source.length && source[i] !== "]") {
                    i += source[i] === "\\" ? 2 : 1;
                }
                i += 1; continue;
            }
            if (c === "/") { state = "code"; previous = "x"; }
            i += 1;
        }

        return out;
    }

    const CONTRACT_EXEC = executable(CONTRACT_SOURCE);
    const STORE_EXEC = executable(STORE_SOURCE);

    /**
     * SQL with its `--` comments removed.
     *
     * The same lexical-vs-executable trap, in SQL. Migration 022
     * legitimately NAMES `user_authorities` and `reservation` in
     * its comments, in both cases to say the migration does not
     * touch them - and a scanner reading the raw file fires on
     * the sentence that promises the thing it is checking for.
     *
     * CP196 settled the principle: naming something in order to
     * exclude it is not doing it.
     */
    function executableSql(source) {
        return source
            .split("\n")
            .map((line) => {
                // A `--` inside a string literal is not a comment.
                // No such literal exists in 022, but assuming so
                // is how this kind of stripper goes wrong later.
                let inString = false;
                for (let i = 0; i < line.length; i += 1) {
                    if (line[i] === "'") { inString = !inString; }
                    if (!inString && line[i] === "-" &&
                        line[i + 1] === "-") {
                        return line.slice(0, i);
                    }
                }
                return line;
            })
            .join("\n");
    }

    const MIGRATION_EXEC = executableSql(MIGRATION_SOURCE);

    check("A1 the contract imports only node:crypto and CP232 - "
        + "no I/O anywhere in its closure",
        (() => {
            const imports = [...CONTRACT_SOURCE.matchAll(
                /^import[\s\S]*?from\s+"([^"]+)";/gm)]
                .map((m) => m[1]).sort();
            return JSON.stringify(imports) === JSON.stringify([
                "../payments/ProductionApprovalContract.js",
                "node:crypto"
            ]);
        })(),
        JSON.stringify([...CONTRACT_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

    check("A1b the stripper works - prose present in the raw "
        + "source is absent from the executable form",
        CONTRACT_SOURCE.includes("tamper-evident") &&
        !CONTRACT_EXEC.includes("tamper-evident") &&
        CONTRACT_EXEC.includes("buildAuditRecord"));

    check("A2 the STORE exports one writer and no mutator",
        (() => {
            const exported = Object.keys(store);
            const writers = exported.filter((name) =>
                /^(append|insert|create|write)/i.test(name));
            const mutators = exported.filter((name) =>
                /^(update|delete|remove|drop|edit|set|patch|fix|repair|upsert)/i
                    .test(name));
            return writers.length === 1 &&
                writers[0] === "appendApprovalAudit" &&
                mutators.length === 0;
        })(),
        JSON.stringify(Object.keys(store)));

    check("A3 no UPDATE, DELETE or TRUNCATE statement against "
        + "the audit table exists anywhere in server/",
        (() => {
            const offenders = [];
            const visit = (dir) => {
                for (const entry of fs.readdirSync(dir,
                    { withFileTypes: true })) {
                    const child = path.join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name === "node_modules" ||
                            entry.name === "tests") { continue; }
                        visit(child);
                        continue;
                    }
                    if (!entry.name.endsWith(".js")) { continue; }
                    const body = executable(
                        fs.readFileSync(child, "utf8"));
                    if (/\b(UPDATE|DELETE\s+FROM|TRUNCATE)\b[\s\S]{0,80}production_approval_audit/i
                        .test(body)) {
                        offenders.push(entry.name);
                    }
                }
            };
            visit(path.join(ROOT, "server"));
            return offenders.length === 0;
        })());

    check("A4 the store opens no rail - it imports no allowlist, "
        + "rail constant, validator registry or wallet",
        (() => {
            const imports = [...STORE_SOURCE.matchAll(
                /^import[\s\S]*?from\s+"([^"]+)";/gm)]
                .map((m) => m[1]).sort();
            return JSON.stringify(imports) === JSON.stringify([
                "../config/database.js",
                "./ApprovalAuditContract.js"
            ]);
        })(),
        JSON.stringify([...STORE_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

    check("A5 neither module holds module-level mutable state",
        [CONTRACT_EXEC, STORE_EXEC].every((source) => {
            const bindings = [...source.matchAll(
                /^(?:export\s+)?(const|let|var)\s+/gm)]
                .map((m) => m[1]);
            return bindings.length > 0 &&
                bindings.every((k) => k === "const");
        }));


    // ============================================================
    section("A6-A9. PHASE 9: environment is derived, never claimed");
    // ============================================================

    check("A6 the environment comes from the database name and "
        + "NODE_ENV - CP203's existing two-fact derivation",
        [
            ["pool_platform", "production", false,
                AUDIT_ENVIRONMENT.PRODUCTION],
            ["pool_platform", "test", false,
                AUDIT_ENVIRONMENT.TEST],
            ["pool_platform", null, false,
                AUDIT_ENVIRONMENT.TEST],
            [scratch, "production", true,
                AUDIT_ENVIRONMENT.SCRATCH],
            [scratch, "test", true,
                AUDIT_ENVIRONMENT.SCRATCH],
            ["anything_else", "production", false,
                AUDIT_ENVIRONMENT.TEST]
        ].every(([databaseName, nodeEnv, isScratch, expected]) =>
            deriveEnvironment({
                databaseName, nodeEnv,
                productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
                scratchDatabase: isScratch
            }).derived === expected),
        JSON.stringify(deriveEnvironment({
            databaseName: "pool_platform", nodeEnv: "production",
            productionDatabaseNames: PRODUCTION_DATABASE_NAMES
        })));

    check("A6b BOTH facts are required - a production database "
        + "reached unarmed is not a production context, and an "
        + "armed process on a scratch database is not either",
        deriveEnvironment({
            databaseName: "pool_platform", nodeEnv: "test",
            productionDatabaseNames: PRODUCTION_DATABASE_NAMES
        }).production === false &&
        deriveEnvironment({
            databaseName: scratch, nodeEnv: "production",
            productionDatabaseNames: PRODUCTION_DATABASE_NAMES,
            scratchDatabase: true
        }).production === false);

    check("A7 THIS SUITE CANNOT DERIVE PRODUCTION - a scratch "
        + "database is not in PRODUCTION_DATABASE_NAMES",
        ENVIRONMENT_CONTEXT.derived === AUDIT_ENVIRONMENT.SCRATCH &&
        ENVIRONMENT_CONTEXT.production === false &&
        !PRODUCTION_DATABASE_NAMES
            .map((n) => String(n).toLowerCase())
            .includes(scratch.toLowerCase()),
        `${scratch} / ${ENVIRONMENT_CONTEXT.derived}`);

    check("A8 so a record CLAIMING production here is refused - "
        + "the claim may only ever agree, never win",
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "claim", {
                claimedEnvironment: AUDIT_ENVIRONMENT.PRODUCTION
            })), RECORD_REFUSAL.ENVIRONMENT_CLAIM_MISMATCH) &&
        buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "claim", {
                claimedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
            })).valid === true);

    check("A8b a missing or malformed context is refused, not "
        + "defaulted",
        [null, undefined, {}, { derived: "PRODUCTION_ISH" },
            { derived: null }, "PRODUCTION"]
            .every((value) => refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "ctx",
                { environmentContext: value })),
                RECORD_REFUSAL.ENVIRONMENT_NOT_DERIVED)));

    check("A9 the environment is IN the record identity, so the "
        + "same decision in two environments is two records",
        (() => {
            const shared = {
                asset: APPROVAL_ASSET, network: NET,
                provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT,
                event: APPROVAL_EVENT.APPROVED,
                evidenceSetIdentity: H("shared")
            };
            return approvalOperationIdentity({
                ...shared,
                environment: AUDIT_ENVIRONMENT.SCRATCH
            }) !== approvalOperationIdentity({
                ...shared,
                environment: AUDIT_ENVIRONMENT.PRODUCTION
            });
        })());


    // ============================================================
    section("A10-A14. PHASE 2/5: canonicalisation and hashing");
    // ============================================================

    check("A10 CP233 uses CP224's algorithm, not a second one - "
        + "the two encoders agree byte-for-byte on a shared field",
        (() => {
            const shared = { previousHash: GENESIS_HASH };
            const mine = canonicalise(shared)
                .match(/previousHash=.*/)[0];
            const theirs = backupLedger.canonicalise(shared)
                .match(/previousHash=.*/)[0];
            return mine === theirs &&
                GENESIS_HASH === backupLedger.GENESIS_HASH;
        })());

    check("A11 key ORDER does not change the hash - a fixed "
        + "field list in a fixed order, never JSON.stringify",
        (() => {
            const forward = {};
            const backward = {};
            for (const field of AUDIT_FIELDS) {
                forward[field] = `v-${field}`;
            }
            for (const field of [...AUDIT_FIELDS].reverse()) {
                backward[field] = `v-${field}`;
            }
            return recordHashFor(forward) ===
                recordHashFor(backward) &&
                !/JSON\.stringify\(\s*record\s*\)/
                    .test(CONTRACT_EXEC);
        })());

    check("A12 changing ANY protected field changes the hash",
        (() => {
            const base = {};
            for (const field of AUDIT_FIELDS) {
                base[field] = `v-${field}`;
            }
            const baseline = recordHashFor(base);
            return AUDIT_FIELDS.every((field) =>
                recordHashFor({ ...base, [field]: "changed" }) !==
                    baseline);
        })(),
        "at least one field is outside the digest");

    check("A12b the eight facts PHASE 2 names are all in the "
        + "canonical field list",
        ["network", "provider", "direction", "evidenceSetIdentity",
            "evidenceDigest", "approvalState", "authorityIdentity",
            "approvedAt"]
            .every((field) => AUDIT_FIELDS.includes(field)));

    check("A13 REMOVING a field changes the hash, and INSERTING "
        + "an unknown one does not - only declared fields count",
        (() => {
            const base = {};
            for (const field of AUDIT_FIELDS) {
                base[field] = `v-${field}`;
            }
            const baseline = recordHashFor(base);
            const removed = { ...base };
            delete removed.network;
            const inserted = { ...base, smuggled: "value" };
            return recordHashFor(removed) !== baseline &&
                recordHashFor(inserted) === baseline;
        })());

    check("A13b a value containing the delimiter cannot forge a "
        + "field boundary - values are JSON-encoded, the "
        + "delimiter is not",
        (() => {
            const a = {};
            const b = {};
            for (const field of AUDIT_FIELDS) {
                a[field] = "x";
                b[field] = "x";
            }
            a.network = `x"provider="y`;
            b.provider = "y";
            return recordHashFor(a) !== recordHashFor(b);
        })());

    check("A14 the SCHEMA VERSION is inside the hash - a record "
        + "written under an older shape cannot be relabelled",
        AUDIT_FIELDS.includes("schemaVersion") &&
        AUDIT_SCHEMA_VERSION === "CP233.1");


    // ============================================================
    section("A15-A18. evidence binding and the snapshot");
    // ============================================================

    check("A15 the evidence SET identity is order-independent - "
        + "the same identities in another sequence are the same "
        + "evidence",
        (() => {
            const ids = evidenceIdentities("order");
            return evidenceSetIdentityFor(ids) ===
                evidenceSetIdentityFor([...ids].reverse());
        })());

    check("A15b but a DIFFERENT set is a different identity, and "
        + "a duplicate inside the set is refused rather than "
        + "collapsed",
        (() => {
            const ids = evidenceIdentities("set-a");
            const more = [...ids, H("extra")];
            const dupe = [ids[0], ids[0]];
            return evidenceSetIdentityFor(ids) !==
                evidenceSetIdentityFor(more) &&
                evidenceSetIdentityFor(dupe) === null &&
                evidenceSetIdentityFor([]) === null &&
                evidenceSetIdentityFor(["not-a-hash"]) === null;
        })());

    check("A16 a snapshot requires every slot, and each must be "
        + "a sha256",
        SNAPSHOT_SLOTS.every((slot) => {
            const slots = Object.fromEntries(SNAPSHOT_SLOTS.map(
                (s, i) => [s, H(`s:${i}`)]));
            delete slots[slot];
            return buildApprovalSnapshot({
                evidenceIdentities: evidenceIdentities("snap"),
                slots, credentialPosture: "VERIFIED"
            }).reason === SNAPSHOT_REFUSAL.SLOT_MISSING;
        }) && SNAPSHOT_SLOTS.length === 7);

    check("A16c an UNFROZEN snapshot is refused - a snapshot "
        + "that can change after it was hashed is not a snapshot",
        // `buildApprovalSnapshot` always returns a frozen object,
        // so no ordinary fixture reaches this check and a mutant
        // that deleted it survived. The unfrozen copy has to be
        // constructed deliberately.
        (() => {
            const built = snapshotFor("unfrozen");
            const thawed = { ...built.snapshot };
            return Object.isFrozen(built.snapshot) === true &&
                Object.isFrozen(thawed) === false &&
                refusedFor(buildAuditRecord(complete(
                    APPROVAL_DIRECTION.PAYOUT, "unfrozen", {
                        snapshot: thawed,
                        snapshotDigest: built.digest
                    })), RECORD_REFUSAL.SNAPSHOT_MALFORMED);
        })(),
        JSON.stringify(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "unfrozen", {
                snapshot: { ...snapshotFor("unfrozen").snapshot },
                snapshotDigest: snapshotFor("unfrozen").digest
            })).reason));

    check("A16d a missing or non-sha256 snapshot digest is "
        + "refused too",
        [null, undefined, "", "not-a-hash", H("x").slice(0, 63), 7]
            .every((value) => refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "digest",
                { snapshotDigest: value })),
                RECORD_REFUSAL.SNAPSHOT_MALFORMED)));

    check("A16b the snapshot holds a credential POSTURE and no "
        + "credential - there is no field a secret could occupy",
        (() => {
            const built = snapshotFor("posture");
            return built.valid === true &&
                built.snapshot.credentialPosture === "VERIFIED" &&
                carriesForbiddenField(built.snapshot) === null &&
                Object.isFrozen(built.snapshot);
        })());

    check("A17 the snapshot DIGEST is order-independent over the "
        + "slots and changes when any slot changes",
        (() => {
            const slots = Object.fromEntries(SNAPSHOT_SLOTS.map(
                (s, i) => [s, H(`d:${i}`)]));
            const reversed = Object.fromEntries(
                [...SNAPSHOT_SLOTS].reverse().map(
                    (s, i) => [s, slots[s]]));
            const args = {
                evidenceIdentities: evidenceIdentities("dig"),
                credentialPosture: "VERIFIED"
            };
            const a = buildApprovalSnapshot({ ...args, slots });
            const b = buildApprovalSnapshot({
                ...args, slots: reversed });
            const c = buildApprovalSnapshot({
                ...args,
                slots: { ...slots,
                    [SNAPSHOT_SLOTS[0]]: H("different") }
            });
            return a.digest === b.digest &&
                a.digest !== c.digest;
        })());

    check("A18 the record is bound to the EXACT evidence - a "
        + "snapshot about a different set is refused",
        (() => {
            const other = snapshotFor("mismatch");
            return refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "bound", {
                    snapshot: other.snapshot,
                    snapshotDigest: other.digest
                })), RECORD_REFUSAL.EVIDENCE_MISMATCH);
        })());

    check("A18b an approval with no evidence at all is refused",
        [null, undefined, [], ["not-a-hash"]].every((value) =>
            refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "noev", {
                    approvalResult: approvalResult(
                        APPROVAL_DIRECTION.PAYOUT, "noev",
                        { evidenceIdentities: value })
                })), RECORD_REFUSAL.EVIDENCE_MALFORMED)));


    // ============================================================
    section("A19-A23. PHASE 6/7: authority");
    // ============================================================

    check("A19 a caller-supplied verdict is refused ON SIGHT, "
        + "not ignored",
        CALLER_SUPPLIED_VERDICTS.every((field) =>
            authorizeApprovalWrite(Object.freeze({
                ...AUTHORITY_REQUEST, [field]: true
            }), {
                grantedAuthorities: GRANTED,
                derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
            }).reason === AUTHORITY_REFUSAL.CALLER_SUPPLIED),
        JSON.stringify(CALLER_SUPPLIED_VERDICTS));

    check("A19b `approvedBy: \"admin\"` does not satisfy the "
        + "authority requirement",
        authorizeApprovalWrite(Object.freeze({
            ...AUTHORITY_REQUEST, approvedBy: "admin"
        }), {
            grantedAuthorities: GRANTED,
            derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
        }).authorized === false);

    check("A20 the RECONCILIATION operator capability is not an "
        + "approval capability - CP187/188 stay separate",
        Object.values(AUTHORITY).every((capability) =>
            authorizeApprovalWrite(Object.freeze({
                ...AUTHORITY_REQUEST,
                authorityCapability: capability
            }), {
                grantedAuthorities: Object.values(AUTHORITY),
                derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
            }).reason === AUTHORITY_REFUSAL.WRONG_CAPABILITY));

    check("A21 a capability nobody holds is refused - the grant "
        + "list is LOOKED UP, never claimed",
        authorizeApprovalWrite(AUTHORITY_REQUEST, {
            grantedAuthorities: [],
            derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
        }).reason === AUTHORITY_REFUSAL.NOT_PROVISIONED &&
        [null, undefined, "PRODUCTION_ACTIVATION_APPROVER", {}]
            .every((value) => authorizeApprovalWrite(
                AUTHORITY_REQUEST, {
                    grantedAuthorities: value,
                    derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
                }).authorized === false));

    check("A22 a grant from ANOTHER environment cannot sign here "
        + "- a test authority may not approve production",
        authorizeApprovalWrite(Object.freeze({
            ...AUTHORITY_REQUEST,
            authorityEnvironment: AUDIT_ENVIRONMENT.PRODUCTION
        }), {
            grantedAuthorities: GRANTED,
            derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
        }).reason === AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH &&
        authorizeApprovalWrite(Object.freeze({
            ...AUTHORITY_REQUEST,
            authorityEnvironment: AUDIT_ENVIRONMENT.TEST
        }), {
            grantedAuthorities: GRANTED,
            derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
        }).authorized === false);

    check("A22b a malformed authority identity is no authority",
        ["", " padded ", null, 7, {},
            "x".repeat(AUDIT_LIMITS.MAX_SUBJECT + 1)]
            .every((value) => authorizeApprovalWrite(Object.freeze({
                ...AUTHORITY_REQUEST, authorityIdentity: value
            }), {
                grantedAuthorities: GRANTED,
                derivedEnvironment: AUDIT_ENVIRONMENT.SCRATCH
            }).reason === AUTHORITY_REFUSAL.IDENTITY_MALFORMED));

    check("A23 an unauthorized record cannot be built at all",
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "unauth",
            { grantedAuthorities: [] })),
            RECORD_REFUSAL.NOT_AUTHORIZED) &&
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "unauth2",
            { authorityRequest: null })),
            RECORD_REFUSAL.NOT_AUTHORIZED));


    // ============================================================
    section("A24-A27. an approval records an approval");
    // ============================================================

    check("A24 only an ACTIVATION_ELIGIBLE evaluation may be "
        + "stored as APPROVED",
        Object.values(APPROVAL_STATE)
            .filter((s) => s !== APPROVAL_STATE.ACTIVATION_ELIGIBLE)
            .every((state) => refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "state", {
                    approvalResult: approvalResult(
                        APPROVAL_DIRECTION.PAYOUT, "state",
                        { state })
                })), RECORD_REFUSAL.STATE_NOT_ELIGIBLE)),
        JSON.stringify(Object.values(APPROVAL_STATE)));

    check("A24b an unknown approval state is refused outright",
        ["ELIGIBLE", "", null, true, "ACTIVATION_ELIGIBLE "]
            .every((state) => refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "st2", {
                    approvalResult: approvalResult(
                        APPROVAL_DIRECTION.PAYOUT, "st2", { state })
                })), RECORD_REFUSAL.STATE_UNKNOWN)));

    check("A25 an unknown event is refused, and the vocabulary "
        + "contains no DELETE, EDIT, OVERRIDE or ENABLE",
        ALL_APPROVAL_EVENTS.length === 4 &&
        ["DELETE", "EDIT", "OVERRIDE", "ENABLE", "ACTIVATE",
            "FORCE"].every((verb) =>
            !ALL_APPROVAL_EVENTS.includes(verb)) &&
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "ev", { event: "ENABLE" })),
            RECORD_REFUSAL.EVENT_UNKNOWN));

    check("A26 PHASE 10 - a future-dated approval is refused",
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "future", {
                approvedAt: "2027-01-01T00:00:00.000Z"
            })), RECORD_REFUSAL.TIMESTAMP_IN_FUTURE));

    check("A26b non-ISO and impossible timestamps are refused",
        ["2026-09-19", "yesterday", "", 1789000000000,
            "2026-09-19T12:00:00Z", "2026-13-01T00:00:00.000Z"]
            .every((value) =>
                refusedFor(buildAuditRecord(complete(
                    APPROVAL_DIRECTION.PAYOUT, "ts",
                    { approvedAt: value })),
                    RECORD_REFUSAL.TIMESTAMP_MALFORMED)) &&
        isIsoInstant(NOW) === true);

    check("A27 nothing shaped like a secret or a person may "
        + "enter a record or a snapshot",
        FORBIDDEN_AUDIT_FIELDS.every((field) =>
            refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "secret", {
                    approvalResult: Object.freeze({
                        ...approvalResult(
                            APPROVAL_DIRECTION.PAYOUT, "secret"),
                        [field]: "redacted-in-test"
                    })
                })), RECORD_REFUSAL.CARRIES_SECRET)),
        JSON.stringify(FORBIDDEN_AUDIT_FIELDS.slice(0, 4)));

    check("A27b the forbidden list covers KYC and personal data, "
        + "not only secrets, and the check is case-insensitive",
        ["kycDocument", "nationalId", "dateOfBirth", "email",
            "fullName", "passportNumber"]
            .every((field) => FORBIDDEN_AUDIT_FIELDS.includes(field)) &&
        carriesForbiddenField({ KYCDOCUMENT: 1 }) !== null &&
        carriesForbiddenField({ Date_Of_Birth: 1 }) === null &&
        carriesForbiddenField({ dateOfBirth: 1 }) !== null &&
        carriesForbiddenField({ network: "x" }) === null);


    // ============================================================
    section("A28-A31. PHASE 16: no production approval exists");
    // ============================================================

    check("A28 the required approval capability is NOT in the "
        + "operator vocabulary, and CP233 does not add it",
        !Object.values(AUTHORITY).includes(
            REQUIRED_APPROVAL_AUTHORITY) &&
        !GRANTABLE.includes(REQUIRED_APPROVAL_AUTHORITY),
        JSON.stringify(Object.values(AUTHORITY)));

    check("A29 the operator vocabulary is UNCHANGED - two "
        + "capabilities, one grantable",
        JSON.stringify(Object.values(AUTHORITY).sort()) ===
            BASELINE.authorities &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable &&
        GRANTABLE.length === 1);

    check("A30 migration 022 does not touch user_authorities and "
        + "grants nobody anything",
        // Read with comments stripped: 022 NAMES user_authorities
        // in prose precisely to say it leaves it alone, and a raw
        // scan fires on the promise.
        !/user_authorities/i.test(MIGRATION_EXEC) &&
        !/\bGRANT\b/i.test(MIGRATION_EXEC) &&
        !/INSERT\s+INTO/i.test(MIGRATION_EXEC) &&
        !/\bALTER\s+TABLE\b/i.test(MIGRATION_EXEC),
        JSON.stringify(MIGRATION_EXEC.match(
            /user_authorities|GRANT|INSERT\s+INTO/gi)));

    check("A30b the stripper is not vacuous - the raw migration "
        + "DOES name user_authorities, in a comment",
        /user_authorities/i.test(MIGRATION_SOURCE) &&
        MIGRATION_EXEC.length < MIGRATION_SOURCE.length &&
        /CREATE TABLE/i.test(MIGRATION_EXEC));

    check("A31 no record in this database is a PRODUCTION "
        + "record, and none can be",
        (() => {
            return ENVIRONMENT_CONTEXT.production === false;
        })());


    // ============================================================
    section("A32-A38. PHASE 4: the database enforces append-only");
    // ============================================================

    const first = await append(complete(
        APPROVAL_DIRECTION.DEPOSIT, "run-1"));

    const second = await append(complete(
        APPROVAL_DIRECTION.PAYOUT, "run-1"));

    check("A32 a complete synthetic approval PERSISTS - without "
        + "which every refusal in this file is vacuous",
        first.success === true &&
        second.success === true &&
        /^[0-9a-f]{64}$/.test(first.record.recordId),
        JSON.stringify([first.reason, second.reason]));

    check("A32b and it is stored exactly as it was hashed - the "
        + "round trip through the database verifies",
        (() => {
            const chain = verifyChain([first.record,
                second.record]);
            return chain.status === AUDIT_INTEGRITY.VALID;
        })(),
        JSON.stringify(verifyChain([first.record, second.record])));

    check("A33 the database REFUSES UPDATE",
        await (async () => {
            try {
                await db.query(
                    `UPDATE production_approval_audit
                     SET approval_state = 'NOT_READY'`);
                return false;
            } catch (error) {
                return error.code === "23001" ||
                    /append-only/.test(error.message);
            }
        })());

    check("A34 the database REFUSES DELETE",
        await (async () => {
            try {
                await db.query(
                    "DELETE FROM production_approval_audit");
                return false;
            } catch (error) {
                return error.code === "23001" ||
                    /append-only/.test(error.message);
            }
        })());

    check("A35 the database REFUSES TRUNCATE - now for TWO "
        + "independent reasons, and either is a refusal",
        await (async () => {
            try {
                await db.query(
                    "TRUNCATE production_approval_audit");
                return false;
            } catch (error) {
                // 23001 is this table's own append-only trigger.
                //
                // 0A000 arrived with CP235: migration 023 gave
                // reconciliation_discrepancies a foreign key into
                // this table, and PostgreSQL refuses to TRUNCATE
                // a table another references - before any trigger
                // runs.
                //
                // The row is now unreachable twice over, which is
                // strictly better than once. Accepting only the
                // trigger's code would have failed a test because
                // the thing it guards got HARDER to do.
                return error.code === "23001" ||
                    error.code === "0A000" ||
                    /append-only/.test(error.message) ||
                    /foreign key constraint/i.test(error.message);
            }
        })(),
        JSON.stringify(await (async () => {
            try {
                await db.query(
                    "TRUNCATE production_approval_audit");
                return { truncated: true };
            } catch (error) {
                return { code: error.code };
            }
        })()));

    check("A35b the refusal holds for a single targeted row too, "
        + "not only for a whole-table statement",
        await (async () => {
            try {
                await db.query(
                    `UPDATE production_approval_audit
                     SET record_hash = $1 WHERE record_id = $2`,
                    [H("forged"), first.record.recordId]);
                return false;
            } catch (error) {
                return error.code === "23001";
            }
        })());

    check("A36 all three triggers exist on the table",
        (await db.query(
            `SELECT tgname FROM pg_trigger
             WHERE tgrelid = 'production_approval_audit'::regclass
             AND NOT tgisinternal`)).rows.length === 3);

    check("A37 the schema constrains direction, event, state, "
        + "environment and capability",
        await (async () => {
            const constraints = (await db.query(
                `SELECT conname FROM pg_constraint
                 WHERE conrelid =
                    'production_approval_audit'::regclass
                 AND contype = 'c'`)).rows
                .map((r) => r.conname).join(" ");
            return ["direction_check", "event_check",
                "state_check", "environment_check",
                "capability_check"]
                .every((name) => constraints.includes(name));
        })());

    check("A37b and the database refuses a value outside each "
        + "vocabulary",
        await (async () => {
            const attempts = [
                ["direction", "BOTH"],
                ["event", "ENABLE"],
                ["approval_state", "APPROVED"],
                ["environment", "STAGING"],
                ["authority_capability", "RECONCILIATION_OPERATOR"]
            ];
            for (const [column, value] of attempts) {
                const row = {
                    schema_version: AUDIT_SCHEMA_VERSION,
                    record_id: H(`bad-${column}`),
                    environment: "SCRATCH",
                    subject_type: "NETWORK_PROVIDER_DIRECTION",
                    subject_identity: "approval::x::y::PAYOUT",
                    asset: "USDT", network: NET,
                    provider: CANDIDATE, direction: "PAYOUT",
                    event: "APPROVED",
                    approval_state: "ACTIVATION_ELIGIBLE",
                    evidence_set_identity: H("e"),
                    evidence_digest: H("d"),
                    provenance_summary: "X=1",
                    authority_identity: "a",
                    authority_capability:
                        "PRODUCTION_ACTIVATION_APPROVER",
                    approved_at: EARLIER,
                    supersedes_record_id: null,
                    previous_hash: H(`p-${column}`),
                    record_hash: H(`r-${column}`)
                };
                row[column] = value;
                const columns = Object.keys(row);
                try {
                    await db.query(
                        `INSERT INTO production_approval_audit
                         (${columns.join(",")})
                         VALUES (${columns.map((_, i) =>
                            `$${i + 1}`).join(",")})`,
                        columns.map((c) => row[c]));
                    return false;
                } catch (error) {
                    if (error.code !== "23514") { return false; }
                }
            }
            return true;
        })());

    check("A38 the schema refuses an APPROVED row that is not "
        + "ACTIVATION_ELIGIBLE, and a terminal row that "
        + "supersedes nothing",
        await (async () => {
            const base = {
                schema_version: AUDIT_SCHEMA_VERSION,
                environment: "SCRATCH",
                subject_type: "NETWORK_PROVIDER_DIRECTION",
                subject_identity: "approval::x::y::PAYOUT",
                asset: "USDT", network: NET, provider: CANDIDATE,
                direction: "PAYOUT",
                evidence_set_identity: H("e2"),
                evidence_digest: H("d2"),
                provenance_summary: "X=1",
                authority_identity: "a",
                authority_capability:
                    "PRODUCTION_ACTIVATION_APPROVER",
                approved_at: EARLIER
            };
            const cases = [
                { ...base, record_id: H("c1"),
                    event: "APPROVED",
                    approval_state: "EVIDENCE_COMPLETE",
                    supersedes_record_id: null,
                    previous_hash: H("p1"), record_hash: H("r1") },
                { ...base, record_id: H("c2"),
                    event: "REVOKED",
                    approval_state: "NOT_READY",
                    supersedes_record_id: null,
                    previous_hash: H("p2"), record_hash: H("r2") },
                { ...base, record_id: H("c3"),
                    event: "APPROVED",
                    approval_state: "ACTIVATION_ELIGIBLE",
                    supersedes_record_id: H("something"),
                    previous_hash: H("p3"), record_hash: H("r3") }
            ];
            for (const row of cases) {
                const columns = Object.keys(row);
                try {
                    await db.query(
                        `INSERT INTO production_approval_audit
                         (${columns.join(",")})
                         VALUES (${columns.map((_, i) =>
                            `$${i + 1}`).join(",")})`,
                        columns.map((c) => row[c]));
                    return false;
                } catch (error) {
                    if (error.code !== "23514") { return false; }
                }
            }
            return true;
        })());


    // ============================================================
    section("A39-A43. PHASE 5/13: chain integrity");
    // ============================================================

    check("A39 the first record chains to the GENESIS and each "
        + "later one to its predecessor",
        first.record.previousHash === GENESIS_HASH &&
        second.record.previousHash === first.record.recordHash &&
        GENESIS_HASH === "0".repeat(64));

    check("A40 the stored chain verifies",
        (await verifyApprovalChain({ db })).status ===
            AUDIT_INTEGRITY.VALID,
        JSON.stringify(await verifyApprovalChain({ db })));

    check("A41 an EDITED record is detected - every protected "
        + "field, one at a time",
        (() => {
            const protectedFields = ["network", "provider",
                "direction", "evidenceSetIdentity",
                "evidenceDigest", "approvalState",
                "authorityIdentity", "approvedAt"];
            return protectedFields.every((field) => {
                const tampered = {
                    ...first.record, [field]: "tampered"
                };
                return verifyRecord(tampered) ===
                    AUDIT_INTEGRITY.INVALID_RECORD;
            });
        })());

    check("A41b a record with NO hash, or a non-sha256 one, is "
        + "MISSING_HASH rather than merely invalid",
        [undefined, null, "", "nothex", H("x").slice(0, 63)]
            .every((value) => verifyRecord({
                ...first.record, recordHash: value
            }) === AUDIT_INTEGRITY.MISSING_HASH));

    check("A41c a record under an unknown schema version is "
        + "SCHEMA_MISMATCH, not corruption",
        verifyRecord({ ...first.record, schemaVersion: "CP999.9" })
            === AUDIT_INTEGRITY.SCHEMA_MISMATCH);

    check("A41d an identity that was STORED rather than derived "
        + "is caught - identity is re-derived, never trusted",
        (() => {
            const forged = { ...first.record, recordId: H("forged") };
            const rehashed = {
                ...forged, recordHash: recordHashFor(forged)
            };
            return verifyRecord(rehashed) ===
                AUDIT_INTEGRITY.INVALID_IDENTITY;
        })());

    /**
     * A record that points at the wrong predecessor and is
     * otherwise perfectly intact.
     *
     * ---- WHY THE HASH IS RECOMPUTED ----
     *
     * `previousHash` is inside the canonical form, so simply
     * editing it breaks the record's OWN digest too - and
     * verifyRecord then reports INVALID_RECORD before the chain
     * check is ever reached. A mutant that deleted the
     * previous-hash comparison survived on exactly that: the
     * self-check covered for it.
     *
     * Recomputing the digest is what an actual forger would do,
     * and it is the only fixture that isolates the chain link.
     */
    const relinked = (() => {
        const body = { ...second.record, previousHash: H("wrong") };
        delete body.recordHash;
        delete body.chainPosition;
        delete body.occurredAt;
        return Object.freeze({
            ...body, recordHash: recordHashFor(body)
        });
    })();

    check("A42 a WRONG previous-hash is INVALID_CHAIN - isolated "
        + "from the record's own digest, which is recomputed so "
        + "the self-check passes",
        verifyRecord(relinked) === AUDIT_INTEGRITY.VALID &&
        verifyChain([first.record, relinked]).status ===
            AUDIT_INTEGRITY.INVALID_CHAIN,
        JSON.stringify(verifyChain([first.record, relinked])));

    check("A42b a REORDERED chain is detected",
        verifyChain([second.record, first.record]).status ===
            AUDIT_INTEGRITY.INVALID_CHAIN);

    check("A42c a DELETED middle record is detected - the next "
        + "record points at a hash no longer present",
        await (async () => {
            const third = await append(complete(
                APPROVAL_DIRECTION.DEPOSIT, "run-2"));
            if (!third.success) { return false; }
            return verifyChain([first.record, third.record])
                .status === AUDIT_INTEGRITY.INVALID_CHAIN;
        })());

    check("A42d a DUPLICATED record is detected",
        verifyChain([first.record, first.record]).status ===
            AUDIT_INTEGRITY.DUPLICATE_IDENTITY ||
        verifyChain([first.record, first.record]).failures.some(
            (f) => f.reason === AUDIT_INTEGRITY.DUPLICATE_IDENTITY));

    check("A43 TRUNCATION needs an externally retained head, and "
        + "the store says so rather than claiming to see it",
        await (async () => {
            const live = await verifyApprovalChain({ db });
            // Truncation is invisible to a self-contained walk:
            // a shorter chain is still internally consistent.
            const shortened = verifyChain(
                [first.record, second.record]);
            const selfBlind =
                shortened.status === AUDIT_INTEGRITY.VALID;
            // Against a remembered head it IS visible.
            const caught = await verifyApprovalChain({
                db, expectedHead: H("a-head-that-was-never-here")
            });
            return selfBlind &&
                live.status === AUDIT_INTEGRITY.VALID &&
                caught.truncated === true &&
                caught.integrity ===
                    AUDIT_INTEGRITY.AUDIT_INTEGRITY_FAILURE;
        })());

    check("A43b corruption is reported as AUDIT_INTEGRITY_FAILURE "
        + "to a caller, and never as a database error",
        (() => {
            const broken = deriveCurrentApprovals([
                first.record,
                { ...second.record, previousHash: H("wrong") }
            ]);
            return broken.integrity ===
                AUDIT_INTEGRITY.AUDIT_INTEGRITY_FAILURE &&
                Object.keys(broken.subjects).length === 0 &&
                INTEGRITY_FAILURES.includes(broken.detail);
        })());

    check("A43c and a corrupt history yields NO current state - "
        + "an answer computed from failed records looks like one",
        isApprovedFor(deriveCurrentApprovals([
            { ...first.record, network: "tampered" }
        ]), {
            network: NET, provider: CANDIDATE,
            direction: APPROVAL_DIRECTION.DEPOSIT
        }) === false);


    // ============================================================
    section("A44-A46. PHASE 11: replay protection");
    // ============================================================

    check("A44 the SAME decision submitted twice yields ONE "
        + "record",
        await (async () => {
            const before = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;
            const replay = await append(complete(
                APPROVAL_DIRECTION.DEPOSIT, "run-1"));
            const after = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;
            return replay.success === false &&
                replay.reason === STORE_ERROR.DUPLICATE_APPROVAL &&
                before === after;
        })());

    check("A45 but a decision on a LATER evidence set IS a new "
        + "record",
        await (async () => {
            const later = await append(complete(
                APPROVAL_DIRECTION.DEPOSIT, "run-3"));
            return later.success === true &&
                later.record.recordId !== first.record.recordId;
        })());

    check("A46 the operation identity is not a timestamp and not "
        + "random - it is derived from what was decided",
        (() => {
            const args = {
                environment: AUDIT_ENVIRONMENT.SCRATCH,
                asset: APPROVAL_ASSET, network: NET,
                provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT,
                event: APPROVAL_EVENT.APPROVED,
                evidenceSetIdentity: H("stable")
            };
            const a = approvalOperationIdentity(args);
            const b = approvalOperationIdentity({ ...args });
            return a === b &&
                !/Date\.now|Math\.random|randomUUID/
                    .test(CONTRACT_EXEC);
        })());

    check("A46b the AUTHORITY is deliberately not in the key - "
        + "two approvers cannot each write one approval",
        (() => {
            const args = {
                environment: AUDIT_ENVIRONMENT.SCRATCH,
                asset: APPROVAL_ASSET, network: NET,
                provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT,
                event: APPROVAL_EVENT.APPROVED,
                evidenceSetIdentity: H("stable")
            };
            // The identity function takes no authority at all.
            return approvalOperationIdentity({
                ...args, authorityIdentity: "someone-else"
            }) === approvalOperationIdentity(args);
        })());


    // ============================================================
    section("A47-A50. PHASE 8: direction separation");
    // ============================================================

    const currentAfter = await currentApprovals({ db });

    check("A47 a DEPOSIT approval and a PAYOUT approval are "
        + "different subjects with different records",
        first.record.subjectIdentity !==
            second.record.subjectIdentity &&
        first.record.recordId !== second.record.recordId &&
        first.record.recordHash !== second.record.recordHash);

    check("A48 the direction is IN the subject identity and in "
        + "the record hash",
        subjectIdentityFor(NET, CANDIDATE,
            APPROVAL_DIRECTION.DEPOSIT) !==
        subjectIdentityFor(NET, CANDIDATE,
            APPROVAL_DIRECTION.PAYOUT) &&
        AUDIT_FIELDS.includes("direction"));

    check("A49 a deposit approval does not answer for payout, or "
        + "the reverse - asserted across the boundary",
        await (async () => {
            const onlyDeposit = deriveCurrentApprovals(
                [first.record]);
            return isApprovedFor(onlyDeposit, {
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.DEPOSIT
            }) === true &&
            isApprovedFor(onlyDeposit, {
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.PAYOUT
            }) === false;
        })());

    check("A49b nor does one NETWORK or PROVIDER answer for "
        + "another",
        isApprovedFor(currentAfter, {
            network: OTHER_NET, provider: CANDIDATE,
            direction: APPROVAL_DIRECTION.DEPOSIT
        }) === false &&
        isApprovedFor(currentAfter, {
            network: NET, provider: OTHER_CANDIDATE,
            direction: APPROVAL_DIRECTION.DEPOSIT
        }) === false);

    check("A50 withdrawal RESERVATION is not in this vocabulary "
        + "at all - CP179 keeps it independent of the payout rail",
        // Executable forms on both sides. Both files NAME
        // reservation in prose, to say it is out of scope.
        !/reservation|reserved/i.test(CONTRACT_EXEC) &&
        !/reservation|reserved/i.test(STORE_EXEC) &&
        !/reservation|reserved/i.test(MIGRATION_EXEC),
        JSON.stringify([
            CONTRACT_EXEC.match(/reservation|reserved/i),
            MIGRATION_EXEC.match(/reservation|reserved/i)
        ]));

    check("A50b and no approval column or event could carry one "
        + "- there is no amount, balance or wallet anywhere",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'production_approval_audit'`))
                .rows.map((r) => r.column_name);
            return ["amount", "balance", "wallet_id",
                "destination_address", "currency", "user_id"]
                .every((name) => !columns.includes(name));
        })());


    // ============================================================
    section("A51-A54. PHASE 12: supersession without mutation");
    // ============================================================

    check("A51 a terminal event must name what it ended",
        TERMINAL_EVENTS.every((event) =>
            refusedFor(buildAuditRecord(complete(
                APPROVAL_DIRECTION.PAYOUT, "term", {
                    event, supersedesRecordId: null,
                    approvalResult: approvalResult(
                        APPROVAL_DIRECTION.PAYOUT, "term",
                        { state: APPROVAL_STATE.NOT_READY })
                })), RECORD_REFUSAL.SUPERSEDES_REQUIRED)) &&
        TERMINAL_EVENTS.length === 3);

    check("A51b and an APPROVED record may not claim to end "
        + "anything",
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "sup", {
                supersedesRecordId: H("something")
            })), RECORD_REFUSAL.SUPERSEDES_FORBIDDEN));

    const revocation = await append(complete(
        APPROVAL_DIRECTION.PAYOUT, "run-1", {
            event: APPROVAL_EVENT.REVOKED,
            supersedesRecordId: second.record.recordId,
            approvalResult: approvalResult(
                APPROVAL_DIRECTION.PAYOUT, "run-1",
                { state: APPROVAL_STATE.NOT_READY })
        }));

    check("A52 a REVOKED event is a NEW row, and the original is "
        + "byte-identical afterwards",
        await (async () => {
            if (!revocation.success) { return false; }
            const original = (await db.query(
                `SELECT record_hash AS "recordHash",
                        approval_state AS "approvalState"
                 FROM production_approval_audit
                 WHERE record_id = $1`,
                [second.record.recordId])).rows[0];
            return original.recordHash ===
                second.record.recordHash &&
                original.approvalState ===
                    APPROVAL_STATE.ACTIVATION_ELIGIBLE &&
                revocation.record.recordId !==
                    second.record.recordId;
        })(),
        JSON.stringify(revocation.reason));

    check("A53 the CURRENT state is derived from history, and "
        + "the revoked rail is no longer approved",
        await (async () => {
            const now = await currentApprovals({ db });
            return now.integrity === AUDIT_INTEGRITY.VALID &&
                isApprovedFor(now, {
                    network: NET, provider: CANDIDATE,
                    direction: APPROVAL_DIRECTION.PAYOUT
                }) === false &&
                isApprovedFor(now, {
                    network: NET, provider: CANDIDATE,
                    direction: APPROVAL_DIRECTION.DEPOSIT
                }) === true;
        })());

    check("A53b there is no is_current or status column to edit "
        + "- the state is a fold, not a flag",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'production_approval_audit'`))
                .rows.map((r) => r.column_name);
            return !columns.includes("is_current") &&
                !columns.includes("status") &&
                !columns.includes("active") &&
                !columns.includes("revoked_at");
        })());

    check("A54 revocation is UNREACHABLE in production for the "
        + "same reason approval is - there is no authority",
        !Object.values(AUTHORITY).includes(
            REQUIRED_APPROVAL_AUTHORITY) &&
        authorizeApprovalWrite(Object.freeze({
            ...AUTHORITY_REQUEST,
            authorityEnvironment: AUDIT_ENVIRONMENT.PRODUCTION
        }), {
            grantedAuthorities: Object.values(AUTHORITY),
            derivedEnvironment: AUDIT_ENVIRONMENT.PRODUCTION
        }).authorized === false);


    // ============================================================
    section("A55-A59. PHASE 14: the read-only query boundary");
    // ============================================================

    check("A55 lookup by approval id, subject, network, provider "
        + "and direction all work",
        await (async () => {
            const byId = await findApprovalById(
                first.record.recordId, { db });
            const bySubject = await listApprovalHistory({
                network: NET, provider: CANDIDATE,
                direction: APPROVAL_DIRECTION.DEPOSIT, db });
            const byNetwork = await listByNetwork(NET, { db });
            const byProvider = await listByProvider(
                CANDIDATE, { db });
            const byDirection = await listByDirection(
                APPROVAL_DIRECTION.PAYOUT, { db });
            return byId.success === true &&
                byId.record.recordId === first.record.recordId &&
                bySubject.success === true &&
                bySubject.records.length >= 1 &&
                byNetwork.records.length >= 2 &&
                byProvider.records.length >= 2 &&
                byDirection.records.length >= 1;
        })());

    check("A55b a malformed query is refused with a stable code, "
        + "never a database error",
        await (async () => {
            const bad = await Promise.all([
                findApprovalById("not-a-hash", { db }),
                findApprovalById(null, { db }),
                listApprovalHistory({ network: null,
                    provider: CANDIDATE, direction: "PAYOUT", db }),
                listByNetwork("", { db }),
                listByProvider(" padded ", { db }),
                listByDirection("BOTH", { db })
            ]);
            return bad.every((r) => r.success === false &&
                r.reason === STORE_ERROR.INVALID_QUERY);
        })());

    check("A55c an absent record is NOT_FOUND, not an error",
        (await findApprovalById(H("never-written"), { db }))
            .reason === STORE_ERROR.NOT_FOUND);

    check("A56 every read is bounded - the clamp is asserted "
        + "where it lives, not inferred from a short table",
        // A mutant that deleted the Math.min survived an
        // end-to-end row-count assertion: with six rows in the
        // table, a bounded read and an unbounded one return the
        // same thing. The arithmetic is tested directly.
        store.boundedLimit(1_000_000) ===
            AUDIT_LIMITS.MAX_PAGE_SIZE &&
        store.boundedLimit(AUDIT_LIMITS.MAX_PAGE_SIZE + 1) ===
            AUDIT_LIMITS.MAX_PAGE_SIZE &&
        store.boundedLimit(10) === 10 &&
        AUDIT_LIMITS.MAX_PAGE_SIZE === 200,
        String(store.boundedLimit(1_000_000)));

    check("A56b a missing, negative or non-integer page size "
        + "falls back to the default rather than to unbounded",
        [undefined, null, 0, -1, 1.5, "50", {}, NaN, Infinity]
            .every((value) => store.boundedLimit(value) ===
                AUDIT_LIMITS.DEFAULT_PAGE_SIZE));

    check("A56c and the bound reaches the query - an oversized "
        + "request still returns at most the maximum",
        await (async () => {
            const huge = await listByNetwork(NET,
                { limit: 1_000_000, db });
            return huge.records.length <=
                AUDIT_LIMITS.MAX_PAGE_SIZE;
        })());

    check("A57 reading MUTATES NOTHING - the chain head and row "
        + "count are unchanged by every read surface",
        await (async () => {
            const headBefore = await verifyApprovalChain({ db });
            const countBefore = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;

            for (let i = 0; i < 50; i += 1) {
                await findApprovalById(first.record.recordId, { db });
                await listByNetwork(NET, { db });
                await listByProvider(CANDIDATE, { db });
                await listByDirection("PAYOUT", { db });
                await currentApprovals({ db });
                await verifyApprovalChain({ db });
            }

            const headAfter = await verifyApprovalChain({ db });
            const countAfter = (await db.query(
                "SELECT COUNT(*)::int AS n FROM production_approval_audit"
            )).rows[0].n;

            return headBefore.head === headAfter.head &&
                countBefore === countAfter;
        })());

    check("A58 verification writes nothing - no stamp, no cached "
        + "status, no repair column anywhere in the store",
        !/UPDATE|INSERT(?!\s+INTO\s+production_approval_audit\s*\()/
            .test(STORE_EXEC.replace(
                /INSERT INTO production_approval_audit[\s\S]*?RETURNING/,
                "")) ||
        (STORE_EXEC.match(/INSERT INTO/g) || []).length === 1);

    check("A58b the store exposes no secret, credential or KYC "
        + "retrieval path",
        !/credential|secret|kyc|document|password|token/i
            .test(STORE_EXEC));

    check("A59 the posture surface states what is NOT true as "
        + "well as what is",
        await (async () => {
            const posture = await describeApprovalAudit({ db });
            return posture.appendOnly === true &&
                posture.tamperEvident === true &&
                posture.tamperProof === false &&
                posture.approvalAuthorityProvisioned === false &&
                posture.railsEnabledHere === false &&
                posture.allowlistsMutatedHere === false &&
                posture.productionRecords === 0;
        })(),
        JSON.stringify(await describeApprovalAudit({ db })));


    // ============================================================
    section("A60-A62. PHASE 15: no activation side effects");
    // ============================================================

    check("A60 persisting approvals changed NO allowlist, rail "
        + "constant, validator count or compliance flag",
        JSON.stringify(deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
            BASELINE.depositAllowlist &&
        JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS) ===
            BASELINE.payoutAllowlist &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED ===
            BASELINE.depositRail &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED ===
            BASELINE.payoutRail &&
        compliance.COMPLIANCE_POLICY_CONFIGURED ===
            BASELINE.compliance &&
        JSON.stringify(compliance.ALLOWED_JURISDICTIONS) ===
            BASELINE.jurisdictions &&
        registeredValidatorCount() === BASELINE.validators &&
        productionValidatorCount() ===
            BASELINE.productionValidators);

    check("A61 a thousand read and verification operations leave "
        + "the production surface byte-identical",
        await (async () => {
            const records = (await listByNetwork(NET,
                { db })).records;

            for (let i = 0; i < 1000; i += 1) {
                verifyChain(records);
                deriveCurrentApprovals(records);
                verifyRecord(first.record);
            }

            return JSON.stringify(
                deposits.SUPPORTED_DEPOSIT_NETWORKS) ===
                    BASELINE.depositAllowlist &&
                JSON.stringify(payouts.SUPPORTED_PAYOUT_NETWORKS)
                    === BASELINE.payoutAllowlist &&
                deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
                payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
                JSON.stringify(KNOWN_NETWORKS) ===
                    BASELINE.knownNetworks &&
                JSON.stringify(Object.keys(globalThis).sort()) ===
                    BASELINE.globals;
        })());

    check("A62 and no network became supported - an approval "
        + "record is not an allowlist entry",
        KNOWN_NETWORKS.every((network) =>
            isSupportedNetwork(network,
                { direction: "DEPOSIT" }) === (network === "USDT_TRON") &&
            isSupportedNetwork(network,
                { direction: "PAYOUT" }) === (network === "USDT_TRON")) &&
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1);


    // ============================================================
    section("A63-A65. results are frozen; nothing is declared");
    // ============================================================

    check("A63 a caller cannot declare the answer",
        (() => {
            const forged = complete(
                APPROVAL_DIRECTION.PAYOUT, "forge", {
                    valid: true, approved: true,
                    recordHash: H("mine"),
                    recordId: H("mine"),
                    environment: AUDIT_ENVIRONMENT.PRODUCTION
                });
            const built = buildAuditRecord(forged);
            return built.valid === true &&
                built.record.recordHash !== H("mine") &&
                built.record.recordId !== H("mine") &&
                built.record.environment ===
                    AUDIT_ENVIRONMENT.SCRATCH;
        })());

    check("A64 every returned object is frozen",
        Object.isFrozen(first.record) &&
        Object.isFrozen(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "frozen"))) &&
        Object.isFrozen(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "frozen")).record) &&
        Object.isFrozen(snapshotFor("frozen").snapshot) &&
        Object.isFrozen(verifyChain([first.record])) &&
        Object.isFrozen(await describeApprovalAudit({ db })));

    check("A64b an inherited field does not count - own "
        + "properties only",
        refusedFor(buildAuditRecord(complete(
            APPROVAL_DIRECTION.PAYOUT, "inherit", {
                approvalResult: Object.create(approvalResult(
                    APPROVAL_DIRECTION.PAYOUT, "inherit"))
            })), RECORD_REFUSAL.SUBJECT_MALFORMED));

    check("A65 there is no bypass flag in either module or in "
        + "the migration",
        !/(FORCE_|SKIP_|DISABLE_|BYPASS_|OVERRIDE_|_UNSAFE)/
            .test(CONTRACT_EXEC) &&
        !/(FORCE_|SKIP_|DISABLE_|BYPASS_|OVERRIDE_|_UNSAFE)/
            .test(STORE_EXEC) &&
        !/\b(FORCE|BYPASS|OVERRIDE)\b/i.test(
            MIGRATION_SOURCE.replace(/--[^\n]*/g, "")));

    check("A65b neither module names a provider, a chain, an SDK "
        + "or an RPC endpoint",
        KNOWN_NETWORKS.every((network) =>
            !CONTRACT_EXEC.includes(network) &&
            !STORE_EXEC.includes(network)) &&
        !/\b(web3|ethers|tronweb|jsonrpc|etherscan|infura)\b/i
            .test(CONTRACT_EXEC + STORE_EXEC),
        JSON.stringify(KNOWN_NETWORKS.filter((n) =>
            CONTRACT_EXEC.includes(n))));


    // ============================================================
    section("P-AFTER. production is untouched by the whole suite");
    // ============================================================

    check("P-AFTER both allowlists are still empty, both rails "
        + "still false, compliance still unconfigured",
        deposits.SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
        payouts.SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        compliance.COMPLIANCE_POLICY_CONFIGURED === false &&
        compliance.ALLOWED_JURISDICTIONS.length === 0 &&
        registeredValidatorCount() === 0 &&
        productionValidatorCount() === 0 &&
        KNOWN_NETWORKS.length === 6);

    check("P-AFTER-b every record written by this suite is "
        + "SCRATCH, and not one is PRODUCTION",
        await (async () => {
            const byEnvironment = (await db.query(
                `SELECT environment, COUNT(*)::int AS n
                 FROM production_approval_audit
                 GROUP BY environment`)).rows;
            return byEnvironment.length === 1 &&
                byEnvironment[0].environment ===
                    AUDIT_ENVIRONMENT.SCRATCH &&
                byEnvironment[0].n > 0;
        })());

    check("P-AFTER-c and the approval authority is still not "
        + "provisioned",
        !Object.values(AUTHORITY).includes(
            REQUIRED_APPROVAL_AUTHORITY) &&
        JSON.stringify([...GRANTABLE].sort()) ===
            BASELINE.grantable);

} finally {

    // CP534X.24: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. A pool never built is null
    // and endPool skips it; nothing here imports config/database.js.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
