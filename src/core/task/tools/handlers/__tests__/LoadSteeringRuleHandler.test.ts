import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AutoRuleEntry } from "@core/context/instructions/user-instructions/kiro-rules"
import { ClineDefaultTool } from "@shared/tools"
import { expect } from "chai"
import { afterEach, beforeEach, describe, it } from "mocha"
import sinon from "sinon"
import { TaskState } from "../../../TaskState"
import type { TaskConfig } from "../../types/TaskConfig"
import { LoadSteeringRuleHandler } from "../LoadSteeringRuleHandler"

let tmpDir: string

function createConfig(registry?: Map<string, AutoRuleEntry>): { config: TaskConfig; taskState: TaskState } {
	const taskState = new TaskState()
	if (registry) {
		;(taskState as any).autoRuleRegistry = registry
	}

	const config = {
		cwd: tmpDir,
		taskState,
		callbacks: {
			say: sinon.stub().resolves(undefined),
		},
	} as unknown as TaskConfig

	return { config, taskState }
}

function makeBlock(ruleName?: string) {
	return {
		type: "tool_use" as const,
		name: ClineDefaultTool.LOAD_STEERING_RULE,
		params: ruleName !== undefined ? { rule_name: ruleName } : {},
		partial: false,
	}
}

describe("LoadSteeringRuleHandler", () => {
	let handler: LoadSteeringRuleHandler

	beforeEach(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cline-steering-test-"))
		handler = new LoadSteeringRuleHandler()
	})

	afterEach(async () => {
		await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
	})

	it("returns processed content for a valid rule_name (frontmatter stripped, directives resolved)", async () => {
		const ruleFile = path.join(tmpDir, "code-review.md")
		const includedFile = path.join(tmpDir, "snippet.md")
		await fs.writeFile(includedFile, "included content")
		await fs.writeFile(
			ruleFile,
			[
				"---",
				"inclusion: auto",
				'description: "Code review standards"',
				"---",
				"Review rules here.",
				"#[[file:snippet.md]]",
			].join("\n"),
		)

		const registry = new Map<string, AutoRuleEntry>()
		registry.set("local:code-review.md", {
			key: "local:code-review.md",
			description: "Code review standards",
			absolutePath: ruleFile,
			scope: "local",
			mode: "auto",
		})

		const { config } = createConfig(registry)
		const result = await handler.execute(config, makeBlock("local:code-review.md"))

		expect(result).to.be.a("string")
		expect(result).to.include("Review rules here.")
		expect(result).to.include("included content")
		expect(result).to.not.include("---")
		expect(result).to.not.include("inclusion: auto")
	})

	it("returns error with available names for an invalid rule_name", async () => {
		const registry = new Map<string, AutoRuleEntry>()
		registry.set("global:a.md", {
			key: "global:a.md",
			description: "Rule A",
			absolutePath: "/fake/a.md",
			scope: "global",
			mode: "auto",
		})
		registry.set("local:b.md", {
			key: "local:b.md",
			description: "Rule B",
			absolutePath: "/fake/b.md",
			scope: "local",
			mode: "auto",
		})

		const { config } = createConfig(registry)
		const result = await handler.execute(config, makeBlock("nonexistent"))

		expect(result).to.be.a("string")
		expect(result).to.include("not found")
		expect(result).to.include("global:a.md")
		expect(result).to.include("local:b.md")
	})

	it("returns error when rule_name parameter is missing", async () => {
		const registry = new Map<string, AutoRuleEntry>()
		const { config } = createConfig(registry)
		const result = await handler.execute(config, makeBlock())

		expect(result).to.be.a("string")
		expect(result).to.include("rule_name")
		expect(result).to.include("required")
	})

	it("returns error when no registry exists on taskState", async () => {
		const { config } = createConfig() // no registry
		const result = await handler.execute(config, makeBlock("global:anything.md"))

		expect(result).to.be.a("string")
		expect(result).to.include("no steering rules available")
	})
})
