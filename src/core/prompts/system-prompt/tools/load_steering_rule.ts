import { ModelFamily } from "@/shared/prompts"
import { ClineDefaultTool } from "@/shared/tools"
import type { ClineToolSpec } from "../spec"

const id = ClineDefaultTool.LOAD_STEERING_RULE

const generic: ClineToolSpec = {
	id,
	variant: ModelFamily.GENERIC,
	name: "load_steering_rule",
	description:
		"Load the full content of a steering rule by name. Use this when a steering rule listed in the available rules summary is relevant to the current task. The rule content will be returned as the tool result.",
	contextRequirements: (context) => context.steeringSummaryInstructions !== undefined,
	parameters: [
		{
			name: "rule_name",
			required: true,
			instruction:
				'The scoped name of the rule to load, exactly as shown in the available rules summary (e.g., "global:code-review.md" or "local:testing/python.md")',
			usage: "global:code-review.md",
		},
	],
}

const nextGen: ClineToolSpec = {
	id,
	variant: ModelFamily.NATIVE_NEXT_GEN,
	name: "load_steering_rule",
	description:
		"Load the full content of a steering rule by name. Call this when a rule from the available rules summary is relevant to the current task.",
	contextRequirements: (context) => context.steeringSummaryInstructions !== undefined,
	parameters: [
		{
			name: "rule_name",
			required: true,
			instruction: "The scoped name of the rule to load, exactly as shown in the available rules summary",
			usage: "global:code-review.md",
		},
	],
}

export const load_steering_rule_variants = [generic, nextGen]
