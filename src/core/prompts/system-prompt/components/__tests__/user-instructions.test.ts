import { expect } from "chai"
import type { PromptVariant, SystemPromptContext } from "../../types"
import { getUserInstructions } from "../user_instructions"

function makeContext(overrides: Partial<SystemPromptContext>): SystemPromptContext {
	return {
		providerInfo: { name: "test", model: { id: "test", info: {} } } as unknown as SystemPromptContext["providerInfo"],
		ide: "test",
		...overrides,
	}
}

// Minimal variant — getUserInstructions only reads componentOverrides for template override
const variant = {} as PromptVariant

describe("getUserInstructions — Kiro steering ordering", () => {
	it("global Kiro steering appears before local Kiro steering", async () => {
		const context = makeContext({
			globalKiroSteeringInstructions: "GLOBAL_KIRO_MARKER",
			localKiroSteeringInstructions: "LOCAL_KIRO_MARKER",
		})
		const result = await getUserInstructions(variant, context)
		expect(result).to.be.a("string")
		const globalIdx = result?.indexOf("GLOBAL_KIRO_MARKER") ?? -1
		const localIdx = result?.indexOf("LOCAL_KIRO_MARKER") ?? -1
		expect(globalIdx).to.be.greaterThan(-1)
		expect(localIdx).to.be.greaterThan(-1)
		expect(globalIdx).to.be.lessThan(localIdx)
	})

	it("Kiro steering appears after AGENTS.md and before .clineignore", async () => {
		const context = makeContext({
			localAgentsRulesFileInstructions: "AGENTS_MARKER",
			globalKiroSteeringInstructions: "GLOBAL_KIRO_MARKER",
			localKiroSteeringInstructions: "LOCAL_KIRO_MARKER",
			clineIgnoreInstructions: "CLINEIGNORE_MARKER",
		})
		const result = await getUserInstructions(variant, context)
		expect(result).to.be.a("string")
		const agentsIdx = result?.indexOf("AGENTS_MARKER") ?? -1
		const globalKiroIdx = result?.indexOf("GLOBAL_KIRO_MARKER") ?? -1
		const localKiroIdx = result?.indexOf("LOCAL_KIRO_MARKER") ?? -1
		const ignoreIdx = result?.indexOf("CLINEIGNORE_MARKER") ?? -1
		expect(agentsIdx).to.be.lessThan(globalKiroIdx)
		expect(globalKiroIdx).to.be.lessThan(localKiroIdx)
		expect(localKiroIdx).to.be.lessThan(ignoreIdx)
	})

	it("steering summary appears after local Kiro steering and before .clineignore", async () => {
		const context = makeContext({
			localKiroSteeringInstructions: "LOCAL_KIRO_MARKER",
			steeringSummaryInstructions: "STEERING_SUMMARY_MARKER",
			clineIgnoreInstructions: "CLINEIGNORE_MARKER",
		})
		const result = await getUserInstructions(variant, context)
		expect(result).to.be.a("string")
		const localKiroIdx = result?.indexOf("LOCAL_KIRO_MARKER") ?? -1
		const summaryIdx = result?.indexOf("STEERING_SUMMARY_MARKER") ?? -1
		const ignoreIdx = result?.indexOf("CLINEIGNORE_MARKER") ?? -1
		expect(localKiroIdx).to.be.lessThan(summaryIdx)
		expect(summaryIdx).to.be.lessThan(ignoreIdx)
	})

	it("omits steering summary when undefined", async () => {
		const context = makeContext({
			localKiroSteeringInstructions: "LOCAL_KIRO_MARKER",
			clineIgnoreInstructions: "CLINEIGNORE_MARKER",
		})
		const result = await getUserInstructions(variant, context)
		expect(result).to.be.a("string")
		expect(result).to.not.include("STEERING_SUMMARY")
	})
})
