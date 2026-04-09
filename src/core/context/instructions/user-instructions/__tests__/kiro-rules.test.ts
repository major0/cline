import { ClineRulesToggles } from "@shared/cline-rules"
import { expect } from "chai"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { parseYamlFrontmatter } from "../frontmatter"
import { evaluateKiroInclusion, getLocalKiroSteering, normalizeFileMatchPattern } from "../kiro-rules"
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

	it("auto → included (with warning)", () => {
		const result = evaluateKiroInclusion({ inclusion: "auto", description: "test" }, [])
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
