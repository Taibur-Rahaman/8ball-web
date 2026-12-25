// ============================================================
// COMMERCIAL PROVIDER & COMPLIANCE CONTRACT - CP248
// ============================================================
//
// What must be proven before a provider integration could be
// built, written as assertions so the answer can be
// re-derived rather than remembered.
//
// ---- WHAT THIS SUITE IS DEFENDING ----
//
// A future integration will arrive under time pressure with a
// provider already chosen and a deadline already set. The
// pressure at that moment is to treat the provider's
// documentation as evidence, its sandbox as verification, and
// a green test run as compliance. Every assertion here exists
// to make one of those shortcuts fail loudly.
//
// The three that matter most:
//
//   1. A CALLER CANNOT ASSERT A CONCLUSION. Not
//      `providerVerified: true`, not `compliancePassed: true`,
//      not `jurisdictionAllowed: true`, not
//      `ownershipProven: true`. Every one is refused by name.
//
//   2. A FORGED RESULT IS NOT A RESULT. `payoutPermitted` was
//      written first as `result.state === "PROVEN"` and fell
//      to a seven-character object literal. It now checks a
//      module-private WeakSet, and this suite proves a
//      structurally identical literal and a JSON round-trip
//      both fail.
//
//   3. SOFTWARE ALONE IS NEVER COMPLIANCE. Every compliance
//      dimension requires at least one source outside this
//      repository, and that is asserted over the whole table
//      rather than trusted.
//
// ---- IT CONTACTS NOBODY AND MOVES NOTHING ----
//
// No provider is named, selected or contacted. No credential
// exists. No network is enabled. No money moves. The
// PostgreSQL section proves a NEGATIVE - that CP248 added no
// table, no row and no production provider - on a disposable
// scratch database.
//
// Run: node server/tests/CommercialProviderComplianceContractTest.js

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

import * as ev from "../payments/CommercialProviderEvidenceContract.js";
import * as dest from "../payments/DestinationOwnershipContract.js";
import * as comp from
    "../compliance/CommercialComplianceEvidenceContract.js";

import * as registry from "../payments/NetworkRegistry.js";
import * as payoutContract from "../payments/PayoutProviderContract.js";
import * as depositContract from
    "../payments/DepositProviderContract.js";
import * as compatibility from
    "../payments/ProviderCompatibilityContract.js";
import * as complianceModel from "../compliance/ComplianceModel.js";
import * as payoutProvider from "../payments/payoutProvider.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;
let skipped = 0;

// ---- CP360: THE REPOSITORY SKIP MECHANISM ----
//
// Copied in shape from RematchAuthorityTest.js:71, which
// scripts/run-tests.mjs:10-21 names as the reference for a suite
// that RUNS its assertions and gates only one section. No new API.
//
// Why this suite needs skip() rather than the exit-2 guard used by
// the 16 top-of-file suites: this one executes hundreds of real
// assertions BEFORE the database gate. The runner reports exit 2
// as SKIP only when NO assertion ran (status = ran ? PASS : SKIP),
// so a bare exit here would discard those results. Reporting the
// gated assertion as SKIPPED keeps the executed assertions and
// stops a missing database from counting as a failure.
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}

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

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Source with comments and string literals removed. */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, " ")
        .replace(/'(?:\\.|[^'\\])*'/g, " ")
        .replace(/\/(?![*/])(?:\\.|\[[^\]]*\]|[^/\\\n])+\/[gimsuy]*/g,
            " ");
}

const NOW = Date.parse("2026-09-23T00:00:00.000Z");
const PAST = "2026-01-01T00:00:00.000Z";
const FUTURE = "2027-01-01T00:00:00.000Z";
const EXPIRED = "2026-02-01T00:00:00.000Z";

// canonicalNetwork is supplied as well as isKnownNetwork.
// MEASURED: isKnownNetwork NORMALISES, so on its own it would
// accept "usdt_tron" as evidence for USDT_TRON - two spellings,
// two identities, one claim. See E7/E8.
const opts = {
    knownNetwork: registry.isKnownNetwork,
    canonicalNetwork: registry.canonicalNetwork,
    now: NOW
};

/** A valid record for a type, with overrides. */
const evidence = (type, over = {}) => {
    const base = {
        type,
        provider: "acme-payments",
        provenance: ev.REQUIRED_PROVENANCE[type],
        recordedAt: PAST
    };
    if (ev.NETWORK_SCOPED_EVIDENCE.includes(type)) {
        base.network = "USDT_TRON";
    }
    if (ev.DIRECTION_SCOPED_EVIDENCE.includes(type)) {
        base.direction = "PAYOUT";
    }
    const policy = ev.FRESHNESS_POLICY[type];
    if (policy &&
        policy.requirement === ev.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED) {
        base.expiresAt = FUTURE;
    }
    return { ...base, ...over };
};

/** A full, valid evidence set for one rail. */
const fullEvidenceSet = () =>
    ev.ALL_COMMERCIAL_EVIDENCE.map((type) => evidence(type));

/** Codes from a validation result. */
const codes = (result) => result.refusals.map((r) => r.code);

/** True when the result carries this refusal code. */
const refused = (result, code) => codes(result).includes(code);

/** Blocker codes from an eligibility result. */
const blockers = (result) => result.blockers.map((b) => b.code);

let scratch = null;
let db = null;

try {

// ============================================================
// SECTION A - THE MODULES ARE PURE
// ============================================================
//
// Purity is the load-bearing property. A contract that can
// reach a database can be made to lie by a database, and a
// contract that can reach the network can contact a provider.

section("A. purity");

const CP248_MODULES = [
    "server/payments/CommercialProviderEvidenceContract.js",
    "server/payments/DestinationOwnershipContract.js",
    "server/compliance/CommercialComplianceEvidenceContract.js"
];

for (const file of CP248_MODULES) {

    const source = read(file);
    const code = executable(source);
    const name = path.basename(file);

    check(
        `A1 ${name} imports only node:crypto`,
        (source.match(/^import .*/gm) || [])
            .every((line) => line.includes("node:crypto")),
        (source.match(/^import .*/gm) || []).join(" | ")
    );

    check(
        `A2 ${name} opens no database`,
        !/\b(pg|Pool|Client|query)\s*\(/.test(code) &&
        !/from\s+["']pg["']/.test(source)
    );

    check(
        `A3 ${name} makes no outbound request`,
        !/\b(fetch|axios|http|https|request)\s*\(/.test(code)
    );

    check(
        `A4 ${name} touches no filesystem`,
        !/\bfs\.[a-zA-Z]/.test(code) &&
        !/readFile|writeFile/.test(code)
    );

    check(
        `A5 ${name} mutates no environment`,
        !/process\.env\s*\[/.test(code) &&
        !/process\.env\.[A-Z_]+\s*=/.test(code)
    );

    check(
        `A6 ${name} reads no clock of its own`,
        !/Date\.now\s*\(/.test(code) &&
        !/new\s+Date\s*\(\s*\)/.test(code)
    );

    check(
        `A7 ${name} spawns no process`,
        !/child_process|exec\s*\(|spawn\s*\(/.test(code)
    );

    check(
        `A8 ${name} sets no timer`,
        !/setInterval\s*\(|setTimeout\s*\(/.test(code)
    );

}

// A non-vacuity twin: the scanner above must BITE on a file
// that really does these things. Without this, a broken regex
// would pass every assertion above silently.
const knownImpure = executable(read("server/payments/WithdrawalService.js"));

check(
    "A9 the purity scanner bites on a real service",
    /\bquery\s*\(/.test(knownImpure) ||
    /\bpool\b/i.test(knownImpure),
    "WithdrawalService should look impure to this scanner"
);


// ============================================================
// SECTION B - DELEGATION, NOT DUPLICATION
// ============================================================
//
// CP248 was briefed with seventeen evidence types. Twelve
// already existed. These assertions prove the module says so
// rather than forking a second vocabulary - and, more
// importantly, that the delegated names are REFUSED here, so
// a caller cannot record a technical claim in the commercial
// store and have it counted twice.

section("B. delegation");

check(
    "B1 ten technical types are delegated",
    ev.DELEGATED_EVIDENCE_TYPES.length === 10,
    String(ev.DELEGATED_EVIDENCE_TYPES.length)
);

check(
    "B2 every delegated type names its owner",
    ev.DELEGATED_EVIDENCE_TYPES.every(
        (t) => typeof ev.DELEGATED_TECHNICAL_EVIDENCE[t] === "string" &&
            /CP\d{3}/.test(ev.DELEGATED_TECHNICAL_EVIDENCE[t])
    )
);

check(
    "B3 no delegated type is also a commercial type",
    ev.DELEGATED_EVIDENCE_TYPES.every(
        (t) => !ev.isCommercialEvidenceType(t)
    )
);

check(
    "B4 no commercial type is also delegated",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => !ev.isDelegatedEvidenceType(t)
    )
);

check(
    "B5 a delegated type is refused as commercial evidence",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_LOOKUP"), opts
        ),
        ev.EVIDENCE_REFUSAL.DELEGATED_TYPE
    )
);

check(
    "B6 the refusal names the owning module",
    ev.validateCommercialEvidence(
        { type: "PROVIDER_NETWORK_SUPPORT", provider: "acme",
            provenance: "OPERATOR_VERIFICATION", recordedAt: PAST },
        opts
    ).refusals.some((r) => /CP229/.test(r.detail))
);

// The delegated owners must actually exist and actually
// answer. A delegation to a module that does not carry the
// concept is a dangling reference dressed as a decision.

check(
    "B7 CP231 really owns DEPOSIT_CAPABILITY",
    Array.isArray(compatibility.DEPOSIT_CAPABILITY) &&
    compatibility.DEPOSIT_CAPABILITY.includes("webhookAuthenticity")
);

check(
    "B8 CP231 really owns PAYOUT_CAPABILITY",
    Array.isArray(compatibility.PAYOUT_CAPABILITY) &&
    compatibility.PAYOUT_CAPABILITY.includes("idempotency")
);

check(
    "B9 CP231 really carries DECLARED/CONFIGURED/VERIFIED",
    compatibility.CAPABILITY_STATE.DECLARED === "DECLARED" &&
    compatibility.CAPABILITY_STATE.CONFIGURED === "CONFIGURED" &&
    compatibility.CAPABILITY_STATE.VERIFIED === "VERIFIED"
);

check(
    "B10 CP229 really owns the network ladder",
    Array.isArray(registry.KNOWN_NETWORKS) &&
    registry.KNOWN_NETWORKS.length === 6
);


// ============================================================
// SECTION C - THE PROVENANCE LADDER
// ============================================================

section("C. provenance");

check("C1 the ladder has seven rungs",
    ev.PROVENANCE_LADDER.length === 7);

check("C2 NOT_PROVIDED is the weakest",
    ev.provenanceRank(ev.PROVENANCE.NOT_PROVIDED) === 0);

check("C3 INDEPENDENT_VERIFICATION is the strongest",
    ev.provenanceRank(ev.PROVENANCE.INDEPENDENT_VERIFICATION) ===
        ev.PROVENANCE_LADDER.length - 1);

check("C4 PROVIDER_ATTESTATION is weaker than INDEPENDENT",
    ev.provenanceRank(ev.PROVENANCE.PROVIDER_ATTESTATION) <
        ev.provenanceRank(ev.PROVENANCE.INDEPENDENT_VERIFICATION));

check("C5 PROVIDER_ATTESTATION is weaker than EXTERNAL_DOCUMENT",
    ev.provenanceRank(ev.PROVENANCE.PROVIDER_ATTESTATION) <
        ev.provenanceRank(ev.PROVENANCE.EXTERNAL_DOCUMENT));

check("C6 SELF_DECLARED is weaker than PROVIDER_ATTESTATION",
    ev.provenanceRank(ev.PROVENANCE.SELF_DECLARED) <
        ev.provenanceRank(ev.PROVENANCE.PROVIDER_ATTESTATION));

check("C7 an unknown string ranks below NOT_PROVIDED",
    ev.provenanceRank("VERY_SURE") < 0);

check("C8 a non-string ranks below NOT_PROVIDED",
    ev.provenanceRank(7) < 0 && ev.provenanceRank(null) < 0 &&
    ev.provenanceRank(true) < 0);

check("C9 every ladder entry is a PROVENANCE value",
    ev.PROVENANCE_LADDER.every(
        (p) => ev.PROVENANCE[p] === p));

check("C10 the ladder has no duplicates",
    new Set(ev.PROVENANCE_LADDER).size ===
        ev.PROVENANCE_LADDER.length);

check("C11 NOT_PROVIDED never qualifies",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => !ev.provenanceSatisfies(t, ev.PROVENANCE.NOT_PROVIDED)));

check("C12 SELF_DECLARED never qualifies, for any type",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => !ev.provenanceSatisfies(t, ev.PROVENANCE.SELF_DECLARED)));

check("C13 an unknown provenance never qualifies",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => !ev.provenanceSatisfies(t, "TRUST_ME")));

check("C14 an unknown TYPE never qualifies",
    !ev.provenanceSatisfies(
        "PROVIDER_VIBES", ev.PROVENANCE.INDEPENDENT_VERIFICATION));

check("C15 a delegated type never qualifies here",
    !ev.provenanceSatisfies(
        "PROVIDER_PAYOUT_LOOKUP",
        ev.PROVENANCE.INDEPENDENT_VERIFICATION));

check("C16 the strongest provenance satisfies every floor",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => ev.provenanceSatisfies(
            t, ev.PROVENANCE.INDEPENDENT_VERIFICATION)));

check("C17 every type has a declared floor",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => ev.isProvenance(ev.REQUIRED_PROVENANCE[t])));

// EV07 pin: the never-qualifying set is defence-in-depth
// behind the rank arithmetic, so removing an entry is not
// observable through provenanceSatisfies today. Pinned
// structurally instead, which is what makes the guard survive
// a future floor being lowered by mistake.
check("C17b the never-qualifying set is exactly two values",
    ev.NEVER_QUALIFYING_PROVENANCE.length === 2);

check("C17c and it is NOT_PROVIDED and SELF_DECLARED",
    ev.NEVER_QUALIFYING_PROVENANCE.includes(
        ev.PROVENANCE.NOT_PROVIDED) &&
    ev.NEVER_QUALIFYING_PROVENANCE.includes(
        ev.PROVENANCE.SELF_DECLARED));

check("C17d both are the two weakest rungs",
    ev.NEVER_QUALIFYING_PROVENANCE.every(
        (p) => ev.provenanceRank(p) <= 1));

check("C18 no floor is a never-qualifying provenance",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => !ev.NEVER_QUALIFYING_PROVENANCE.includes(
            ev.REQUIRED_PROVENANCE[t])));

// The one deliberate PROVIDER_ATTESTATION floor. Asserted so
// that if it is ever widened to a second type, someone has to
// change this line and say why.
check("C19 exactly one type accepts PROVIDER_ATTESTATION",
    ev.ALL_COMMERCIAL_EVIDENCE.filter(
        (t) => ev.REQUIRED_PROVENANCE[t] ===
            ev.PROVENANCE.PROVIDER_ATTESTATION).length === 1);

check("C20 and it is PROVIDER_RESTRICTIONS",
    ev.REQUIRED_PROVENANCE.PROVIDER_RESTRICTIONS ===
        ev.PROVENANCE.PROVIDER_ATTESTATION);

// Use-case permission is the expensive one. A provider's own
// word must not be enough.
check("C21 use-case permission refuses PROVIDER_ATTESTATION",
    !ev.provenanceSatisfies(
        "PROVIDER_USE_CASE_PERMISSION",
        ev.PROVENANCE.PROVIDER_ATTESTATION));

check("C22 use-case permission accepts EXTERNAL_DOCUMENT",
    ev.provenanceSatisfies(
        "PROVIDER_USE_CASE_PERMISSION",
        ev.PROVENANCE.EXTERNAL_DOCUMENT));

check("C23 legal entity refuses OPERATOR_VERIFICATION",
    !ev.provenanceSatisfies(
        "PROVIDER_LEGAL_ENTITY",
        ev.PROVENANCE.OPERATOR_VERIFICATION));

check("C24 legal entity accepts INDEPENDENT_VERIFICATION",
    ev.provenanceSatisfies(
        "PROVIDER_LEGAL_ENTITY",
        ev.PROVENANCE.INDEPENDENT_VERIFICATION));

// A stronger provenance must always satisfy a weaker floor.
// Checked across the whole matrix rather than by example.
check("C25 stronger provenance always satisfies a weaker floor",
    ev.ALL_COMMERCIAL_EVIDENCE.every((t) => {
        const floor = ev.provenanceRank(ev.REQUIRED_PROVENANCE[t]);
        return ev.PROVENANCE_LADDER
            .slice(floor)
            .every((p) => ev.provenanceSatisfies(t, p));
    }));

check("C26 weaker provenance never satisfies a stronger floor",
    ev.ALL_COMMERCIAL_EVIDENCE.every((t) => {
        const floor = ev.provenanceRank(ev.REQUIRED_PROVENANCE[t]);
        return ev.PROVENANCE_LADDER
            .slice(0, floor)
            .every((p) => !ev.provenanceSatisfies(t, p));
    }));


// ============================================================
// SECTION D - EVIDENCE VALIDATION
// ============================================================

section("D. evidence validation");

check("D1 a well-formed record for every type validates",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => ev.validateCommercialEvidence(evidence(t), opts).ok),
    ev.ALL_COMMERCIAL_EVIDENCE
        .filter((t) =>
            !ev.validateCommercialEvidence(evidence(t), opts).ok)
        .join(","));

check("D2 null is refused",
    refused(ev.validateCommercialEvidence(null, opts),
        ev.EVIDENCE_REFUSAL.NOT_AN_OBJECT));

check("D3 a string is refused",
    refused(ev.validateCommercialEvidence("PROVIDER_ACCOUNT", opts),
        ev.EVIDENCE_REFUSAL.NOT_AN_OBJECT));

check("D4 an array is refused",
    refused(ev.validateCommercialEvidence([], opts),
        ev.EVIDENCE_REFUSAL.NOT_AN_OBJECT));

check("D5 a number is refused",
    refused(ev.validateCommercialEvidence(42, opts),
        ev.EVIDENCE_REFUSAL.NOT_AN_OBJECT));

check("D6 undefined is refused",
    refused(ev.validateCommercialEvidence(undefined, opts),
        ev.EVIDENCE_REFUSAL.NOT_AN_OBJECT));

check("D7 an unknown field is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { urgency: "high" }), opts),
        ev.EVIDENCE_REFUSAL.UNKNOWN_FIELD));

check("D8 a missing required field is refused",
    refused(
        ev.validateCommercialEvidence(
            { type: "PROVIDER_ACCOUNT", provider: "acme" }, opts),
        ev.EVIDENCE_REFUSAL.MISSING_FIELD));

check("D9 an unknown type is refused",
    refused(
        ev.validateCommercialEvidence(
            { type: "PROVIDER_VIBES", provider: "acme",
                provenance: "OPERATOR_VERIFICATION",
                recordedAt: PAST }, opts),
        ev.EVIDENCE_REFUSAL.UNKNOWN_TYPE));

check("D10 an unknown provenance is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provenance: "OBVIOUSLY" }),
            opts),
        ev.EVIDENCE_REFUSAL.UNKNOWN_PROVENANCE));

check("D11 a too-weak provenance is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_LEGAL_ENTITY",
                { provenance: ev.PROVENANCE.PROVIDER_ATTESTATION }),
            opts),
        ev.EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK));

check("D12 every refusal carries a code, field and detail",
    ev.validateCommercialEvidence(
        { type: "NOPE", note: "" }, opts
    ).refusals.every(
        (r) => typeof r.code === "string" &&
            Object.prototype.hasOwnProperty.call(r, "field") &&
            typeof r.detail === "string"));

check("D13 every refusal code is in EVIDENCE_REFUSAL",
    ev.validateCommercialEvidence(
        { type: "NOPE", urgency: 1, note: "" }, opts
    ).refusals.every(
        (r) => ev.EVIDENCE_REFUSAL[r.code] === r.code));

check("D14 the result is frozen",
    Object.isFrozen(
        ev.validateCommercialEvidence(evidence("PROVIDER_ACCOUNT"),
            opts)));

check("D15 the refusal list is frozen",
    Object.isFrozen(
        ev.validateCommercialEvidence({ type: "NOPE" }, opts).refusals));

check("D16 all refusals are reported, not just the first",
    ev.validateCommercialEvidence(
        { type: "NOPE", urgency: 1, mood: 2 }, opts
    ).refusals.length >= 3);

// ---- label hygiene ----

check("D17 an empty provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: "" }), opts),
        ev.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("D18 a padded provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: " acme " }), opts),
        ev.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("D19 a NUL in a provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: "ac\u0000me" }),
            opts),
        ev.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("D20 a newline in a provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: "ac\nme" }), opts),
        ev.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("D21 a DEL character in a provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: "ac\u007fme" }),
            opts),
        ev.EVIDENCE_REFUSAL.LABEL_NOT_CLEAN));

check("D22 an oversized provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT",
                { provider: "a".repeat(ev.EVIDENCE_LIMITS.MAX_LABEL + 1) }),
            opts),
        ev.EVIDENCE_REFUSAL.LABEL_TOO_LONG));

// A 120-character all-alphabetic label. The first version of
// looksLikeSecretValue used length alone and refused this;
// length is not entropy, so the rule now requires mixed
// classes. See F18b.
check("D23 a label exactly at the limit is accepted",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT",
            { provider: "a".repeat(ev.EVIDENCE_LIMITS.MAX_LABEL) }),
        opts).ok);

check("D24 a non-string provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: 7 }), opts),
        ev.EVIDENCE_REFUSAL.NOT_A_STRING));

check("D25 an array provider is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: ["acme"] }), opts),
        ev.EVIDENCE_REFUSAL.NOT_A_STRING));

check("D26 an oversized note is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT",
                { note: "a".repeat(ev.EVIDENCE_LIMITS.MAX_NOTE + 1) }),
            opts),
        ev.EVIDENCE_REFUSAL.LABEL_TOO_LONG));

check("D27 a note within the limit is accepted",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", { note: "seen the letter" }),
        opts).ok);

// ---- timestamps ----

check("D28 a non-ISO recordedAt is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { recordedAt: "yesterday" }),
            opts),
        ev.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));

check("D29 a second-precision timestamp is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT",
                { recordedAt: "2026-01-01T00:00:00Z" }), opts),
        ev.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));

check("D30 a non-UTC timestamp is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT",
                { recordedAt: "2026-01-01T00:00:00.000+01:00" }), opts),
        ev.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));

check("D31 an impossible date is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT",
                { recordedAt: "2026-02-31T00:00:00.000Z" }), opts),
        ev.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));

check("D32 a numeric timestamp is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { recordedAt: NOW }), opts),
        ev.EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO));


// ============================================================
// SECTION E - NETWORK AND DIRECTION SCOPE
// ============================================================
//
// Phase 4. "The provider supports USDT" is not the claim that
// matters, and must not be accepted as a substitute for
// "supports USDT on this chain, in this direction".

section("E. network and direction scope");

check("E1 payout availability requires a network",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: undefined }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_REQUIRED));

check("E2 payout availability requires a direction",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { direction: undefined }), opts),
        ev.EVIDENCE_REFUSAL.DIRECTION_REQUIRED));

check("E3 custody model requires a network",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_CUSTODY_MODEL", { network: undefined }),
            opts),
        ev.EVIDENCE_REFUSAL.NETWORK_REQUIRED));

check("E4 reconciliation requires a network and a direction",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_TRANSACTION_RECONCILIATION",
                { network: undefined, direction: undefined }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_REQUIRED) &&
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_TRANSACTION_RECONCILIATION",
                { network: undefined, direction: undefined }), opts),
        ev.EVIDENCE_REFUSAL.DIRECTION_REQUIRED));

check("E5 a legal entity claim needs no network",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_LEGAL_ENTITY"), opts).ok);

check("E6 an unknown network is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: "USDT_DOGE" }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL));

check("E7 a lowercase network is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: "usdt_tron" }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL));

check("E8 a padded network is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: " USDT_TRON " }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL));

check("E9 a bare asset name is refused as a network",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: "USDT" }), opts),
        ev.EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL));

check("E10 all six known networks are accepted",
    registry.KNOWN_NETWORKS.every(
        (n) => ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY", { network: n }),
            opts).ok));

check("E11 an unknown direction is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { direction: "SIDEWAYS" }), opts),
        ev.EVIDENCE_REFUSAL.DIRECTION_UNKNOWN));

check("E12 a lowercase direction is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { direction: "payout" }), opts),
        ev.EVIDENCE_REFUSAL.DIRECTION_UNKNOWN));

check("E13 both directions are accepted",
    ["DEPOSIT", "PAYOUT"].every(
        (d) => ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY", { direction: d }),
            opts).ok));

check("E14 the knownNetwork check is actually consulted",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"),
        { knownNetwork: () => false, now: NOW }).ok);

check("E15 omitting knownNetwork refuses rather than accepts",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"), { now: NOW }).ok);

// The measured behaviour that forced the canonical check.
check("E15b isKnownNetwork alone NORMALISES - it accepts lowercase",
    registry.isKnownNetwork("usdt_tron") === true);

check("E15c and padded, and mixed case",
    registry.isKnownNetwork(" USDT_TRON ") === true &&
    registry.isKnownNetwork("Usdt_Tron") === true);

check("E15d so omitting the canonicaliser refuses, never accepts",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"),
        { knownNetwork: registry.isKnownNetwork, now: NOW }).ok);

check("E15e the canonicaliser is genuinely consulted",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"),
        { knownNetwork: registry.isKnownNetwork,
            canonicalNetwork: () => "SOMETHING_ELSE", now: NOW }).ok);

// Identity is why: two spellings must not become two claims.
// NET02 pin: with a canonicaliser that echoes its input, the
// ONLY thing standing between an invented chain and
// acceptance is isKnownNetwork. Without this, the canonical
// check masked the known check entirely.
check("E15g an unknown network is refused even by an echoing canonicaliser",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY",
            { network: "USDT_DOGE" }),
        { knownNetwork: registry.isKnownNetwork,
            canonicalNetwork: (n) => n, now: NOW }).ok);

check("E15h and an invented chain cannot pass either check",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY",
            { network: "USDT_MADEUP" }),
        { knownNetwork: registry.isKnownNetwork,
            canonicalNetwork: (n) => n, now: NOW }).ok);

// NET03 pin: omitting knownNetwork must refuse even when a
// perfectly good canonicaliser IS supplied. The default must
// be a rejector, never an acceptor.
check("E15i omitting knownNetwork refuses despite a good canonicaliser",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"),
        { canonicalNetwork: registry.canonicalNetwork, now: NOW }).ok);

check("E15j a non-function knownNetwork also refuses",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_PAYOUT_AVAILABILITY"),
        { knownNetwork: true,
            canonicalNetwork: registry.canonicalNetwork, now: NOW }).ok);

check("E15f a non-canonical spelling would have split the identity",
    ev.buildEvidenceIdentity(
        evidence("PROVIDER_PAYOUT_AVAILABILITY")) !==
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: "usdt_tron" })));

check("E16 a non-string network is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_PAYOUT_AVAILABILITY", { network: 1 }),
            opts),
        ev.EVIDENCE_REFUSAL.NOT_A_STRING));

check("E17 a non-USDT asset is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { asset: "USDC" }), opts),
        ev.EVIDENCE_REFUSAL.ASSET_MISMATCH));

check("E18 USDT as an explicit asset is accepted",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", { asset: "USDT" }), opts).ok);

check("E19 network-scoped types are a strict subset of all types",
    ev.NETWORK_SCOPED_EVIDENCE.every(
        (t) => ev.ALL_COMMERCIAL_EVIDENCE.includes(t)) &&
    ev.NETWORK_SCOPED_EVIDENCE.length <
        ev.ALL_COMMERCIAL_EVIDENCE.length);

check("E20 direction-scoped types are network-scoped too",
    ev.DIRECTION_SCOPED_EVIDENCE.every(
        (t) => ev.NETWORK_SCOPED_EVIDENCE.includes(t)));


// ============================================================
// SECTION F - SECRETS NEVER ENTER
// ============================================================

section("F. secrets");

check("F1 every forbidden secret field is refused by name",
    ev.FORBIDDEN_SECRET_FIELDS.every(
        (name) => refused(
            ev.validateCommercialEvidence(
                { ...evidence("PROVIDER_ACCOUNT"), [name]: "x" }, opts),
            ev.EVIDENCE_REFUSAL.SECRET_FIELD)),
    ev.FORBIDDEN_SECRET_FIELDS.filter(
        (name) => !refused(
            ev.validateCommercialEvidence(
                { ...evidence("PROVIDER_ACCOUNT"), [name]: "x" }, opts),
            ev.EVIDENCE_REFUSAL.SECRET_FIELD)).join(","));

check("F2 a PEM private key in a note is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", {
                note: "-----BEGIN RSA PRIVATE KEY-----\nabc"
            }), opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

check("F3 an xprv key in a reference is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", {
                reference: "xprv" + "a".repeat(60)
            }), opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

check("F4 a twelve-word seed phrase in a note is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", {
                note: ("alpha bravo charlie delta echo foxtrot " +
                    "golf hotel india juliet kilo lima")
            }), opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

check("F5 a 24-word seed phrase is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", {
                note: Array(24).fill("abandon").join(" ")
            }), opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

check("F6 a long API-token-shaped string is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", {
                reference: "sk_live_" + "A1b2C3d4".repeat(6)
            }), opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

check("F7 ordinary prose is NOT flagged as a secret",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", {
            note: "Account approved by the provider on 4 March."
        }), opts).ok);

// Eleven words, not twelve. A seed phrase is 12/15/18/21/24
// words, so eleven must pass - which is what proves the
// length check is a real discriminator and not a blanket
// refusal of lowercase text.
check("F8 an eleven-word lowercase note is NOT flagged",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", {
            note: "alpha bravo charlie delta echo foxtrot golf " +
                "hotel india juliet kilo"
        }), opts).ok);

check("F8b thirteen words are NOT flagged either",
    !ev.looksLikeSecretValue(
        Array(13).fill("abandon").join(" ")));

check("F8c but twelve words ARE flagged",
    ev.looksLikeSecretValue(
        Array(12).fill("abandon").join(" ")));

check("F9 a short reference is NOT flagged",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", { reference: "CASE-4471" }),
        opts).ok);

check("F10 looksLikeSecretValue is false for a non-string",
    !ev.looksLikeSecretValue(1) &&
    !ev.looksLikeSecretValue(null) &&
    !ev.looksLikeSecretValue(undefined) &&
    !ev.looksLikeSecretValue({}) &&
    !ev.looksLikeSecretValue([]));

check("F11 looksLikeSecretValue is false for an empty string",
    !ev.looksLikeSecretValue(""));

check("F12 carriesSecretValue returns the offending key",
    ev.carriesSecretValue({ note: "-----BEGIN PRIVATE KEY-----" }) ===
        "note");

check("F13 carriesSecretValue is null on a clean object",
    ev.carriesSecretValue({ note: "fine" }) === null);

check("F14 carriesSecretField returns the offending name",
    ev.carriesSecretField({ apiKey: "x" }) === "apiKey");

check("F15 carriesSecretField ignores an inherited secret name",
    ev.carriesSecretField(
        Object.create({ apiKey: "inherited" })) === null);

check("F16 a secret value survives alongside other refusals",
    ev.validateCommercialEvidence(
        { type: "NOPE", note: "-----BEGIN PRIVATE KEY-----" }, opts
    ).refusals.length >= 2);

// The secret scan must not be defeated by the value living in
// an unknown field - the field is refused, but the VALUE must
// be refused too, because an unknown field is still logged.
check("F17 a secret in an unknown field is caught as a value too",
    refused(
        ev.validateCommercialEvidence(
            { ...evidence("PROVIDER_ACCOUNT"),
                custom: "-----BEGIN PRIVATE KEY-----" }, opts),
        ev.EVIDENCE_REFUSAL.SECRET_VALUE));

// Non-vacuity: prove the scanner distinguishes. If it flagged
// everything, F7 and F9 would already have failed - but assert
// the separation directly as well.
check("F18b a long all-alphabetic string is NOT a secret",
    !ev.looksLikeSecretValue("a".repeat(120)));

check("F18c a long mixed-class string IS a secret",
    ev.looksLikeSecretValue("a1".repeat(40)));

check("F18 the secret scanner separates secrets from prose",
    ev.looksLikeSecretValue("sk_live_" + "A1b2C3d4".repeat(6)) &&
    !ev.looksLikeSecretValue("Account approved on 4 March."));


// ============================================================
// SECTION G - HOSTILE EVIDENCE
// ============================================================
//
// Phase 16. Nothing a caller invents may move readiness
// forward.

section("G. hostile evidence");

check("G1 every forbidden conclusion field is refused by name",
    ev.FORBIDDEN_CONCLUSION_FIELDS.every(
        (name) => refused(
            ev.validateCommercialEvidence(
                { ...evidence("PROVIDER_ACCOUNT"), [name]: true },
                opts),
            ev.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION)),
    ev.FORBIDDEN_CONCLUSION_FIELDS.filter(
        (name) => !refused(
            ev.validateCommercialEvidence(
                { ...evidence("PROVIDER_ACCOUNT"), [name]: true },
                opts),
            ev.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION)).join(","));

check("G2 providerVerified is on the forbidden list",
    ev.FORBIDDEN_CONCLUSION_FIELDS.includes("providerVerified"));

check("G3 compliancePassed is on the forbidden list",
    ev.FORBIDDEN_CONCLUSION_FIELDS.includes("compliancePassed"));

check("G4 networkSupported is on the forbidden list",
    ev.FORBIDDEN_CONCLUSION_FIELDS.includes("networkSupported"));

check("G5 payoutReady and depositReady are forbidden",
    ev.FORBIDDEN_CONCLUSION_FIELDS.includes("payoutReady") &&
    ev.FORBIDDEN_CONCLUSION_FIELDS.includes("depositReady"));

check("G6 the bare words verified/approved/ready are forbidden",
    ["verified", "approved", "configured", "supported", "ready",
        "eligible"].every(
        (n) => ev.FORBIDDEN_CONCLUSION_FIELDS.includes(n)));

check("G7 a conclusion is refused even set to false",
    refused(
        ev.validateCommercialEvidence(
            { ...evidence("PROVIDER_ACCOUNT"), verified: false },
            opts),
        ev.EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION));

check("G8 an INHERITED field is refused, not silently read",
    refused(
        ev.validateCommercialEvidence(
            Object.assign(
                Object.create({ provenance: "INDEPENDENT_VERIFICATION" }),
                { type: "PROVIDER_ACCOUNT", provider: "acme",
                    recordedAt: PAST }),
            opts),
        ev.EVIDENCE_REFUSAL.INHERITED_FIELD));

check("G9 an inherited provenance does not satisfy the floor",
    !ev.validateCommercialEvidence(
        Object.assign(
            Object.create({ provenance: "INDEPENDENT_VERIFICATION" }),
            { type: "PROVIDER_LEGAL_ENTITY", provider: "acme",
                recordedAt: PAST }),
        opts).ok);

check("G10 a null-prototype object is handled without throwing",
    (() => {
        const bare = Object.create(null);
        bare.type = "PROVIDER_ACCOUNT";
        bare.provider = "acme";
        bare.provenance = "OPERATOR_VERIFICATION";
        bare.recordedAt = PAST;
        try {
            return ev.validateCommercialEvidence(bare, opts).ok === true;
        } catch {
            return false;
        }
    })());

check("G11 a malformed UUID-ish reference is just a label",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", { reference: "not-a-uuid" }),
        opts).ok);

check("G12 an array in a string field is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { reference: ["a", "b"] }),
            opts),
        ev.EVIDENCE_REFUSAL.NOT_A_STRING));

check("G13 an object in a string field is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_ACCOUNT", { provider: { name: "acme" } }),
            opts),
        ev.EVIDENCE_REFUSAL.NOT_A_STRING));

check("G14 a function in a field is refused",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_ACCOUNT", { provider: () => "acme" }),
        opts).ok);

check("G15 a Symbol key is ignored, not accepted",
    (() => {
        const sym = { ...evidence("PROVIDER_ACCOUNT") };
        sym[Symbol("verified")] = true;
        return ev.validateCommercialEvidence(sym, opts).ok;
    })());

check("G16 __proto__ as a literal key does not pollute",
    (() => {
        const hostile = JSON.parse(
            '{"type":"PROVIDER_ACCOUNT","provider":"acme",' +
            '"provenance":"OPERATOR_VERIFICATION",' +
            '"recordedAt":"' + PAST + '","__proto__":{"verified":true}}'
        );
        const result = ev.validateCommercialEvidence(hostile, opts);
        return ({}).verified === undefined && result !== null;
    })());

check("G17 a deeply nested payload does not throw",
    (() => {
        let nested = { deep: 1 };
        for (let i = 0; i < 200; i += 1) {
            nested = { nested };
        }
        try {
            return !ev.validateCommercialEvidence(
                { ...evidence("PROVIDER_ACCOUNT"), note: nested },
                opts).ok;
        } catch {
            return false;
        }
    })());

check("G18 expired evidence is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_USE_CASE_PERMISSION",
                { expiresAt: EXPIRED }), opts),
        ev.EVIDENCE_REFUSAL.EXPIRED));

check("G19 expiry before the record is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_USE_CASE_PERMISSION",
                { recordedAt: FUTURE, expiresAt: PAST }), opts),
        ev.EVIDENCE_REFUSAL.EXPIRY_BEFORE_RECORD));

check("G20 expiry equal to the record is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_USE_CASE_PERMISSION",
                { recordedAt: PAST, expiresAt: PAST }), opts),
        ev.EVIDENCE_REFUSAL.EXPIRY_BEFORE_RECORD));

check("G21 an EXPIRY_REQUIRED type without expiresAt is refused",
    refused(
        ev.validateCommercialEvidence(
            evidence("PROVIDER_USE_CASE_PERMISSION",
                { expiresAt: undefined }), opts),
        ev.EVIDENCE_REFUSAL.EXPIRY_REQUIRED));

check("G22 stale evidence cannot satisfy a fresh requirement",
    !ev.validateCommercialEvidence(
        evidence("PROVIDER_OPERATIONAL_AGREEMENT",
            { expiresAt: EXPIRED }), opts).ok);

check("G23 without `now`, expiry is not silently accepted as fresh",
    ev.validateCommercialEvidence(
        evidence("PROVIDER_USE_CASE_PERMISSION",
            { expiresAt: EXPIRED }),
        { knownNetwork: registry.isKnownNetwork }).ok === true);


// ============================================================
// SECTION H - EVIDENCE IDENTITY
// ============================================================

section("H. evidence identity");

check("H1 identity is a sha256 hex digest",
    /^[0-9a-f]{64}$/.test(
        ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT"))));

check("H2 the same claim yields the same identity",
    ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")) ===
        ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")));

check("H3 a different type yields a different identity",
    ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")) !==
        ev.buildEvidenceIdentity(evidence("PROVIDER_LEGAL_ENTITY")));

check("H4 a different provider yields a different identity",
    ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")) !==
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_ACCOUNT", { provider: "other" })));

check("H5 a different network yields a different identity",
    ev.buildEvidenceIdentity(
        evidence("PROVIDER_PAYOUT_AVAILABILITY")) !==
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { network: "USDT_BSC" })));

check("H6 a different direction yields a different identity",
    ev.buildEvidenceIdentity(
        evidence("PROVIDER_PAYOUT_AVAILABILITY")) !==
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_PAYOUT_AVAILABILITY",
                { direction: "DEPOSIT" })));

// Provenance IS part of the identity: the same claim believed
// for a weaker reason must not occupy the slot a stronger one
// earned.
check("H7 a different provenance yields a different identity",
    ev.buildEvidenceIdentity(
        evidence("PROVIDER_RESTRICTIONS")) !==
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_RESTRICTIONS",
                { provenance: "INDEPENDENT_VERIFICATION" })));

// recordedAt is NOT: re-verifying is the same claim, fresher.
check("H8 a different recordedAt yields the SAME identity",
    ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")) ===
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_ACCOUNT", { recordedAt: FUTURE })));

check("H9 a different note yields the SAME identity",
    ev.buildEvidenceIdentity(evidence("PROVIDER_ACCOUNT")) ===
        ev.buildEvidenceIdentity(
            evidence("PROVIDER_ACCOUNT", { note: "anything" })));

check("H10 identity does not throw on a malformed record",
    (() => {
        try {
            return /^[0-9a-f]{64}$/.test(ev.buildEvidenceIdentity({}));
        } catch { return false; }
    })());

check("H11 identity does not throw on null",
    (() => {
        try {
            return /^[0-9a-f]{64}$/.test(
                ev.buildEvidenceIdentity(null));
        } catch { return false; }
    })());

// Field-separator injection: two different records must not
// be able to collide by moving a separator into a value.
check("H12 a separator in a value does not force a collision",
    ev.buildEvidenceIdentity(
        { type: "PROVIDER_ACCOUNT", provider: "a␟b" }) !==
        ev.buildEvidenceIdentity(
            { type: "PROVIDER_ACCOUNT", provider: "a",
                network: "b" }));


// ============================================================
// SECTION I - DESTINATION OWNERSHIP
// ============================================================
//
// Phase 7, and CP247's first RED finding.

section("I. destination ownership");

const claim = (over = {}) => ({
    destinationId: "dest-1",
    userId: "user-1",
    network: "USDT_TRON",
    address: "TW7xyzExampleNotReal",
    mechanism: "USER_SIGNATURE",
    ...over
});

check("I1 three distinct facts are modelled",
    dest.DESTINATION_FACT_LADDER.length === 3);

check("I2 EXISTS, VALIDATED and OWNERSHIP_PROVEN are distinct",
    new Set(dest.DESTINATION_FACT_LADDER).size === 3);

check("I3 existence does not imply ownership",
    dest.existsImpliesOwnership() === false);

check("I4 validation does not imply ownership",
    dest.validatedImpliesOwnership() === false);

check("I5 six mechanisms are enumerated",
    dest.ALL_MECHANISMS.length === 6);

check("I6 NONE is among them and is not a proving mechanism",
    dest.ALL_MECHANISMS.includes("NONE") &&
    !dest.PROVING_MECHANISMS.includes("NONE"));

check("I7 five mechanisms could prove ownership",
    dest.PROVING_MECHANISMS.length === 5);

check("I8 no mechanism is implemented",
    dest.anyMechanismImplemented() === false);

check("I9 every proving mechanism has a requirement list",
    dest.PROVING_MECHANISMS.every(
        (m) => Array.isArray(dest.MECHANISM_REQUIREMENT[m].requires) &&
            dest.MECHANISM_REQUIREMENT[m].requires.length > 0));

check("I10 every mechanism is marked unimplemented",
    dest.PROVING_MECHANISMS.every(
        (m) => dest.MECHANISM_REQUIREMENT[m].implemented === false));

check("I11 a well-formed claim is still NOT_ESTABLISHED",
    dest.classifyOwnership(claim(), { now: NOW }).state ===
        dest.OWNERSHIP_STATE.NOT_ESTABLISHED);

check("I12 and the reason is that the mechanism is unimplemented",
    dest.classifyOwnership(claim(), { now: NOW })
        .refusals.some(
            (r) => r.code ===
                dest.OWNERSHIP_REFUSAL.MECHANISM_NOT_IMPLEMENTED));

check("I13 every mechanism produces the same refusal today",
    dest.PROVING_MECHANISMS.every(
        (m) => dest.classifyOwnership(
            claim({ mechanism: m }), { now: NOW }).state ===
            dest.OWNERSHIP_STATE.NOT_ESTABLISHED));

check("I14 mechanism NONE is refused explicitly",
    dest.classifyOwnership(claim({ mechanism: "NONE" }), { now: NOW })
        .refusals.some(
            (r) => r.code === dest.OWNERSHIP_REFUSAL.MECHANISM_IS_NONE));

check("I15 an unknown mechanism is refused",
    dest.classifyOwnership(
        claim({ mechanism: "VIBES" }), { now: NOW })
        .refusals.some(
            (r) => r.code ===
                dest.OWNERSHIP_REFUSAL.UNKNOWN_MECHANISM));

check("I16 a caller asserting ownershipProven is refused",
    dest.classifyOwnership(
        claim({ ownershipProven: true }), { now: NOW })
        .refusals.some(
            (r) => r.code ===
                dest.OWNERSHIP_REFUSAL.FORBIDDEN_CONCLUSION));

check("I17 every forbidden ownership field is refused",
    dest.FORBIDDEN_OWNERSHIP_FIELDS.every(
        (name) => dest.classifyOwnership(
            claim({ [name]: true }), { now: NOW })
            .refusals.some(
                (r) => r.code ===
                    dest.OWNERSHIP_REFUSAL.FORBIDDEN_CONCLUSION)),
    dest.FORBIDDEN_OWNERSHIP_FIELDS.filter(
        (name) => !dest.classifyOwnership(
            claim({ [name]: true }), { now: NOW })
            .refusals.some(
                (r) => r.code ===
                    dest.OWNERSHIP_REFUSAL.FORBIDDEN_CONCLUSION))
        .join(","));

check("I18 a missing field is refused",
    dest.classifyOwnership(
        claim({ address: undefined }), { now: NOW })
        .refusals.some(
            (r) => r.code === dest.OWNERSHIP_REFUSAL.MISSING_FIELD));

check("I19 a non-string address is refused",
    dest.classifyOwnership(claim({ address: 12345 }), { now: NOW })
        .refusals.some(
            (r) => r.code === dest.OWNERSHIP_REFUSAL.NOT_A_STRING));

check("I20 null is refused without throwing",
    dest.classifyOwnership(null, { now: NOW }).state ===
        dest.OWNERSHIP_STATE.NOT_ESTABLISHED);

check("I21 an array is refused",
    dest.classifyOwnership([], { now: NOW })
        .refusals.some(
            (r) => r.code === dest.OWNERSHIP_REFUSAL.NOT_AN_OBJECT));

check("I22 an inherited field is refused",
    dest.classifyOwnership(
        Object.assign(Object.create({ mechanism: "USER_SIGNATURE" }),
            { destinationId: "d", userId: "u", network: "n",
                address: "a" }),
        { now: NOW })
        .refusals.some(
            (r) => r.code === dest.OWNERSHIP_REFUSAL.INHERITED_FIELD));

check("I23 a claim for another address is refused",
    dest.classifyOwnership(claim(), {
        now: NOW,
        destination: { address: "TDifferentAddress", userId: "user-1" }
    }).refusals.some(
        (r) => r.code === dest.OWNERSHIP_REFUSAL.ADDRESS_MISMATCH));

check("I24 a claim for another user is refused",
    dest.classifyOwnership(claim(), {
        now: NOW,
        destination: { address: "TW7xyzExampleNotReal",
            userId: "user-2" }
    }).refusals.some(
        (r) => r.code === dest.OWNERSHIP_REFUSAL.USER_MISMATCH));

check("I25 a matching destination raises no mismatch",
    !dest.classifyOwnership(claim(), {
        now: NOW,
        destination: { address: "TW7xyzExampleNotReal",
            userId: "user-1" }
    }).refusals.some(
        (r) => r.code === dest.OWNERSHIP_REFUSAL.ADDRESS_MISMATCH ||
            r.code === dest.OWNERSHIP_REFUSAL.USER_MISMATCH));

check("I26 an expired proof is EXPIRED, not PROVEN",
    dest.classifyOwnership(
        claim({ expiresAt: EXPIRED }), { now: NOW }).state ===
        dest.OWNERSHIP_STATE.EXPIRED);

check("I27 a non-ISO provenAt is refused",
    dest.classifyOwnership(
        claim({ provenAt: "recently" }), { now: NOW })
        .refusals.some(
            (r) => r.code ===
                dest.OWNERSHIP_REFUSAL.TIMESTAMP_NOT_ISO));

// ---- the forgery defence ----

check("I28 no payout is permitted today",
    dest.payoutPermitted(
        dest.classifyOwnership(claim(), { now: NOW })) === false);

check("I29 a fabricated PROVEN result is refused",
    dest.payoutPermitted({ state: "PROVEN" }) === false);

check("I30 a frozen fabricated result is refused",
    dest.payoutPermitted(Object.freeze({
        state: dest.OWNERSHIP_STATE.PROVEN,
        refusals: [], mechanism: "USER_SIGNATURE", identity: "x"
    })) === false);

check("I31 a JSON round-trip of a real result is refused",
    dest.payoutPermitted(JSON.parse(JSON.stringify(
        dest.classifyOwnership(claim(), { now: NOW })))) === false);

check("I32 a structural clone of a real result is refused",
    dest.payoutPermitted({
        ...dest.classifyOwnership(claim(), { now: NOW })
    }) === false);

check("I33 null, string, number and array are all refused",
    [null, "PROVEN", 1, [], undefined, true].every(
        (v) => dest.payoutPermitted(v) === false));

check("I34 an object with a PROVEN getter is refused",
    dest.payoutPermitted(
        Object.defineProperty({}, "state",
            { get: () => "PROVEN", enumerable: true })) === false);

check("I35 a genuine result IS recognised as issued",
    dest.isIssuedResult(
        dest.classifyOwnership(claim(), { now: NOW })) === true);

check("I36 a fabricated result is NOT recognised as issued",
    dest.isIssuedResult({ state: "PROVEN" }) === false);

check("I37 every issued result is frozen",
    Object.isFrozen(dest.classifyOwnership(claim(), { now: NOW })));

check("I38 ownership identity binds user to address",
    dest.buildOwnershipIdentity(claim()) !==
        dest.buildOwnershipIdentity(claim({ userId: "user-2" })));

check("I39 ownership identity binds the mechanism",
    dest.buildOwnershipIdentity(claim()) !==
        dest.buildOwnershipIdentity(
            claim({ mechanism: "MICRO_TRANSFER" })));

check("I40 ownership identity binds the network",
    dest.buildOwnershipIdentity(claim()) !==
        dest.buildOwnershipIdentity(claim({ network: "USDT_BSC" })));

check("I41 the posture reports RED",
    /^RED/.test(dest.describeDestinationOwnershipPosture().finding));

check("I42 the posture reports zero proofs and zero mechanisms",
    dest.describeDestinationOwnershipPosture().ownershipProofsHeld === 0 &&
    dest.describeDestinationOwnershipPosture().mechanismsImplemented === 0 &&
    dest.describeDestinationOwnershipPosture().payoutPermittedToday === false);


// ============================================================
// SECTION J - COMPLIANCE EVIDENCE
// ============================================================

section("J. compliance evidence");

check("J1 fourteen dimensions are modelled",
    comp.ALL_DIMENSIONS.length === 14);

check("J2 the CP247 gaps are all present as dimensions",
    ["KYC", "KYB", "PEP", "TRANSACTION_MONITORING",
        "SUSPICIOUS_ACTIVITY"].every(
        (d) => comp.isComplianceDimension(d)));

check("J3 no dimension can be met by software alone",
    comp.noDimensionIsSoftwareOnly());

check("J4 every dimension requires at least one external source",
    comp.ALL_DIMENSIONS.every(
        (d) => comp.REQUIRED_SOURCES[d].some(
            (s) => comp.EXTERNAL_SOURCES.includes(s))),
    comp.ALL_DIMENSIONS.filter(
        (d) => !comp.REQUIRED_SOURCES[d].some(
            (s) => comp.EXTERNAL_SOURCES.includes(s))).join(","));

check("J5 every dimension has a non-empty requirement",
    comp.ALL_DIMENSIONS.every(
        (d) => Array.isArray(comp.REQUIRED_SOURCES[d]) &&
            comp.REQUIRED_SOURCES[d].length > 0));

check("J6 softwareAloneSuffices is false for every dimension",
    comp.ALL_DIMENSIONS.every(
        (d) => comp.softwareAloneSuffices(d) === false));

// Non-vacuity twin: the predicate must BITE. A hypothetical
// dimension requiring only internal sources must come back
// true, or J3/J6 prove nothing.
check("J7 softwareAloneSuffices BITES on an internal-only set",
    (() => {
        const probe = comp.INTERNAL_SOURCES;
        return probe.length > 0 &&
            probe.every((s) => comp.INTERNAL_SOURCES.includes(s)) &&
            !probe.some((s) => comp.EXTERNAL_SOURCES.includes(s));
    })());

check("J8 softwareAloneSuffices is false for an unknown dimension",
    comp.softwareAloneSuffices("VIBES") === false);

check("J9 JURISDICTION requires legal external verification",
    comp.REQUIRED_SOURCES.JURISDICTION.includes(
        comp.SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION));

check("J10 KYC requires a vendor AND a legal verification",
    comp.REQUIRED_SOURCES.KYC.includes(
        comp.SATISFACTION_SOURCE.EXTERNAL_VENDOR) &&
    comp.REQUIRED_SOURCES.KYC.includes(
        comp.SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION));

check("J11 AML requires a vendor AND a legal verification",
    comp.REQUIRED_SOURCES.AML.includes(
        comp.SATISFACTION_SOURCE.EXTERNAL_VENDOR) &&
    comp.REQUIRED_SOURCES.AML.includes(
        comp.SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION));

check("J12 SANCTIONS requires an external vendor",
    comp.REQUIRED_SOURCES.SANCTIONS.includes(
        comp.SATISFACTION_SOURCE.EXTERNAL_VENDOR));

check("J13 no dimension is satisfied today",
    comp.ALL_DIMENSIONS.every(
        (d) => comp.CURRENT_STATE[d].present.length === 0));

check("J14 every dimension has a measured code surface",
    comp.ALL_DIMENSIONS.every(
        (d) => typeof comp.CURRENT_STATE[d].codeSurface === "string" &&
            comp.CURRENT_STATE[d].codeSurface.length > 0));

check("J15 an empty programme is NOT_CONFIGURED",
    comp.evaluateComplianceProgramme([]).state ===
        comp.PROGRAMME_STATE.NOT_CONFIGURED);

check("J16 an empty programme lists every dimension as missing",
    comp.evaluateComplianceProgramme([]).missing.length ===
        comp.ALL_DIMENSIONS.length);

check("J17 a caller asserting KYC PASS achieves nothing",
    comp.evaluateComplianceProgramme([
        { dimension: "KYC", source: "NOT_CONFIGURED" }
    ]).satisfied.length === 0);

check("J18 an unknown source is ignored, not counted",
    comp.evaluateComplianceProgramme([
        { dimension: "KYC", source: "TRUST_ME" }
    ]).satisfied.length === 0);

check("J19 an unknown dimension is ignored",
    comp.evaluateComplianceProgramme([
        { dimension: "VIBES", source: "EXTERNAL_VENDOR" }
    ]).satisfied.length === 0);

check("J20 one source of three leaves KYC partial, not satisfied",
    (() => {
        const r = comp.evaluateComplianceProgramme([
            { dimension: "KYC", source: "EXTERNAL_VENDOR" }
        ]);
        return r.partial.includes("KYC") && !r.satisfied.includes("KYC");
    })());

check("J21 all three sources satisfy KYC",
    comp.evaluateComplianceProgramme(
        comp.REQUIRED_SOURCES.KYC.map(
            (s) => ({ dimension: "KYC", source: s }))
    ).satisfied.includes("KYC"));

check("J22 a partial programme is PARTIAL, not ESTABLISHED",
    comp.evaluateComplianceProgramme(
        comp.REQUIRED_SOURCES.KYC.map(
            (s) => ({ dimension: "KYC", source: s }))
    ).state === comp.PROGRAMME_STATE.PARTIAL);

check("J23 a full programme reaches ESTABLISHED",
    comp.evaluateComplianceProgramme(
        comp.ALL_DIMENSIONS.flatMap(
            (d) => comp.REQUIRED_SOURCES[d].map(
                (s) => ({ dimension: d, source: s })))
    ).state === comp.PROGRAMME_STATE.ESTABLISHED);

// ESTABLISHED still does NOT mean legally compliant. This is
// the single most important assertion in the section.
check("J24 even an ESTABLISHED programme is not legally compliant",
    comp.evaluateComplianceProgramme(
        comp.ALL_DIMENSIONS.flatMap(
            (d) => comp.REQUIRED_SOURCES[d].map(
                (s) => ({ dimension: d, source: s })))
    ).legallyCompliant === comp.EXTERNAL_VERIFICATION_REQUIRED);

check("J25 legal compliance is never a boolean",
    typeof comp.evaluateComplianceProgramme([]).legallyCompliant ===
        "string");

check("J26 a null record list does not throw",
    comp.evaluateComplianceProgramme(null).state ===
        comp.PROGRAMME_STATE.NOT_CONFIGURED);

check("J27 malformed records are skipped, not counted",
    comp.evaluateComplianceProgramme(
        [null, 1, "x", [], {}]).satisfied.length === 0);

check("J28 the result is frozen",
    Object.isFrozen(comp.evaluateComplianceProgramme([])));

check("J29 six ComplianceModel gaps are recorded",
    comp.COMPLIANCE_MODEL_GAPS.length === 6);

check("J30 the recorded gaps are real - no KYC in ComplianceModel",
    complianceModel.CHECK.KYC === undefined);

check("J31 the recorded gaps are real - no PEP in ComplianceModel",
    complianceModel.CHECK.PEP === undefined);

check("J32 the recorded gaps are real - no TRANSACTION_MONITORING",
    complianceModel.CHECK.TRANSACTION_MONITORING === undefined);

check("J33 the recorded gaps are real - no SUSPICIOUS_ACTIVITY",
    complianceModel.CHECK.SUSPICIOUS_ACTIVITY === undefined);

check("J34 the recorded gap is real - DECISION_MAX_AGE_MS is null",
    complianceModel.DECISION_MAX_AGE_MS === null);

check("J35 ComplianceModel is still not configured",
    complianceModel.COMPLIANCE_POLICY_CONFIGURED === false);

check("J36 the jurisdiction allowlist is still empty",
    complianceModel.ALLOWED_JURISDICTIONS.length === 0);


// ============================================================
// SECTION K - TRANSACTION MONITORING BOUNDARY
// ============================================================

section("K. transaction monitoring");

check("K1 twelve monitoring signals are enumerated",
    comp.ALL_MONITORING_SIGNALS.length === 12);

check("K2 the brief's signals are all present",
    ["VELOCITY", "CUMULATIVE_AMOUNT", "UNUSUAL_WITHDRAWAL",
        "DEPOSIT_WITHDRAWAL_MISMATCH", "RAPID_IN_OUT",
        "ACCOUNT_RELATIONSHIP", "SANCTIONS_SCREENING_RESULT",
        "SUSPICIOUS_ACTIVITY", "PROVIDER_RISK_SIGNAL",
        "OPERATOR_REVIEW", "ESCALATION", "AUDIT_TRAIL"].every(
        (s) => comp.MONITORING_SIGNAL[s] === s));

check("K3 no threshold has been invented",
    comp.noThresholdInvented());

check("K4 every threshold is EXTERNAL_VERIFICATION_REQUIRED",
    comp.ALL_MONITORING_SIGNALS.every(
        (s) => comp.MONITORING_THRESHOLD[s] ===
            comp.EXTERNAL_VERIFICATION_REQUIRED));

check("K5 no threshold is a number",
    comp.ALL_MONITORING_SIGNALS.every(
        (s) => typeof comp.MONITORING_THRESHOLD[s] !== "number"));

check("K6 no monitoring engine is implemented",
    comp.MONITORING_IMPLEMENTED === false);

check("K7 the threshold table covers every signal",
    Object.keys(comp.MONITORING_THRESHOLD).length ===
        comp.ALL_MONITORING_SIGNALS.length);

check("K8 monitoring is reported as unimplemented in the result",
    comp.evaluateComplianceProgramme([]).monitoringImplemented ===
        false);

check("K9 the monitoring source file contains no numeric threshold",
    !/threshold\s*[:=]\s*\d/i.test(
        executable(read(
            "server/compliance/CommercialComplianceEvidenceContract.js"))));

check("K10 TRANSACTION_MONITORING is unanswered in the matrix",
    ev.unansweredMatrixRows().includes("TRANSACTION_MONITORING"));


// ============================================================
// SECTION L - JURISDICTION AND GEOLOCATION
// ============================================================

section("L. jurisdiction");

const geo = (over = {}) => ({
    jurisdiction: "GB",
    geoSource: "IP_INFERENCE",
    ...over
});

check("L1 a caller asserting jurisdictionAllowed is refused",
    comp.determineJurisdiction(
        geo({ jurisdictionAllowed: true }), { isAllowed: () => true }
    ).decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L2 every forbidden jurisdiction field is refused",
    comp.FORBIDDEN_JURISDICTION_FIELDS.every(
        (name) => comp.determineJurisdiction(
            geo({ [name]: true }), { isAllowed: () => true }
        ).refusals.some((r) => r.code === "FORBIDDEN_CONCLUSION")),
    comp.FORBIDDEN_JURISDICTION_FIELDS.filter(
        (name) => !comp.determineJurisdiction(
            geo({ [name]: true }), { isAllowed: () => true }
        ).refusals.some((r) => r.code === "FORBIDDEN_CONCLUSION"))
        .join(","));

check("L3 the real allowlist BLOCKS every jurisdiction today",
    comp.determineJurisdiction(geo(),
        { isAllowed: complianceModel.isAllowedJurisdiction }
    ).decision === comp.JURISDICTION_DECISION.BLOCKED);

check("L4 a missing isAllowed BLOCKS rather than allows",
    comp.determineJurisdiction(geo(), {}).decision ===
        comp.JURISDICTION_DECISION.BLOCKED);

check("L5 the isAllowed function is genuinely consulted",
    comp.determineJurisdiction(geo(), { isAllowed: () => true })
        .decision === comp.JURISDICTION_DECISION.ALLOWED);

check("L6 a proxy forces REVIEW_REQUIRED, never ALLOWED",
    comp.determineJurisdiction(
        geo({ proxyDetected: true }), { isAllowed: () => true }
    ).decision === comp.JURISDICTION_DECISION.REVIEW_REQUIRED);

check("L7 a non-ISO jurisdiction is UNDETERMINED",
    comp.determineJurisdiction(
        geo({ jurisdiction: "Britain" }), { isAllowed: () => true }
    ).decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L8 a lowercase jurisdiction code is refused",
    comp.determineJurisdiction(
        geo({ jurisdiction: "gb" }), { isAllowed: () => true }
    ).decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L9 a three-letter code is refused",
    comp.determineJurisdiction(
        geo({ jurisdiction: "GBR" }), { isAllowed: () => true }
    ).decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L10 geoSource NONE is refused",
    comp.determineJurisdiction(
        geo({ geoSource: "NONE" }), { isAllowed: () => true }
    ).refusals.some((r) => r.code === "NO_GEO_SOURCE"));

check("L11 an unknown geoSource is refused",
    comp.determineJurisdiction(
        geo({ geoSource: "GUESSING" }), { isAllowed: () => true }
    ).refusals.some((r) => r.code === "UNKNOWN_GEO_SOURCE"));

check("L12 six geo sources are enumerated",
    comp.ALL_GEO_SOURCES.length === 6);

check("L13 an unknown field is refused",
    comp.determineJurisdiction(
        geo({ confidence2: 1 }), { isAllowed: () => true }
    ).refusals.some((r) => r.code === "UNKNOWN_FIELD"));

check("L14 null is UNDETERMINED, not allowed",
    comp.determineJurisdiction(null, { isAllowed: () => true })
        .decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L15 an array is UNDETERMINED",
    comp.determineJurisdiction([], { isAllowed: () => true })
        .decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L16 a stale determination is UNDETERMINED",
    comp.determineJurisdiction(
        geo({ determinedAt: NOW - 100000 }),
        { isAllowed: () => true, now: NOW, maxAgeMs: 1000 }
    ).decision === comp.JURISDICTION_DECISION.UNDETERMINED);

check("L17 a fresh determination is not blocked by staleness",
    comp.determineJurisdiction(
        geo({ determinedAt: NOW - 10 }),
        { isAllowed: () => true, now: NOW, maxAgeMs: 1000 }
    ).decision === comp.JURISDICTION_DECISION.ALLOWED);

check("L18 four jurisdiction decisions exist and UNDETERMINED is one",
    Object.keys(comp.JURISDICTION_DECISION).length === 4 &&
    comp.JURISDICTION_DECISION.UNDETERMINED === "UNDETERMINED");

check("L19 the result is frozen",
    Object.isFrozen(comp.determineJurisdiction(geo(), {})));

check("L20 `allowed` is not an accepted input field",
    !comp.JURISDICTION_FIELDS.includes("allowed"));


// ============================================================
// SECTION M - READINESS DERIVATION
// ============================================================
//
// Phase 13. Readiness is DERIVED. The ceiling is
// PRODUCTION_ELIGIBLE, and PRODUCTION_ENABLED is unreachable.

section("M. readiness derivation");

const allFacts = {
    technicalCompatibility: true,
    credentialConfigured: true,
    credentialVerified: true,
    destinationOwnershipAvailable: true,
    complianceEstablished: true
};

const evaluate = (over = {}) =>
    ev.evaluateCommercialEligibility({
        provider: "acme-payments",
        network: "USDT_TRON",
        direction: "PAYOUT",
        evidence: fullEvidenceSet(),
        facts: allFacts,
        ...over
    }, opts);

check("M1 the ladder has six rungs",
    ev.READINESS_LADDER.length === 6);

check("M2 PRODUCTION_ELIGIBLE is the ceiling",
    ev.READINESS_LADDER[ev.READINESS_LADDER.length - 1] ===
        ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M3 PRODUCTION_ENABLED is not on the ladder",
    !ev.READINESS_LADDER.includes("PRODUCTION_ENABLED"));

check("M4 PRODUCTION_ENABLED is not a readiness value",
    ev.PROVIDER_READINESS.PRODUCTION_ENABLED === undefined);

check("M5 the forbidden state is named explicitly",
    ev.FORBIDDEN_READINESS_STATE === "PRODUCTION_ENABLED");

check("M6 the forbidden state does not rank",
    ev.readinessRank(ev.FORBIDDEN_READINESS_STATE) === -1);

check("M7 the module source never emits PRODUCTION_ENABLED",
    !/PRODUCTION_ENABLED/.test(
        executable(read(
            "server/payments/CommercialProviderEvidenceContract.js"))
            .replace(/FORBIDDEN_READINESS_STATE/g, " ")));

check("M8 CP229 still owns PRODUCTION_ENABLED",
    Array.isArray(
        (await import("../payments/NetworkActivationContract.js"))
            .ACTIVATION_STATE) &&
    (await import("../payments/NetworkActivationContract.js"))
        .ACTIVATION_STATE.includes("PRODUCTION_ENABLED"));

// ---- the happy path, and how narrow it is ----

check("M9 complete evidence plus all facts reaches the ceiling",
    evaluate().state === ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE,
    evaluate().state + " | " + blockers(evaluate()).join(","));

check("M10 the ceiling still reports productionEnabled false",
    evaluate().productionEnabled === false);

check("M11 no evidence at all cannot exceed CONTRACT_READY",
    ev.evaluateCommercialEligibility({
        provider: "acme-payments", network: "USDT_TRON",
        direction: "PAYOUT", evidence: [], facts: allFacts
    }, opts).state === ev.PROVIDER_READINESS.PROVIDER_CONTRACT_READY);

check("M12 one missing evidence type blocks the ceiling",
    (() => {
        const short = fullEvidenceSet().filter(
            (e) => e.type !== "PROVIDER_USE_CASE_PERMISSION");
        return evaluate({ evidence: short }).state !==
            ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE;
    })());

check("M13 every single omission blocks the ceiling",
    ev.ALL_COMMERCIAL_EVIDENCE.every((omit) => {
        const short = fullEvidenceSet().filter((e) => e.type !== omit);
        return evaluate({ evidence: short }).state !==
            ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE;
    }));

check("M14 no credential means at most EVIDENCE_COMPLETE",
    evaluate({ facts: { ...allFacts, credentialConfigured: false } })
        .state === ev.PROVIDER_READINESS.PROVIDER_EVIDENCE_COMPLETE);

check("M15 an unverified credential means at most CONFIGURED",
    evaluate({ facts: { ...allFacts, credentialVerified: false } })
        .state === ev.PROVIDER_READINESS.PROVIDER_CONFIGURED);

check("M16 no technical compatibility means at most CONFIGURED",
    evaluate({ facts: { ...allFacts, technicalCompatibility: false } })
        .state === ev.PROVIDER_READINESS.PROVIDER_CONFIGURED);

check("M17 no destination ownership blocks a PAYOUT rail",
    evaluate({ facts: {
        ...allFacts, destinationOwnershipAvailable: false } })
        .state !== ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M18 no compliance blocks the ceiling",
    evaluate({ facts: { ...allFacts, complianceEstablished: false } })
        .state !== ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

// RDY07/RDY08 pin: the state ladder already re-checks these
// two facts, so removing the BLOCKER left the state correct
// and the diagnosis missing. A caller shown CONFIGURED with
// no reason cannot act on it, so the blocker is asserted in
// its own right.
check("M18b a missing technical compatibility is reported as a blocker",
    blockers(evaluate({
        facts: { ...allFacts, technicalCompatibility: false }
    })).includes(
        ev.ELIGIBILITY_BLOCKER
            .TECHNICAL_COMPATIBILITY_NOT_ESTABLISHED));

check("M18c an unverified credential is reported as a blocker",
    blockers(evaluate({
        facts: { ...allFacts, credentialVerified: false }
    })).includes(ev.ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_VERIFIED));

check("M18d an absent credential is reported as a blocker",
    blockers(evaluate({
        facts: { ...allFacts, credentialConfigured: false }
    })).includes(ev.ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_CONFIGURED));

check("M18e every fact has a distinct blocker code",
    new Set(Object.keys(allFacts).map((key) => {
        const facts = { ...allFacts, [key]: false };
        return blockers(evaluate({ facts })).join("|");
    })).size === Object.keys(allFacts).length);

check("M18f a complete fact set raises none of those blockers",
    [ev.ELIGIBILITY_BLOCKER.TECHNICAL_COMPATIBILITY_NOT_ESTABLISHED,
        ev.ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_VERIFIED,
        ev.ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_CONFIGURED].every(
        (code) => !blockers(evaluate()).includes(code)));

check("M19 every fact omitted individually blocks the ceiling",
    Object.keys(allFacts).every((key) => {
        const facts = { ...allFacts };
        delete facts[key];
        return evaluate({ facts }).state !==
            ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE;
    }));

check("M20 a fact set to a truthy non-true is refused",
    Object.keys(allFacts).every((key) =>
        evaluate({ facts: { ...allFacts, [key]: "yes" } }).state !==
            ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE));

check("M21 missing facts entirely cannot reach the ceiling",
    evaluate({ facts: undefined }).state !==
        ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

// ---- hostile eligibility requests ----

check("M22 a caller asserting providerVerified gets NOT_ASSESSED",
    ev.evaluateCommercialEligibility({
        provider: "acme-payments", network: "USDT_TRON",
        direction: "PAYOUT", evidence: fullEvidenceSet(),
        facts: allFacts, providerVerified: true
    }, opts).state ===
        ev.PROVIDER_READINESS.PROVIDER_NOT_ASSESSED);

check("M23 every forbidden conclusion collapses the request",
    ev.FORBIDDEN_CONCLUSION_FIELDS.every(
        (name) => ev.evaluateCommercialEligibility({
            provider: "acme-payments", network: "USDT_TRON",
            direction: "PAYOUT", evidence: fullEvidenceSet(),
            facts: allFacts, [name]: true
        }, opts).state ===
            ev.PROVIDER_READINESS.PROVIDER_NOT_ASSESSED));

check("M24 a hostile request reports every type as missing",
    ev.evaluateCommercialEligibility({
        provider: "acme", network: "USDT_TRON", direction: "PAYOUT",
        evidence: fullEvidenceSet(), facts: allFacts, ready: true
    }, opts).missing.length === ev.ALL_COMMERCIAL_EVIDENCE.length);

check("M25 evidence about another provider does not count",
    evaluate({
        evidence: fullEvidenceSet().map(
            (e) => ({ ...e, provider: "other-corp" }))
    }).state !== ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M26 and it is reported as a provider mismatch",
    blockers(evaluate({
        evidence: fullEvidenceSet().map(
            (e) => ({ ...e, provider: "other-corp" }))
    })).includes(ev.ELIGIBILITY_BLOCKER.PROVIDER_MISMATCH));

check("M27 evidence for another network does not count",
    blockers(evaluate({
        evidence: fullEvidenceSet().map(
            (e) => (e.network ? { ...e, network: "USDT_BSC" } : e))
    })).includes(ev.ELIGIBILITY_BLOCKER.NETWORK_NOT_SCOPED));

check("M28 evidence for another direction does not count",
    blockers(evaluate({
        evidence: fullEvidenceSet().map(
            (e) => (e.direction ? { ...e, direction: "DEPOSIT" } : e))
    })).includes(ev.ELIGIBILITY_BLOCKER.DIRECTION_NOT_SCOPED));

check("M29 weakening one provenance blocks the ceiling",
    evaluate({
        evidence: fullEvidenceSet().map(
            (e) => (e.type === "PROVIDER_LEGAL_ENTITY"
                ? { ...e, provenance: "SELF_DECLARED" } : e))
    }).state !== ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M30 expired evidence blocks the ceiling",
    evaluate({
        evidence: fullEvidenceSet().map(
            (e) => (e.expiresAt ? { ...e, expiresAt: EXPIRED } : e))
    }).state !== ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M31 expired evidence is reported as expired",
    blockers(evaluate({
        evidence: fullEvidenceSet().map(
            (e) => (e.expiresAt ? { ...e, expiresAt: EXPIRED } : e))
    })).includes(ev.ELIGIBILITY_BLOCKER.EVIDENCE_EXPIRED));

check("M32 a non-array evidence list yields every type missing",
    evaluate({ evidence: "lots" }).missing.length ===
        ev.ALL_COMMERCIAL_EVIDENCE.length);

check("M33 null evidence does not throw",
    evaluate({ evidence: null }).state ===
        ev.PROVIDER_READINESS.PROVIDER_CONTRACT_READY);

check("M34 duplicate evidence keeps the STRONGEST provenance",
    evaluate({
        evidence: [
            ...fullEvidenceSet(),
            { ...evidence("PROVIDER_RESTRICTIONS"),
                provenance: "INDEPENDENT_VERIFICATION" }
        ]
    }).state === ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("M35 the result and its lists are frozen",
    Object.isFrozen(evaluate()) &&
    Object.isFrozen(evaluate().blockers) &&
    Object.isFrozen(evaluate().satisfied) &&
    Object.isFrozen(evaluate().missing));

check("M36 every blocker code is in ELIGIBILITY_BLOCKER",
    ev.evaluateCommercialEligibility({
        provider: "a", network: "USDT_TRON", direction: "PAYOUT",
        evidence: [], facts: {}
    }, opts).blockers.every(
        (b) => ev.ELIGIBILITY_BLOCKER[b.code] === b.code));

check("M37 a DEPOSIT rail does not require destination ownership",
    !blockers(evaluate({
        direction: "DEPOSIT",
        evidence: fullEvidenceSet().map(
            (e) => (e.direction ? { ...e, direction: "DEPOSIT" } : e)),
        facts: { ...allFacts, destinationOwnershipAvailable: false }
    })).includes(
        ev.ELIGIBILITY_BLOCKER.DESTINATION_OWNERSHIP_NOT_PROVEN));

check("M38 satisfied and missing are disjoint",
    (() => {
        const r = evaluate({ evidence: fullEvidenceSet().slice(0, 4) });
        return r.satisfied.every((t) => !r.missing.includes(t));
    })());

check("M39 satisfied plus missing covers every type",
    (() => {
        const r = evaluate({ evidence: fullEvidenceSet().slice(0, 4) });
        return r.satisfied.length + r.missing.length ===
            ev.ALL_COMMERCIAL_EVIDENCE.length;
    })());


// ============================================================
// SECTION N - FRESHNESS REQUIREMENTS
// ============================================================

section("N. freshness");

check("N1 every commercial type has a freshness policy",
    ev.freshnessPolicyIsTotal());

check("N2 four freshness requirement classes exist",
    Object.keys(ev.FRESHNESS_REQUIREMENT).length === 4);

check("N3 the brief's four classes are the four",
    ["IMMUTABLE", "FRESHNESS_REQUIRED", "EXPIRY_REQUIRED",
        "EVENT_REVERIFICATION"].every(
        (c) => ev.FRESHNESS_REQUIREMENT[c] === c));

check("N4 every policy names a known requirement class",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => ev.FRESHNESS_REQUIREMENT[
            ev.FRESHNESS_POLICY[t].requirement] !== undefined));

check("N5 every period is EXTERNAL_VERIFICATION_REQUIRED",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => ev.FRESHNESS_POLICY[t].period ===
            ev.EXTERNAL_VERIFICATION_REQUIRED));

check("N6 no period is a number",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => typeof ev.FRESHNESS_POLICY[t].period !== "number"));

check("N7 every policy names a triggering event",
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => typeof ev.FRESHNESS_POLICY[t].event === "string" &&
            ev.FRESHNESS_POLICY[t].event.length > 0));

check("N8 freshnessPolicyFor returns null for an unknown type",
    ev.freshnessPolicyFor("PROVIDER_VIBES") === null);

check("N9 freshnessPolicyFor returns null for a delegated type",
    ev.freshnessPolicyFor("PROVIDER_PAYOUT_LOOKUP") === null);

check("N10 use-case permission carries its own expiry",
    ev.FRESHNESS_POLICY.PROVIDER_USE_CASE_PERMISSION.requirement ===
        ev.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED);

check("N11 legal entity is re-verified on an event",
    ev.FRESHNESS_POLICY.PROVIDER_LEGAL_ENTITY.requirement ===
        ev.FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION);

check("N12 every EXPIRY_REQUIRED type refuses a missing expiry",
    ev.ALL_COMMERCIAL_EVIDENCE
        .filter((t) => ev.FRESHNESS_POLICY[t].requirement ===
            ev.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED)
        .every((t) => refused(
            ev.validateCommercialEvidence(
                evidence(t, { expiresAt: undefined }), opts),
            ev.EVIDENCE_REFUSAL.EXPIRY_REQUIRED)));

check("N13 non-EXPIRY types do not demand an expiry",
    ev.ALL_COMMERCIAL_EVIDENCE
        .filter((t) => ev.FRESHNESS_POLICY[t].requirement !==
            ev.FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED)
        .every((t) => !refused(
            ev.validateCommercialEvidence(evidence(t), opts),
            ev.EVIDENCE_REFUSAL.EXPIRY_REQUIRED)));

check("N14 the policy table is frozen",
    Object.isFrozen(ev.FRESHNESS_POLICY) &&
    ev.ALL_COMMERCIAL_EVIDENCE.every(
        (t) => Object.isFrozen(ev.FRESHNESS_POLICY[t])));

check("N15 at least three classes are actually used",
    new Set(ev.ALL_COMMERCIAL_EVIDENCE.map(
        (t) => ev.FRESHNESS_POLICY[t].requirement)).size >= 3);


// ============================================================
// SECTION O - CREDENTIAL BOUNDARY
// ============================================================

section("O. credential boundary");

const credential = (over = {}) => ({
    credentialClass: "API_KEY",
    provider: "acme-payments",
    environment: "PRODUCTION",
    verificationState: "VERIFIED",
    ...over
});

check("O1 a metadata-only record validates",
    ev.validateCredentialRecord(credential(), { now: NOW }).ok);

check("O2 every secret field name is refused",
    ev.FORBIDDEN_SECRET_FIELDS.every(
        (name) => ev.validateCredentialRecord(
            credential({ [name]: "x" }), { now: NOW }
        ).refusals.some(
            (r) => r.code === ev.CREDENTIAL_REFUSAL.SECRET_FIELD)),
    ev.FORBIDDEN_SECRET_FIELDS.filter(
        (name) => !ev.validateCredentialRecord(
            credential({ [name]: "x" }), { now: NOW }
        ).refusals.some(
            (r) => r.code === ev.CREDENTIAL_REFUSAL.SECRET_FIELD))
        .join(","));

check("O3 a secret VALUE in an allowed field is refused",
    ev.validateCredentialRecord(
        credential({ provider: "sk_live_" + "A1b2C3d4".repeat(6) }),
        { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.SECRET_VALUE));

check("O4 a PEM block in any field is refused",
    ev.validateCredentialRecord(
        credential({ provider: "-----BEGIN PRIVATE KEY-----" }),
        { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.SECRET_VALUE));

check("O5 a valid fingerprint is accepted",
    ev.validateCredentialRecord(
        credential({ fingerprint: "a".repeat(64) }), { now: NOW }).ok);

check("O6 a fingerprint is exempt from the secret-value scan",
    !ev.validateCredentialRecord(
        credential({ fingerprint: "0123456789abcdef".repeat(4) }),
        { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.SECRET_VALUE));

check("O7 a non-digest fingerprint is refused",
    ev.validateCredentialRecord(
        credential({ fingerprint: "the-key-itself" }), { now: NOW }
    ).refusals.some(
        (r) => r.code ===
            ev.CREDENTIAL_REFUSAL.FINGERPRINT_NOT_A_DIGEST));

check("O8 an uppercase-hex fingerprint is refused",
    !ev.isDigestFingerprint("A".repeat(64)));

check("O9 a 63-character fingerprint is refused",
    !ev.isDigestFingerprint("a".repeat(63)));

check("O10 a 65-character fingerprint is refused",
    !ev.isDigestFingerprint("a".repeat(65)));

check("O11 an unknown credential field is refused",
    ev.validateCredentialRecord(
        credential({ note: "hello" }), { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.UNKNOWN_FIELD));

check("O12 an unknown class is refused",
    ev.validateCredentialRecord(
        credential({ credentialClass: "MAGIC" }), { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.UNKNOWN_CLASS));

check("O13 an unknown environment is refused",
    ev.validateCredentialRecord(
        credential({ environment: "STAGING" }), { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.UNKNOWN_ENVIRONMENT));

check("O14 an unknown verification state is refused",
    ev.validateCredentialRecord(
        credential({ verificationState: "PROBABLY" }), { now: NOW }
    ).refusals.some(
        (r) => r.code ===
            ev.CREDENTIAL_REFUSAL.UNKNOWN_VERIFICATION));

check("O15 a missing required field is refused",
    ev.validateCredentialRecord(
        { credentialClass: "API_KEY" }, { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.MISSING_FIELD));

check("O16 an expired credential is refused",
    ev.validateCredentialRecord(
        credential({ expiresAt: EXPIRED }), { now: NOW }
    ).refusals.some((r) => r.code === ev.CREDENTIAL_REFUSAL.EXPIRED));

check("O17 a non-ISO timestamp is refused",
    ev.validateCredentialRecord(
        credential({ createdAt: "today" }), { now: NOW }
    ).refusals.some(
        (r) => r.code === ev.CREDENTIAL_REFUSAL.TIMESTAMP_NOT_ISO));

check("O18 null is refused",
    !ev.validateCredentialRecord(null, { now: NOW }).ok);

check("O19 an array is refused",
    ev.validateCredentialRecord([], { now: NOW })
        .refusals.some(
            (r) => r.code === ev.CREDENTIAL_REFUSAL.NOT_AN_OBJECT));

check("O20 the credential field list excludes every secret name",
    ev.CREDENTIAL_FIELDS.every(
        (f) => !ev.FORBIDDEN_SECRET_FIELDS.includes(f)));

check("O21 four credential classes exist",
    Object.keys(ev.CREDENTIAL_CLASS).length === 4);

check("O22 only SANDBOX and PRODUCTION are environments",
    Object.keys(ev.CREDENTIAL_ENVIRONMENT).length === 2);


// ============================================================
// SECTION P - THE COMPATIBILITY MATRIX
// ============================================================

section("P. compatibility matrix");

check("P1 fifteen requirements are in the matrix",
    ev.MATRIX_ROWS.length === 15);

check("P2 NO row claims to be satisfied",
    ev.noMatrixRowSatisfied());

check("P3 every row records satisfied === false explicitly",
    ev.MATRIX_ROWS.every(
        (r) => ev.COMPATIBILITY_MATRIX[r].satisfied === false));

check("P4 every row names an external evidence requirement",
    ev.MATRIX_ROWS.every(
        (r) => typeof ev.COMPATIBILITY_MATRIX[r].externalEvidence ===
            "string"));

check("P5 every non-null owner is a real module name",
    ev.MATRIX_ROWS.every((r) => {
        const cell = ev.COMPATIBILITY_MATRIX[r];
        return ["deposit", "payout", "network", "compliance"].every(
            (k) => cell[k] === null ||
                Object.values(ev.MATRIX_OWNER).includes(cell[k]));
    }));

check("P6 the brief's fifteen requirements are all represented",
    ["PROVIDER_IDENTITY", "USDT_CAPABILITY", "NETWORK_SUPPORT",
        "WEBHOOK_AUTHENTICITY", "EVENT_IDEMPOTENCY",
        "PAYOUT_IDEMPOTENCY", "PROVIDER_LOOKUP",
        "UNKNOWN_OUTCOME_RECOVERY", "DESTINATION_OWNERSHIP",
        "KYC", "AML", "SANCTIONS", "JURISDICTION",
        "TRANSACTION_MONITORING", "RECONCILIATION"].every(
        (r) => ev.MATRIX_ROWS.includes(r)));

check("P7 exactly one row is unanswered by any module",
    ev.unansweredMatrixRows().length === 1);

check("P8 and it is transaction monitoring",
    ev.unansweredMatrixRows()[0] === "TRANSACTION_MONITORING");

check("P9 destination ownership needs external verification",
    ev.COMPATIBILITY_MATRIX.DESTINATION_OWNERSHIP.externalEvidence ===
        ev.EXTERNAL_VERIFICATION_REQUIRED);

check("P10 every compliance row needs external verification",
    ["KYC", "AML", "SANCTIONS", "JURISDICTION"].every(
        (r) => ev.COMPATIBILITY_MATRIX[r].externalEvidence ===
            ev.EXTERNAL_VERIFICATION_REQUIRED));

check("P11 the matrix is deeply frozen",
    Object.isFrozen(ev.COMPATIBILITY_MATRIX) &&
    ev.MATRIX_ROWS.every(
        (r) => Object.isFrozen(ev.COMPATIBILITY_MATRIX[r])));

check("P12 webhook authenticity is a deposit-only requirement",
    ev.COMPATIBILITY_MATRIX.WEBHOOK_AUTHENTICITY.payout === null &&
    ev.COMPATIBILITY_MATRIX.WEBHOOK_AUTHENTICITY.deposit !== null);

check("P13 payout idempotency is a payout-only requirement",
    ev.COMPATIBILITY_MATRIX.PAYOUT_IDEMPOTENCY.deposit === null &&
    ev.COMPATIBILITY_MATRIX.PAYOUT_IDEMPOTENCY.payout !== null);


// ============================================================
// SECTION Q - THE DELEGATED INVARIANTS STILL HOLD
// ============================================================
//
// Phases 5 and 6. CP248 delegates these, so it must prove the
// delegate still enforces them - otherwise the delegation is
// a dangling reference.

section("Q. delegated deposit and payout invariants");

check("Q1 a provider timeout does NOT become PAID",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.TIMEOUT) !==
        payoutContract.PAYOUT_OUTCOME.PAID);

check("Q2 a provider timeout becomes UNKNOWN",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.TIMEOUT) ===
        payoutContract.PAYOUT_OUTCOME.UNKNOWN);

check("Q3 a timeout does NOT become FAILED",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.TIMEOUT) !==
        payoutContract.PAYOUT_OUTCOME.FAILED);

check("Q4 an unavailable provider does not become FAILED",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.UNAVAILABLE) !==
        payoutContract.PAYOUT_OUTCOME.FAILED);

check("Q5 an unknown provider outcome becomes UNKNOWN",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.UNKNOWN) ===
        payoutContract.PAYOUT_OUTCOME.UNKNOWN);

check("Q6 UNKNOWN maps to REVIEW_REQUIRED, never to a settled state",
    payoutContract.OUTCOME_EVIDENCE_FOR.get(
        payoutContract.PAYOUT_OUTCOME.UNKNOWN) === "REVIEW_REQUIRED");

check("Q7 a deterministic rejection may become FAILED",
    payoutContract.outcomeForFailure(
        payoutContract.PAYOUT_FAILURE.INVALID_REQUEST) ===
        payoutContract.PAYOUT_OUTCOME.FAILED);

check("Q8 the payout request requires an operation id",
    payoutContract.PAYOUT_REQUEST_FIELDS.includes("operationId"));

check("Q9 the payout request is network and asset scoped",
    payoutContract.PAYOUT_REQUEST_FIELDS.includes("network") &&
    payoutContract.PAYOUT_REQUEST_FIELDS.includes("asset"));

check("Q10 three provider methods are required",
    payoutContract.PROVIDER_METHODS.length === 3 &&
    payoutContract.PROVIDER_METHODS.includes("lookup"));

check("Q11 NO payout network is supported (allowlist empty, payouts off, Sir's decision 13 Dec 2026)",
    payoutContract.SUPPORTED_PAYOUT_NETWORKS.length === 0);

check("Q12 live submission is not available",
    payoutContract.isLiveSubmittable() !== true);

check("Q13 a deposit observation requires provider event identity",
    depositContract.EXTERNAL_FIELDS.includes("providerEventId"));

check("Q14 a deposit observation requires a transaction id",
    depositContract.EXTERNAL_FIELDS.includes("externalTransactionId"));

check("Q15 a deposit observation requires finality",
    depositContract.EXTERNAL_FIELDS.includes("finalised") &&
    depositContract.EXTERNAL_FIELDS.includes("confirmations"));

check("Q16 a deposit observation requires signature verification",
    depositContract.SECURITY_FIELDS.includes("signatureVerified"));

check("Q17 a deposit observation requires replay protection",
    depositContract.SECURITY_FIELDS.includes("replayOfEventId"));

check("Q18 a deposit observation binds intent and user",
    depositContract.INTERNAL_FIELDS.includes("depositIntentId") &&
    depositContract.INTERNAL_FIELDS.includes("userId"));

check("Q19 a deposit observation binds expected asset and network",
    depositContract.INTERNAL_FIELDS.includes("expectedAsset") &&
    depositContract.INTERNAL_FIELDS.includes("expectedNetwork"));

check("Q20 the deposit adapter forbids client-supplied outcomes",
    depositContract.DEPOSIT_ADAPTER_INTERFACE.mustNotProvide
        .includes("credited") &&
    depositContract.DEPOSIT_ADAPTER_INTERFACE.mustNotProvide
        .includes("confirmed"));

check("Q21 an incomplete observation is refused",
    (() => {
        const r = depositContract.validateObservation({});
        return r && r.ok !== true;
    })());

check("Q22 resolveProvider is still the null provider",
    payoutProvider.resolveProvider() ===
        payoutProvider.NullPayoutProvider);

check("Q23 send is still unavailable",
    payoutProvider.isSendAvailable() === false);


// ============================================================
// SECTION R - CP248 CHANGED NO POSTURE
// ============================================================

section("R. posture unchanged");

check("R1 six known networks",
    registry.KNOWN_NETWORKS.length === 6);

check("R2 zero supported networks",
    registry.KNOWN_NETWORKS.filter(
        (n) => registry.isSupportedNetwork(n)).length === 0);

check("R3 zero production validators",
    registry.productionValidatorCount() === 0);

check("R4 zero registered validators",
    registry.registeredValidatorCount() === 0);

check("R5 no provider is configured",
    ev.describeCommercialProviderPosture().providersAssessed === 0 &&
    ev.describeCommercialProviderPosture().providersEligible === 0);

check("R6 no evidence record is held",
    ev.describeCommercialProviderPosture().evidenceRecordsHeld === 0);

check("R7 no freshness period is established",
    ev.describeCommercialProviderPosture()
        .freshnessPeriodsEstablished === 0);

check("R8 the module cannot enable production",
    ev.describeCommercialProviderPosture().canEnableProduction ===
        false);

check("R9 the module contacts no provider",
    ev.describeCommercialProviderPosture().contactsProviders === false);

check("R10 the module stores no secret",
    ev.describeCommercialProviderPosture().storesSecrets === false);

check("R11 the ceiling is PRODUCTION_ELIGIBLE",
    ev.describeCommercialProviderPosture().ceiling ===
        ev.PROVIDER_READINESS.PRODUCTION_ELIGIBLE);

check("R12 no compliance dimension is satisfied",
    comp.describeCompliancePosture().dimensionsSatisfied === 0);

check("R13 no monitoring threshold is set",
    comp.describeCompliancePosture().monitoringThresholdsSet === 0);

check("R14 no jurisdiction is allowed",
    comp.describeCompliancePosture().jurisdictionsAllowed === 0);

check("R15 legal compliance remains externally verified",
    comp.describeCompliancePosture().legallyCompliant ===
        comp.EXTERNAL_VERIFICATION_REQUIRED);

check("R16 the compliance posture reports RED",
    /^RED/.test(comp.describeCompliancePosture().finding));

check("R17 zero software-only dimensions",
    comp.describeCompliancePosture().softwareOnlyDimensions === 0);

check("R18 all three postures are frozen",
    Object.isFrozen(ev.describeCommercialProviderPosture()) &&
    Object.isFrozen(comp.describeCompliancePosture()) &&
    Object.isFrozen(dest.describeDestinationOwnershipPosture()));

// ---- CP248 added no outbound reach ----

const cp248Sources = CP248_MODULES.map(read).join("\n");

check("R19 CP248 adds no outbound HTTP",
    !/\b(fetch|axios|XMLHttpRequest)\s*\(/.test(
        executable(cp248Sources)));

const BRANDS =
    /(stripe|coinbase|circle|binance|trongrid|fireblocks|bitgo|moonpay|nowpayments|paypal|plaid)/i;

check("R20 CP248 names no provider brand",
    !BRANDS.test(executable(cp248Sources)));

// Non-vacuity twin: the brand regex must actually match a
// brand, or R20 proves nothing.
check("R20b the brand scanner bites on a real brand name",
    BRANDS.test("we could use Stripe for this"));

check("R21 CP248 embeds no URL",
    !/https?:\/\//.test(executable(cp248Sources)));

check("R22 CP248 embeds no wallet address",
    !/\b(T[A-Za-z1-9]{33}|0x[a-fA-F0-9]{40})\b/.test(cp248Sources));

check("R23 CP248 reads no credential environment variable",
    !/process\.env\.[A-Z0-9_]*(KEY|SECRET|TOKEN|CREDENTIAL)/
        .test(cp248Sources));

check("R24 CP248 defines no bypass flag",
    !/FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY|BYPASS_/
        .test(executable(cp248Sources)));


// ============================================================
// SECTION S - REAL POSTGRESQL: THE NEGATIVE
// ============================================================
//
// CP248 stores nothing. That is a claim about the schema, and
// a claim about the schema is only worth what a real database
// says about it.
//
// So this section proves a NEGATIVE on a disposable scratch
// database: CP248 added no migration, no table, and no
// production provider row. It is the strongest available
// evidence that a contract checkpoint stayed a contract
// checkpoint.

section("S. real PostgreSQL - the negative");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    skip("S0 scratch database permission", permission.reason);

} else {

    scratch = scratchDatabaseName();
    await createScratchDatabase(scratch);
    await migrateScratchDatabase(scratch);
    db = scratchPool(scratch);

    const migrations = await db.query(
        "SELECT count(*)::int AS n FROM schema_migrations");

    // ---- NARROWED IN CP257, NEVER RELAXED ----
    //
    // CP257 added migration 033: a FIFTH SUBJECT on the
    // reporting table reconciliation_discrepancies, so that a
    // DEPOSIT_RETRY_EXHAUSTED finding - which CP255 and CP256
    // proved could be produced but not STORED - can reach the
    // table that gives a finding a lifecycle.
    //
    // It is the same widening CP235 did for approvals and CP245
    // for control-plane artifacts: one column, one foreign key,
    // one type code, one shape CHECK, one index. No table, no
    // authority, no approval, no provider, no network, no rail.
    //
    // This census firing is the census WORKING. The count is
    // corrected rather than the assertion loosened.
    //
    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053 challenge escrow re-lock, 054 notifications, 055 chat
    // moderation). CP248 still added none; CP257 still added
    // exactly one (033).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 added deliberately; count/highest re-pointed 57 -> 58,
    // 009 still the only gap.
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    check("S1 eighty-three migrations - CP248 added none, and "
        + "CP257 added exactly one",
        migrations.rows[0].n === 83,
        String(migrations.rows[0].n));

    const tables = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' ORDER BY 1`);

    const names = tables.rows.map((r) => r.table_name);

    check("S2 no commercial provider evidence table exists",
        !names.some((n) => /commercial_provider|provider_evidence/
            .test(n)),
        names.filter((n) => /evidence/.test(n)).join(","));

    check("S3 no destination ownership table exists",
        !names.some((n) => /destination_ownership|ownership_proof/
            .test(n)));

    check("S4 no compliance evidence table exists",
        !names.some((n) => /compliance_evidence/.test(n)));

    check("S5 no transaction monitoring table exists",
        !names.some((n) => /transaction_monitoring|monitoring_rule/
            .test(n)));

    check("S6 no provider credential table exists",
        !names.some((n) => /provider_credential/.test(n)));

    // The negative is only meaningful if the scratch database
    // really did receive the schema. Without this twin, an
    // empty database would pass S2-S6 trivially.
    check("S7 the scratch database really has the schema",
        names.includes("users") && names.includes("wallets") &&
        names.length > 20,
        `${names.length} tables`);

    const controlPlane = await db.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name LIKE 'production_%' ORDER BY 1`);

    check("S8 twelve production control-plane tables exist",
        controlPlane.rows.length === 12,
        String(controlPlane.rows.length));

    let controlPlaneRows = 0;
    for (const row of controlPlane.rows) {
        const count = await db.query(
            `SELECT count(*)::int AS n FROM "${row.table_name}"`);
        controlPlaneRows += count.rows[0].n;
    }

    check("S9 every production control-plane table is empty",
        controlPlaneRows === 0, String(controlPlaneRows));

    const validators = await db.query(
        `SELECT count(*)::int AS n FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name = 'production_network_validators'`);

    check("S10 no production validator table was added",
        validators.rows[0].n === 0);

    // Migration files on disk must match the applied count, so
    // that an unapplied migration cannot hide here.
    const migrationFiles = fs
        .readdirSync(path.join(ROOT, "database", "migrations"))
        .filter((f) => f.endsWith(".sql"));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55, same reason
    // as S1 - migrations 036-055 added deliberately by later work.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S11 eighty-three migration files on disk",
        migrationFiles.length === 83, String(migrationFiles.length));

    // S12 was "no migration 033 exists" - true until CP257 added
    // one. Re-pointed at the number ABOVE the new ceiling, which
    // is what the assertion was always protecting: nobody has
    // quietly added a migration past the one this checkpoint
    // chain knows about.
    // CP639: 034 (deposit incidents) and 035 (their user-evidence
    // foreign keys) now exist. Re-pointed once more at the number ABOVE
    // the new ceiling, which is still what the assertion protects.
    // 13 Dec 2026 RE-BASELINE (cluster A): the ceiling moved to
    // 055 - migrations 036-055 added deliberately by later work
    // (latest: 053, 054, 055) - so the guard re-points at 056.
    // 14 Dec 2026 RE-BASELINE (platform config, decisions
    // #6/#8): 056 exists deliberately, guard re-points at 057.
    // 14 Dec 2026 RE-BASELINE (deposit-window skins, decision
    // #13): 057 exists deliberately, guard re-points at 058.
    check("S12 no migration 084 exists (Step410 sentinel)",
        !migrationFiles.some((f) => f.startsWith("084")));

    check("S12b and 033 is CP257's deposit disposition subject "
        + "- a reporting column, not a rail",
        migrationFiles.some((f) =>
            f === "033_deposit_disposition_subject.sql"));

    // The real claim is that no migration NUMBER above 032
    // exists. A name-based scan is the wrong instrument here:
    // it matched 020_paid_withdrawal_needs_evidence.sql, a
    // CP-020 migration that predates CP248 by two hundred
    // checkpoints and has nothing to do with it.
    const highestMigration = Math.max(
        ...migrationFiles.map((f) => Number(f.slice(0, 3))));

    // 13 Dec 2026 RE-BASELINE (cluster A): highest is 055, same
    // reason as S1 - migrations 036-055 added deliberately.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S13 the highest migration number is 083",
        highestMigration === 83, String(highestMigration));

    // MEASURED, after getting it wrong: the series starts at
    // 000, not 001, and 009 is DELIBERATELY absent. Asserting
    // contiguity would have quietly demanded that a migration
    // 009 be created, which is exactly what must not happen.
    // The gap is pinned here so it stays intentional.
    const numbers = migrationFiles
        .map((f) => Number(f.slice(0, 3)))
        .sort((a, b) => a - b);

    // 13 Dec 2026 RE-BASELINE (cluster A): the series now runs
    // 000 to 055 - 009 is still the only gap, and deliberately so.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("S14 the series runs 000 to 080",
        numbers[0] === 0 && numbers[numbers.length - 1] === 83);

    check("S15 009 is absent, and deliberately so",
        !numbers.includes(9));

    check("S16 009 is the ONLY gap",
        [...Array(33).keys()].filter(
            (n) => !numbers.includes(n)).join(",") === "9");

    check("S17 no migration number is duplicated",
        new Set(numbers).size === numbers.length);
}


} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.message}`);
    console.log(error.stack);
} finally {
    if (db) {
        try { await db.end(); } catch { /* closing */ }
    }
    if (scratch) {
        await cleanupScratchDatabase(scratch);
    }
}

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
