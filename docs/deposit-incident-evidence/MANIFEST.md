# Deposit incident evidence manifest

Evidence preserved by CP674 for `docs/CP670_OWNER_DECISION_REGISTER.md` and `docs/cp670-decision-register.json`. Files are copies with original filenames and unmodified contents. The scratchpad originals were not modified or deleted.

**Completeness:** all 9 sources referenced by the CP670 evidence inventory (E1-E9) existed and were archived and verified byte-identical (SHA-256). No inventory source is missing. This manifest covers only those 9 files; it does not claim to archive anything else (for example `cp666-results.json`, other CP6xx reports, or the CP658-CP660 records, which are not in the inventory and, for CP658-CP660, do not exist as files).

**Not archived by design:** PostgreSQL data, credentials, `.env` files, secrets, backups, logs, patch scripts, generators and scratch databases. A scan of the nine files for password assignments, connection strings and private keys found no hits.

**Copy method:** no-overwrite copy (COPYFILE_EXCL). The copy run created the destination directory and copied all nine files. Its summary output was interrupted by an unrelated error while writing a local result file, so a second pass compared every destination with its source and confirmed each was already preserved with an identical SHA-256 (nothing overwritten).

Original source directory (temporary scratchpad, outside the repository):

`C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\`

| ID | File | Archive path (repository-relative) | Checkpoint | Evidence purpose | Size (bytes) | SHA-256 | Copy / verification |
|---|---|---|---|---|---|---|---|
| E1 | `CP667-REPORT.md` | `docs/deposit-incident-evidence/CP667-REPORT.md` | CP667 | Full-run AMM/LWE 36-cell results, equivalence, poison and periodic simulations, limitations | 41099 | `322b12bdd664e23ca1d3ff17f8c7f19a34329cbecd28fd411da321e50da79c7a` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E2 | `CP668-REPORT.md` | `docs/deposit-incident-evidence/CP668-REPORT.md` | CP668 | Fairness definitions, policy comparison, performance-rule ambiguity, original D1-D10 register, implementation contract R1-R12 | 31233 | `318273c7b427949f64571ef738f8eea215c2bd474977e8e25c12c415688c86bf` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E3 | `CP669-REPORT.md` | `docs/deposit-incident-evidence/CP669-REPORT.md` | CP669 | AMM F1-F3, latency by split, crossover, four interpretations | 30595 | `9b8544b1d0944e22f289fd25d1377d55c60d5bf9ed99f197178a192f534f4982` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E4 | `cp667-results.json` | `docs/deposit-incident-evidence/cp667-results.json` | CP667 | Raw CP667 results. `observationIndexWriteCost` is null in this file | 1080461 | `4435a69ef08f7c9439e31de71f9406236ce89521ba65699546447af62e4f174c` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E5 | `cp669-results.json` | `docs/deposit-incident-evidence/cp669-results.json` | CP669 | Raw CP669 results | 564423 | `992b9be96b03d082f2a10c7624f4268fd616284660370f035765231f6fadbf01` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E6 | `cp669-results-summary.json` | `docs/deposit-incident-evidence/cp669-results-summary.json` | CP669 | Derived tallies and the four-interpretation arithmetic | 127840 | `3d7a3162fac39d715e3af30d2cf38fe3d776a5cab725c8a3fafbf28fb1e3872f` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E7 | `cp669-plans.json` | `docs/deposit-incident-evidence/cp669-plans.json` | CP669 | Plan observations are cited through E3/E5 (`planNoIndex`/`planIndex`, per-variant `nodeTypes`, `parallel`, `diskSort`) | 2467297 | `935ee26b86b7a2c687c6350b47f1945af1a578ded4b2536b9c2a1df5a3ea3d3e` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E8 | `CP666-REPORT.md` | `docs/deposit-incident-evidence/CP666-REPORT.md` | CP666 | Observation-index write cost, about +11% on the observation UPDATE, 3 runs, noisy | 40133 | `5b77722d30d0164ae80483ad41f74b34f4f0f5767911fa50d8aadbb2016550b5` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |
| E9 | `cp661-git-status-before.txt` | `docs/deposit-incident-evidence/cp661-git-status-before.txt` | CP661 | 420-line Git baseline | 18305 | `021112c93fe81ff53b439b7f2d18454efe19d0b543b7f5a86d10b8c45c0918c4` | COPIED; destination SHA-256 equals source SHA-256; source unchanged |

## Original source locations

- E1: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\CP667-REPORT.md`
- E2: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\CP668-REPORT.md`
- E3: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\CP669-REPORT.md`
- E4: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp667-results.json`
- E5: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp669-results.json`
- E6: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp669-results-summary.json`
- E7: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp669-plans.json`
- E8: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\CP666-REPORT.md`
- E9: `C:\Users\Mr Brown\AppData\Local\Temp\claude\f0c536cbdbdc6700\c8ea370d-ca23-4331-87e0-e29663673349\scratchpad\cp661-git-status-before.txt`

## Notes

- `cp669-plans.json` (E7) was only confirmed to parse in CP670; individual plans were not re-read there. Plan observations in the register come from `CP669-REPORT.md` and `cp669-results.json`.
- `cp661-git-status-before.txt` (E9) is the 420-line Git baseline; it lists file paths and status codes only.
- The generator that produced the register (`cp670-make-register.mjs`) is not archived: it depends on scratchpad paths and is not listed in the evidence inventory.
