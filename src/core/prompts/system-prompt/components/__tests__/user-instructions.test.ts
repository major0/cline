import { expect } from "chai"
import type { PromptVariant, SystemPromptContext } from "../../types"
import { getUserInstructions } from "../user_instructions"

function makeContext(overrides: Partial<SystemPromptContext>): SystemPromptContext {
	return {
		providerInfo: { name: "test", model: { id: "test", info: {} } } as any,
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
		const globalIdx = result!.indexOf("GLOBAL_KIRO_MARKER")
		const localIdx = result!.indexOf("LOCAL_KIRO_MARKER")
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
		const agentsIdx = result!.indexOf("AGENTS_MARKER")
		const globalKiroIdx = result!.indexOf("GLOBAL_KIRO_MARKER")
		const localKiroIdx = result!.indexOf("LOCAL_KIRO_MARKER")
		const ignoreIdx = result!.indexOf("CLINEIGNORE_MARKER")
		expect(agentsIdx).to.be.lessThan(globalKiroIdx)
		expect(globalKiroIdx).to.be.lessThan(localKiroIdx)
		expect(localKiroIdx).to.be.lessThan(ignoreIdx)
	})
})
