import type { ToggleKiroSteeringRuleRequest } from "@shared/proto/cline/file"
import { ClineRulesToggles, RuleScope, ToggleKiroSteeringRules } from "@shared/proto/cline/file"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from "../index"

/**
 * Toggles a Kiro steering rule (enable or disable).
 * Handles both global (~/.kiro/steering/) and workspace (.kiro/steering/) scopes.
 */
export async function toggleKiroSteeringRule(
	controller: Controller,
	request: ToggleKiroSteeringRuleRequest,
): Promise<ToggleKiroSteeringRules> {
	const { scope, rulePath, enabled } = request

	if (!rulePath || typeof enabled !== "boolean" || scope === undefined) {
		Logger.error("toggleKiroSteeringRule: Missing or invalid parameters", {
			rulePath,
			scope,
			enabled: typeof enabled === "boolean" ? enabled : `Invalid: ${typeof enabled}`,
		})
		throw new Error("Missing or invalid parameters for toggleKiroSteeringRule")
	}

	switch (scope) {
		case RuleScope.GLOBAL: {
			const toggles = controller.stateManager.getGlobalSettingsKey("kiroGlobalSteeringToggles")
			toggles[rulePath] = enabled
			controller.stateManager.setGlobalState("kiroGlobalSteeringToggles", toggles)
			break
		}
		case RuleScope.LOCAL: {
			const toggles = controller.stateManager.getWorkspaceStateKey("kiroLocalSteeringToggles")
			toggles[rulePath] = enabled
			controller.stateManager.setWorkspaceState("kiroLocalSteeringToggles", toggles)
			break
		}
		default:
			throw new Error(`Invalid scope for Kiro steering toggle: ${scope}`)
	}

	const globalToggles = controller.stateManager.getGlobalSettingsKey("kiroGlobalSteeringToggles")
	const localToggles = controller.stateManager.getWorkspaceStateKey("kiroLocalSteeringToggles")

	return ToggleKiroSteeringRules.create({
		kiroGlobalSteeringToggles: ClineRulesToggles.create({ toggles: globalToggles }),
		kiroLocalSteeringToggles: ClineRulesToggles.create({ toggles: localToggles }),
	})
}
