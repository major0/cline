import type { ToolUse } from "@core/assistant-message"
import { loadRuleContent } from "@core/context/instructions/user-instructions/kiro-rules"
import { ClineDefaultTool } from "@/shared/tools"
import type { ToolResponse } from "../../index"
import type { IPartialBlockHandler, IToolHandler } from "../ToolExecutorCoordinator"
import type { TaskConfig } from "../types/TaskConfig"
import type { StronglyTypedUIHelpers } from "../types/UIHelpers"

export class LoadSteeringRuleHandler implements IToolHandler, IPartialBlockHandler {
	readonly name = ClineDefaultTool.LOAD_STEERING_RULE

	constructor() {}

	getDescription(block: ToolUse): string {
		return `[${block.name}]`
	}

	async handlePartialBlock(_block: ToolUse, uiHelpers: StronglyTypedUIHelpers): Promise<void> {
		await uiHelpers.say(this.name, "", undefined, undefined, true)
	}

	async execute(config: TaskConfig, block: ToolUse): Promise<ToolResponse> {
		await config.callbacks.say(this.name, "", undefined, undefined, false)
		config.taskState.consecutiveMistakeCount = 0

		const ruleName = block.params?.rule_name
		if (!ruleName) {
			return "Error: rule_name parameter is required"
		}

		const registry = config.taskState.autoRuleRegistry
		if (!registry) {
			return "Error: no steering rules available"
		}

		const entry = registry.get(ruleName)
		if (!entry) {
			const available = [...registry.keys()].join(", ")
			return `Error: rule "${ruleName}" not found. Available: ${available}`
		}

		try {
			const content = await loadRuleContent(entry, config.cwd)
			return content
		} catch (error) {
			return `Error loading rule "${ruleName}": ${(error as Error)?.message}`
		}
	}
}
