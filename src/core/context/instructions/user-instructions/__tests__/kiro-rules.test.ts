import { load_steering_rule_variants } from "@core/prompts/system-prompt/tools/load_steering_rule"
import { ClineRulesToggles } from "@shared/cline-rules"
import { ModelFamily } from "@shared/prompts"
import { ClineDefaultTool, READ_ONLY_TOOLS } from "@shared/tools"
import { expect } from "chai"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { parseYamlFrontmatter } from "../frontmatter"
import {
	AutoRuleEntry,
	buildAutoRuleRegistry,
	evaluateKiroInclusion,
	getLocalKiroSteering,
	loadRuleContent,
	normalizeFileMatchPattern,
} from "../kiro-rules"
import { synchronizeRuleToggles } from "../rule-helpers"

// ---------------------------------------------------------------------------
// 4.2 — Inclusion mode dispatch (evaluateKiroInclusion)
// ---------------------------------------------------------------------------
describe("evaluateKiroInclusion", () => {
	it("always → included", () => {
		const result = evaluateKiroInclusion({ inclusion: "always" }, [])
		expect(result.included).to.equal(true)
	})

	it("manual → excluded", () => {
		const result = evaluateKiroInclusion({ inclusion: "manual" }, [])
		expect(result.included).to.equal(false)
	})

	it("fileMatch with matching patterns → included", () => {
		const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "src/**/*.ts" }, ["src/index.ts"])
		expect(result.included).to.equal(true)
	})

	it("fileMatch without patterns → excluded", () => {
		const result = evaluateKiroInclusion({ inclusion: "fileMatch" }, ["src/index.ts"])
		expect(result.included).to.equal(false)
	})

	it("fileMatch with no candidates → excluded", () => {
		const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "src/**/*.ts" }, [])
		expect(result.included).to.equal(false)
	})

	it("auto → excluded", () => {
		const result = evaluateKiroInclusion({ inclusion: "auto", description: "test" }, [])
		expect(result.included).to.equal(false)
	})

	it("auto without description → excluded", () => {
		const result = evaluateKiroInclusion({ inclusion: "auto" }, [])
		expect(result.included).to.equal(false)
	})

	it("unknown inclusion mode → included (with warning)", () => {
		const result = evaluateKiroInclusion({ inclusion: "bogus" }, [])
		expect(result.included).to.equal(true)
	})

	it("absent inclusion (no field) → included (default)", () => {
		const result = evaluateKiroInclusion({}, [])
		expect(result.included).to.equal(true)
	})
})

// ---------------------------------------------------------------------------
// 4.3 — fileMatchPattern matching (normalizeFileMatchPattern + evaluateKiroInclusion)
// ---------------------------------------------------------------------------
describe("fileMatchPattern matching", () => {
	describe("normalizeFileMatchPattern", () => {
		it("normalizes a string to a single-element array", () => {
			expect(normalizeFileMatchPattern("src/**/*.ts")).to.deep.equal(["src/**/*.ts"])
		})

		it("normalizes an array of strings", () => {
			expect(normalizeFileMatchPattern(["a/*.ts", "b/*.js"])).to.deep.equal(["a/*.ts", "b/*.js"])
		})

		it("filters out non-string and empty entries from arrays", () => {
			expect(normalizeFileMatchPattern([42, "", "valid/**", null] as unknown[])).to.deep.equal(["valid/**"])
		})

		it("returns empty array for null", () => {
			expect(normalizeFileMatchPattern(null)).to.deep.equal([])
		})

		it("returns empty array for undefined", () => {
			expect(normalizeFileMatchPattern(undefined)).to.deep.equal([])
		})

		it("trims whitespace from string patterns", () => {
			expect(normalizeFileMatchPattern("  src/**  ")).to.deep.equal(["src/**"])
		})
	})

	describe("evaluateKiroInclusion fileMatch cases", () => {
		it("string pattern matches candidate", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "**/*.ts" }, ["src/foo.ts"])
			expect(result.included).to.equal(true)
		})

		it("array patterns — at least one matches", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: ["**/*.py", "**/*.ts"] }, [
				"lib/bar.ts",
			])
			expect(result.included).to.equal(true)
		})

		it("empty array → excluded", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: [] }, ["src/index.ts"])
			expect(result.included).to.equal(false)
		})

		it("null fileMatchPattern → excluded", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: null }, ["src/index.ts"])
			expect(result.included).to.equal(false)
		})

		it("no candidates → excluded", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "**/*.ts" }, [])
			expect(result.included).to.equal(false)
		})

		it("dot-file matching enabled (e.g., .gitignore matches **/.*)", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "**/.*" }, [".gitignore"])
			expect(result.included).to.equal(true)
		})

		it("no match when candidate does not satisfy pattern", () => {
			const result = evaluateKiroInclusion({ inclusion: "fileMatch", fileMatchPattern: "**/*.rs" }, ["src/main.ts"])
			expect(result.included).to.equal(false)
		})
	})
})

// ---------------------------------------------------------------------------
// 4.4 — Manual rules defaulting to disabled (refreshKiroSteeringToggles)
// ---------------------------------------------------------------------------
describe("manual rules defaulting to disabled", () => {
	/**
	 * Helper: create a steering dir with .md files, run synchronizeRuleToggles,
	 * then apply manual defaults the same way refreshKiroSteeringToggles does.
	 */
	async function syncAndApplyManualDefaults(
		steeringDir: string,
		previousToggles: ClineRulesToggles,
	): Promise<ClineRulesToggles> {
		const updatedToggles = await synchronizeRuleToggles(steeringDir, previousToggles, ".md")
		// Replicate applyManualDefaults logic from kiro-rules.ts
		for (const filePath of Object.keys(updatedToggles)) {
			if (filePath in previousToggles) continue
			try {
				const raw = await fs.readFile(filePath, "utf8")
				const parsed = parseYamlFrontmatter(raw)
				if (parsed.data.inclusion === "manual") {
					updatedToggles[filePath] = false
				}
			} catch {
				// leave default (true)
			}
		}
		return updatedToggles
	}

	it("newly discovered inclusion: manual file gets toggle=false", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			await fs.writeFile(
				path.join(tmp, "manual-rule.md"),
				"---\ninclusion: manual\ndescription: manual test\n---\nManual content",
			)
			const toggles = await syncAndApplyManualDefaults(tmp, {})
			const key = path.resolve(tmp, "manual-rule.md")
			expect(toggles[key]).to.equal(false)
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("newly discovered inclusion: always file gets toggle=true", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			await fs.writeFile(
				path.join(tmp, "always-rule.md"),
				"---\ninclusion: always\ndescription: always test\n---\nAlways content",
			)
			const toggles = await syncAndApplyManualDefaults(tmp, {})
			const key = path.resolve(tmp, "always-rule.md")
			expect(toggles[key]).to.equal(true)
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("existing toggle preserved on re-sync", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			await fs.writeFile(
				path.join(tmp, "manual-rule.md"),
				"---\ninclusion: manual\ndescription: manual test\n---\nManual content",
			)
			const key = path.resolve(tmp, "manual-rule.md")
			// First sync — sets false for manual
			const first = await syncAndApplyManualDefaults(tmp, {})
			expect(first[key]).to.equal(false)

			// User enables it
			first[key] = true

			// Re-sync — should preserve the user's toggle
			const second = await syncAndApplyManualDefaults(tmp, first)
			expect(second[key]).to.equal(true)
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})
})

// ---------------------------------------------------------------------------
// 4.5 — Toggle-off exclusion
// ---------------------------------------------------------------------------
describe("toggle-off exclusion", () => {
	it("toggle=false excludes rule with inclusion: always", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			const steeringDir = path.join(tmp, ".kiro", "steering")
			await fs.mkdir(steeringDir, { recursive: true })
			await fs.writeFile(
				path.join(steeringDir, "always-rule.md"),
				"---\ninclusion: always\ndescription: always test\n---\nAlways body",
			)
			const absPath = path.resolve(steeringDir, "always-rule.md")
			const toggles: ClineRulesToggles = { [absPath]: false }
			const result = await getLocalKiroSteering(tmp, toggles, { candidatePaths: [] })
			expect(result.instructions).to.be.undefined
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("toggle=false excludes rule with inclusion: fileMatch", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			const steeringDir = path.join(tmp, ".kiro", "steering")
			await fs.mkdir(steeringDir, { recursive: true })
			await fs.writeFile(
				path.join(steeringDir, "filematch-rule.md"),
				"---\ninclusion: fileMatch\nfileMatchPattern: '**/*.ts'\ndescription: fm test\n---\nFileMatch body",
			)
			const absPath = path.resolve(steeringDir, "filematch-rule.md")
			const toggles: ClineRulesToggles = { [absPath]: false }
			const result = await getLocalKiroSteering(tmp, toggles, { candidatePaths: ["src/index.ts"] })
			expect(result.instructions).to.be.undefined
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("toggle=false excludes rule with inclusion: manual", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-rules-test-"))
		try {
			const steeringDir = path.join(tmp, ".kiro", "steering")
			await fs.mkdir(steeringDir, { recursive: true })
			await fs.writeFile(
				path.join(steeringDir, "manual-rule.md"),
				"---\ninclusion: manual\ndescription: manual test\n---\nManual body",
			)
			const absPath = path.resolve(steeringDir, "manual-rule.md")
			const toggles: ClineRulesToggles = { [absPath]: false }
			const result = await getLocalKiroSteering(tmp, toggles, { candidatePaths: [] })
			expect(result.instructions).to.be.undefined
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})
})

// ---------------------------------------------------------------------------
// buildAutoRuleRegistry
// ---------------------------------------------------------------------------
describe("buildAutoRuleRegistry", () => {
	it("collects auto (with description) and manual (toggled on) rules, skips always/fileMatch", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			const autoPath = path.join(globalDir, "auto-rule.md")
			const alwaysPath = path.join(globalDir, "always-rule.md")
			const manualPath = path.join(localDir, "manual-on.md")
			const fmPath = path.join(localDir, "filematch-rule.md")

			// Global: auto rule with description
			await fs.writeFile(autoPath, "---\ninclusion: auto\ndescription: Auto description\nname: Auto Rule\n---\nAuto body")
			// Global: always rule (should be skipped)
			await fs.writeFile(alwaysPath, "---\ninclusion: always\ndescription: Always desc\n---\nAlways body")
			// Local: manual rule toggled on
			await fs.writeFile(
				manualPath,
				"---\ninclusion: manual\ndescription: Manual desc\nname: Manual Rule\n---\nManual body",
			)
			// Local: fileMatch rule (should be skipped)
			await fs.writeFile(
				fmPath,
				"---\ninclusion: fileMatch\nfileMatchPattern: '**/*.ts'\ndescription: FM desc\n---\nFM body",
			)

			const localToggles: ClineRulesToggles = {
				[path.resolve(manualPath)]: true,
			}

			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, localToggles)

			expect(registry.size).to.equal(2)

			// Keys include the absolute path from readDirectoryRecursive
			const keys = [...registry.keys()]
			const autoKey = keys.find((k) => k.startsWith("global:") && k.endsWith("auto-rule.md"))
			const manualKey = keys.find((k) => k.startsWith("local:") && k.endsWith("manual-on.md"))
			expect(autoKey).to.not.be.undefined
			expect(manualKey).to.not.be.undefined

			// always and fileMatch rules should not appear
			const alwaysKey = keys.find((k) => k.endsWith("always-rule.md"))
			const fmKey = keys.find((k) => k.endsWith("filematch-rule.md"))
			expect(alwaysKey).to.be.undefined
			expect(fmKey).to.be.undefined
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("keys use global: and local: scope prefixes", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			await fs.writeFile(
				path.join(globalDir, "review.md"),
				"---\ninclusion: auto\ndescription: Review standards\n---\nReview body",
			)
			await fs.writeFile(
				path.join(localDir, "testing.md"),
				"---\ninclusion: auto\ndescription: Testing standards\n---\nTesting body",
			)

			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, {})

			const keys = [...registry.keys()]
			const globalKey = keys.find((k) => k.startsWith("global:") && k.endsWith("review.md"))
			const localKey = keys.find((k) => k.startsWith("local:") && k.endsWith("testing.md"))
			expect(globalKey).to.not.be.undefined
			expect(localKey).to.not.be.undefined

			expect(registry.get(globalKey!)!.scope).to.equal("global")
			expect(registry.get(localKey!)!.scope).to.equal("local")
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("excludes auto rule without description", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			await fs.writeFile(
				path.join(globalDir, "no-desc.md"),
				"---\ninclusion: auto\nname: No Description\n---\nBody without description",
			)

			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, {})

			expect(registry.size).to.equal(0)
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("excludes manual rule with toggle=false (default)", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			await fs.writeFile(
				path.join(localDir, "manual-off.md"),
				"---\ninclusion: manual\ndescription: Manual off\n---\nManual body",
			)

			// No toggle entry → manual defaults to excluded
			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, {})

			expect(registry.size).to.equal(0)
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("includes manual rule with toggle=true and sets mode to manual", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			const manualPath = path.join(localDir, "manual-on.md")
			await fs.writeFile(
				manualPath,
				"---\ninclusion: manual\ndescription: Manual on desc\nname: Manual On\n---\nManual body",
			)

			const localToggles: ClineRulesToggles = {
				[path.resolve(manualPath)]: true,
			}

			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, localToggles)

			expect(registry.size).to.equal(1)
			const keys = [...registry.keys()]
			const manualKey = keys.find((k) => k.startsWith("local:") && k.endsWith("manual-on.md"))
			expect(manualKey).to.not.be.undefined
			const entry = registry.get(manualKey!)!
			expect(entry.mode).to.equal("manual")
			expect(entry.description).to.equal("Manual on desc")
			expect(entry.displayName).to.equal("Manual On")
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("excludes auto rule when toggle=false", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			const toggledPath = path.join(globalDir, "toggled-off.md")
			await fs.writeFile(toggledPath, "---\ninclusion: auto\ndescription: Should be excluded\n---\nBody")

			const globalToggles: ClineRulesToggles = {
				[path.resolve(toggledPath)]: false,
			}

			const registry = await buildAutoRuleRegistry(globalDir, localDir, globalToggles, {})

			expect(registry.size).to.equal(0)
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})

	it("returns empty registry for empty directories", async () => {
		const globalDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-global-"))
		const localDir = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-reg-local-"))
		try {
			const registry = await buildAutoRuleRegistry(globalDir, localDir, {}, {})

			expect(registry.size).to.equal(0)
		} finally {
			await fs.rm(globalDir, { recursive: true, force: true })
			await fs.rm(localDir, { recursive: true, force: true })
		}
	})
})

// ---------------------------------------------------------------------------
// loadRuleContent
// ---------------------------------------------------------------------------
describe("loadRuleContent", () => {
	function makeEntry(absolutePath: string): AutoRuleEntry {
		return {
			key: "local:test-rule.md",
			description: "Test rule",
			absolutePath,
			scope: "local",
			mode: "auto",
		}
	}

	it("strips frontmatter and returns body", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-load-"))
		try {
			const filePath = path.join(tmp, "rule.md")
			await fs.writeFile(filePath, "---\ninclusion: auto\ndescription: Test\n---\nBody content here")

			const result = await loadRuleContent(makeEntry(filePath), tmp)
			expect(result).to.equal("Body content here")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("resolves #[[file:...]] directives", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "kiro-load-"))
		try {
			const includedPath = path.join(tmp, "included.txt")
			await fs.writeFile(includedPath, "included content")

			const rulePath = path.join(tmp, "rule.md")
			await fs.writeFile(rulePath, `---\ninclusion: auto\ndescription: Test\n---\nBefore #[[file:included.txt]] After`)

			const result = await loadRuleContent(makeEntry(rulePath), tmp)
			expect(result).to.equal("Before included content After")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("throws when file does not exist", async () => {
		const entry = makeEntry("/nonexistent/path/to/rule.md")
		try {
			await loadRuleContent(entry, undefined)
			expect.fail("should have thrown")
		} catch (err: unknown) {
			expect(err).to.be.instanceOf(Error)
		}
	})
})

// ---------------------------------------------------------------------------
// steeringSummaryInstructions (formatResponse)
// ---------------------------------------------------------------------------
import { formatResponse } from "@core/prompts/responses"

describe("steeringSummaryInstructions", () => {
	const entries: AutoRuleEntry[] = [
		{
			key: "global:code-review.md",
			displayName: "Code Review",
			description: "Code review standards",
			absolutePath: "/path/to/code-review.md",
			scope: "global",
			mode: "auto",
		},
		{
			key: "local:design-review.md",
			description: "Design review criteria",
			absolutePath: "/path/to/design-review.md",
			scope: "local",
			mode: "manual",
		},
	]

	it("non-empty entries → formatted string with all keys and descriptions", () => {
		const result = formatResponse.steeringSummaryInstructions(entries)
		expect(result).to.be.a("string")
		expect(result).to.include("# Available Steering Rules")
		expect(result).to.include('"global:code-review.md"')
		expect(result).to.include("Code review standards")
		expect(result).to.include('"local:design-review.md"')
		expect(result).to.include("Design review criteria")
	})

	it("entry with displayName → name appears in output", () => {
		const result = formatResponse.steeringSummaryInstructions(entries)!
		expect(result).to.include("(Code Review)")
		expect(result).to.include('• "global:code-review.md" (Code Review) — Code review standards')
	})

	it('entry with mode "manual" → [manual — user-activated] tag present', () => {
		const result = formatResponse.steeringSummaryInstructions(entries)!
		expect(result).to.include("[manual — user-activated]")
		expect(result).to.include('• "local:design-review.md" — Design review criteria [manual — user-activated]')
	})

	it("empty entries → undefined", () => {
		const result = formatResponse.steeringSummaryInstructions([])
		expect(result).to.be.undefined
	})
})

// ---------------------------------------------------------------------------
// load_steering_rule tool registration
// ---------------------------------------------------------------------------
describe("load_steering_rule tool registration", () => {
	it("LOAD_STEERING_RULE exists in ClineDefaultTool enum", () => {
		expect(ClineDefaultTool.LOAD_STEERING_RULE).to.equal("load_steering_rule")
	})

	it("LOAD_STEERING_RULE is in READ_ONLY_TOOLS", () => {
		expect(READ_ONLY_TOOLS).to.include(ClineDefaultTool.LOAD_STEERING_RULE)
	})

	it("tool variants registered for generic and native-next-gen", () => {
		expect(load_steering_rule_variants).to.have.length(2)
		const families = load_steering_rule_variants.map((v) => v.variant)
		expect(families).to.include(ModelFamily.GENERIC)
		expect(families).to.include(ModelFamily.NATIVE_NEXT_GEN)
	})

	it("contextRequirements returns false when steeringSummaryInstructions is undefined", () => {
		const variant = load_steering_rule_variants[0]
		expect(variant.contextRequirements!({ steeringSummaryInstructions: undefined } as any)).to.equal(false)
		expect(variant.contextRequirements!({ steeringSummaryInstructions: "some summary" } as any)).to.equal(true)
	})
})
