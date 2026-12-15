import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";

// ============================================================
// RAPIER VERSION LOCK - client binary WASM, server compat
// (Wave 10, 2026-12-15)
// ============================================================
//
// The browser builds against @dimforge/rapier3d (binary .wasm
// asset); the server and these tests run
// @dimforge/rapier3d-compat (base64-in-JS), because Node cannot
// load the binary package. The split is one Vite alias over
// the one import site, src/game3d/physics/rapier.js.
//
// That is safe only while both packages are the SAME version:
// at 0.20.0 their .wasm binaries are byte-identical, so client
// and server run identical physics. Bump one without the
// other and the authoritative server silently starts playing
// a different game from the phone. This suite is the guard:
//
//   A. both packages pinned EXACT (no ^/~) at one version in
//      package.json, package-lock.json and node_modules;
//   B. the installed .wasm binaries are byte-identical;
//   C. the alias + shim shape: only rapier.js imports compat,
//      nothing in src/ imports the binary package directly
//      (Node would break), PhysicsWorld3D awaits initRapier()
//      and never RAPIER.init() (absent on the client);
//   D. nginx serves .wasm as application/wasm (streaming
//      compile) and gzips it.
//
// Run: node src/game3d/tests/RapierVersionLockTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");
const readBytes = (relative) => readFile(
    new URL(relative, import.meta.url));

function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .filter((line) => !line.trim().startsWith("//"))
        .join("\n");
}

console.log("\nRAPIER VERSION LOCK\n");

const pkg = JSON.parse(await read("../../../package.json"));
const lock = JSON.parse(await read("../../../package-lock.json"));

const CLIENT = "@dimforge/rapier3d";
const SERVER = "@dimforge/rapier3d-compat";

// ============================================================
section("A. one exact version, everywhere");
// ============================================================

{
    const clientPin = pkg.dependencies?.[CLIENT];
    const serverPin = pkg.dependencies?.[SERVER];

    check("A1 both Rapier packages are dependencies",
        typeof clientPin === "string" &&
        typeof serverPin === "string",
        JSON.stringify({ clientPin, serverPin }));

    check("A2 both pins are EXACT - no ^, ~ or range",
        /^\d+\.\d+\.\d+$/.test(clientPin || "") &&
        /^\d+\.\d+\.\d+$/.test(serverPin || ""),
        "a caret on either side is how the versions skew");

    check("A3 the pins are the SAME version",
        clientPin === serverPin,
        `${CLIENT}@${clientPin} vs ${SERVER}@${serverPin}`);

    const lockClient =
        lock.packages?.[`node_modules/${CLIENT}`]?.version;
    const lockServer =
        lock.packages?.[`node_modules/${SERVER}`]?.version;

    check("A4 the lockfile resolves both to the pinned version",
        lockClient === clientPin && lockServer === serverPin,
        JSON.stringify({ lockClient, lockServer }));

    const lockRoot = lock.packages?.[""]?.dependencies || {};

    check("A5 the lockfile root records the same exact pins",
        lockRoot[CLIENT] === clientPin &&
        lockRoot[SERVER] === serverPin);

    const installedClient = JSON.parse(await read(
        `../../../node_modules/${CLIENT}/package.json`));
    const installedServer = JSON.parse(await read(
        `../../../node_modules/${SERVER}/package.json`));

    check("A6 node_modules has both at the pinned version",
        installedClient.version === clientPin &&
        installedServer.version === serverPin,
        JSON.stringify({
            client: installedClient.version,
            server: installedServer.version
        }));
}

// ============================================================
section("B. the WASM binaries are byte-identical");
// ============================================================

{
    const clientWasm = await readBytes(
        `../../../node_modules/${CLIENT}/rapier_wasm3d_bg.wasm`);
    const serverWasm = await readBytes(
        `../../../node_modules/${SERVER}/dist/rapier_wasm3d_bg.wasm`);

    const md5 = (buf) => createHash("md5").update(buf).digest("hex");

    check("B1 both .wasm files are the same size",
        clientWasm.length === serverWasm.length,
        `${clientWasm.length} vs ${serverWasm.length}`);

    check("B2 both .wasm files hash identically",
        md5(clientWasm) === md5(serverWasm),
        `${md5(clientWasm)} vs ${md5(serverWasm)} - ` +
        "client and server would run different physics");
}

// ============================================================
section("C. one import site, alias swap, init shim");
// ============================================================

{
    const shim = executable(await read("../physics/rapier.js"));

    check("C1 the shim imports compat (the Node-resolvable name)",
        shim.includes(`from "${SERVER}"`));

    check("C2 initRapier guards the init call",
        /typeof RAPIER\.init === "function"/.test(shim) &&
        /await RAPIER\.init\(\)/.test(shim),
        "the binary package has no init; calling it would throw");

    const vite = executable(await read("../../../vite.config.js"));

    check("C3 Vite aliases compat to the binary package, exactly",
        /find:\s*\/\^@dimforge\\\/rapier3d-compat\$\//.test(vite) &&
        vite.includes(`replacement: "${CLIENT}"`),
        "an unanchored alias would rewrite subpath imports too");

    // Walk src/ (tests excluded - they may name the packages):
    // rapier.js must be the only compat importer, and nothing
    // may import the binary package directly, because every
    // src/ module in the physics graph also loads in Node.
    const offenders = [];
    const walk = async (dirUrl, rel) => {
        for (const entry of await readdir(dirUrl,
            { withFileTypes: true })) {
            const childRel = `${rel}/${entry.name}`;
            if (entry.isDirectory()) {
                if (entry.name !== "tests") {
                    await walk(new URL(`${entry.name}/`, dirUrl),
                        childRel);
                }
            } else if (entry.name.endsWith(".js")) {
                const src = executable(await readFile(
                    new URL(entry.name, dirUrl), "utf8"));
                if (src.includes(`"${CLIENT}"`) ||
                    src.includes(`'${CLIENT}'`)) {
                    offenders.push(`${childRel}: binary import`);
                }
                if (src.includes(`"${SERVER}"`) &&
                    childRel !== "src/game3d/physics/rapier.js") {
                    offenders.push(`${childRel}: compat import`);
                }
            }
        }
    };
    await walk(new URL("../../", import.meta.url), "src");

    check("C4 rapier.js is the only Rapier import site in src/",
        offenders.length === 0, offenders.join(", "));

    check("C3b dev excludes both packages from dep pre-bundling",
        /optimizeDeps:\s*\{[\s\S]{0,200}exclude:\s*\["@dimforge\/rapier3d",\s*"@dimforge\/rapier3d-compat"\]/
            .test(vite),
        "pre-bundling splits the wasm-bindgen glue in two and " +
        "PhysicsWorld3D.create() dies in vite dev (measured)");

    const world = executable(
        await read("../physics/PhysicsWorld3D.js"));

    check("C5 PhysicsWorld3D awaits the shim, never RAPIER.init",
        /await initRapier\(\)/.test(world) &&
        !/RAPIER\.init/.test(world));

    for (const [rel, name] of [
        ["../physics/CushionCornerFilter.js", "CushionCornerFilter"],
        ["../balls/PoolBall.js", "PoolBall"],
        ["../core/Pool3D.js", "Pool3D"]
    ]) {
        const src = executable(await read(rel));
        check(`C6 ${name} imports RAPIER from the shim`,
            /from\s+"[^"]*physics\/rapier\.js"|from\s+"\.\/rapier\.js"/
                .test(src));
    }
}

// ============================================================
section("D. nginx serves the wasm so it can stream-compile");
// ============================================================

{
    const nginx = await read(
        "../../../deploy/nginx.conf.example");

    check("D1 .wasm is pinned to application/wasm",
        /application\/wasm\s+wasm;/.test(nginx),
        "octet-stream breaks instantiateStreaming");

    check("D2 gzip covers application/wasm",
        /gzip_types[^;]*application\/wasm/.test(nginx),
        "otherwise the 2 MB wasm ships uncompressed");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
