import { readDirectoryRecursive, synchronizeRuleToggles } from "@core/context/instructions/user-instructions/rule-helpers"
import { formatResponse } from "@core/prompts/responses"
import { GlobalFileNames, getKiroGlobalSteeringPath } from "@core/storage/disk"
import { ClineRulesToggles } from "@shared/cline-rules"
import { fileExistsAtPath, isDirectory } from "@utils/fs"
import fs from "fs/promises"
import path from "path"
import picomatch from "picomatch"
import { Controller } from "@/core/controller"
import { Logger } from "@/shared/services/Logger"
import { resolveFileDirectives } from "./file-directive"
import { parseYamlFrontmatter } from "./frontmatter"

export type KiroSteeringResult = {
	instructions?: string
	activatedRules: string[]
}

export function normalizeFileMatchPattern(value: unknown): string[] {
	if (typeof value === "string") return [value.trim()].filter(Boolean)
	if (Array.isArray(value))
		return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((p) => p.trim())
	return []
}

export function evaluateKiroInclusion(frontmatter: Record<string, unknown>, candidatePaths: string[]): { included: boolean } {
	const raw = frontmatter.inclusion
	const inclusion = typeof raw === "string" ? raw.trim().toLowerCase() : "always"

	switch (inclusion) {
		case "always":
			return { included: true }

		case "manual":
			return { included: false }

		case "filematch": {
			const patterns = normalizeFileMatchPattern(frontmatter.fileMatchPattern)
			if (patterns.length === 0) return { included: false }
			if (candidatePaths.length === 0) return { included: false }
			const posixPaths = candidatePaths.map((p) => p.replace(/\\/g, "/")).filter(Boolean)
			for (const pattern of patterns) {
				try {
					const matcher = picomatch(pattern, { dot: true })
					if (posixPaths.some((c) => matcher(c))) return { included: true }
				} catch {
					Logger.warn(`Invalid glob pattern in fileMatchPattern: ${pattern}`)
				}
			}
			return { included: false }
		}

		case "auto":
			if (!frontmatter.description) {
				Logger.error("inclusion: auto requires a 'description' field in frontmatter, but none was found")
			}
			return { included: false }

		default:
			Logger.warn(`Unknown Kiro steering inclusion mode "${raw}", treating as always`)
			return { included: true }
	}
}

export type AutoRuleEntry = {
	key: string
	displayName?: string
	description: string
	absolutePath: string
	scope: "global" | "local"
	mode: "auto" | "manual"
}

export async function loadRuleContent(entry: AutoRuleEntry, workspaceRoot: string | undefined): Promise<string> {
	const raw = await fs.readFile(entry.absolutePath, "utf8")
	const { body } = parseYamlFrontmatter(raw)
	return resolveFileDirectives(body, workspaceRoot)
}

/**
 * Build the auto rule registry by scanning both steering directories.
 * This is a convenience wrapper that delegates to loadKiroSteeringFiles
 * with a shared registry — no duplicate I/O.
 */
export async function buildAutoRuleRegistry(
	globalSteeringPath: string,
	localSteeringPath: string,
	globalToggles: ClineRulesToggles,
	localToggles: ClineRulesToggles,
): Promise<Map<string, AutoRuleEntry>> {
	const registry = new Map<string, AutoRuleEntry>()
	await loadKiroSteeringFiles(globalSteeringPath, globalSteeringPath, globalToggles, [], undefined, {
		registry,
		scope: "global",
	})
	await loadKiroSteeringFiles(localSteeringPath, localSteeringPath, localToggles, [], undefined, {
		registry,
		scope: "local",
	})
	return registry
}

/**
 * Collect an auto/manual rule entry into the registry during the main steering scan.
 * Called from loadKiroSteeringFiles when a registry is provided.
 */
function collectRegistryEntry(
	parsed: { data: Record<string, unknown> },
	absolutePath: string,
	filePath: string,
	scope: "global" | "local",
	toggles: ClineRulesToggles,
	registry: Map<string, AutoRuleEntry>,
): void {
	const inclusion = typeof parsed.data.inclusion === "string" ? parsed.data.inclusion.trim().toLowerCase() : ""
	const description = typeof parsed.data.description === "string" ? parsed.data.description.trim() : ""
	const displayName = typeof parsed.data.name === "string" ? parsed.data.name.trim() || undefined : undefined

	if (inclusion === "auto") {
		if (!description) return // error already logged by evaluateKiroInclusion
		const key = `${scope}:${filePath}`
		registry.set(key, { key, displayName, description, absolutePath, scope, mode: "auto" })
	} else if (inclusion === "manual" && toggles[absolutePath] === true && description) {
		const key = `${scope}:${filePath}`
		registry.set(key, { key, displayName, description, absolutePath, scope, mode: "manual" })
	}
}

async function loadKiroSteeringFiles(
	steeringDir: string,
	basePath: string,
	toggles: ClineRulesToggles,
	candidatePaths: string[],
	workspaceRoot: string | undefined,
	registryOpts?: { registry: Map<string, AutoRuleEntry>; scope: "global" | "local" },
): Promise<KiroSteeringResult> {
	const activatedRules: string[] = []
	const parts: string[] = []

	if (!(await fileExistsAtPath(steeringDir)) || !(await isDirectory(steeringDir))) {
		return { instructions: undefined, activatedRules: [] }
	}

	let filePaths: string[]
	try {
		filePaths = await readDirectoryRecursive(steeringDir, ".md")
	} catch {
		Logger.error(`Failed to read Kiro steering directory at ${steeringDir}`)
		return { instructions: undefined, activatedRules: [] }
	}

	for (const filePath of filePaths) {
		const absolutePath = path.resolve(steeringDir, filePath)
		const relativePath = path.relative(basePath, absolutePath)

		// Toggle check
		if (absolutePath in toggles && toggles[absolutePath] === false) {
			continue
		}

		let raw: string
		try {
			raw = (await fs.readFile(absolutePath, "utf8")).trim()
		} catch {
			Logger.error(`Failed to read Kiro steering file at ${absolutePath}`)
			continue
		}

		if (!raw) continue

		const parsed = parseYamlFrontmatter(raw)

		// Fail-open on parse errors: include raw content
		if (parsed.hadFrontmatter && parsed.parseError) {
			const resolved = await resolveFileDirectives(raw, workspaceRoot)
			parts.push(`${relativePath}\n${resolved}`)
			continue
		}

		// Evaluate inclusion mode
		const { included } = evaluateKiroInclusion(parsed.data, candidatePaths)

		// Collect auto/manual entries into registry (single-pass, no extra I/O)
		if (registryOpts && !parsed.parseError) {
			collectRegistryEntry(parsed, absolutePath, filePath, registryOpts.scope, toggles, registryOpts.registry)
		}

		if (!included) continue

		// Resolve file directives and append
		const body = parsed.body.trim()
		if (!body) continue

		const resolved = await resolveFileDirectives(body, workspaceRoot)
		parts.push(`${relativePath}\n${resolved}`)
		activatedRules.push(relativePath)
	}

	const content = parts.join("\n\n")
	return {
		instructions: content || undefined,
		activatedRules,
	}
}

export async function getGlobalKiroSteering(
	toggles: ClineRulesToggles,
	opts?: { candidatePaths?: string[]; registry?: Map<string, AutoRuleEntry> },
): Promise<KiroSteeringResult> {
	const globalPath = getKiroGlobalSteeringPath()
	const registryOpts = opts?.registry ? { registry: opts.registry, scope: "global" as const } : undefined
	const result = await loadKiroSteeringFiles(
		globalPath,
		globalPath,
		toggles,
		opts?.candidatePaths ?? [],
		undefined,
		registryOpts,
	)

	if (!result.instructions) {
		return { instructions: undefined, activatedRules: [] }
	}

	return {
		instructions: formatResponse.kiroSteeringGlobalInstructions(globalPath, result.instructions),
		activatedRules: result.activatedRules,
	}
}

export async function getLocalKiroSteering(
	cwd: string,
	toggles: ClineRulesToggles,
	opts?: { candidatePaths?: string[]; registry?: Map<string, AutoRuleEntry> },
): Promise<KiroSteeringResult> {
	const localPath = path.resolve(cwd, GlobalFileNames.kiroSteeringDir)
	const registryOpts = opts?.registry ? { registry: opts.registry, scope: "local" as const } : undefined
	const result = await loadKiroSteeringFiles(localPath, cwd, toggles, opts?.candidatePaths ?? [], cwd, registryOpts)

	if (!result.instructions) {
		return { instructions: undefined, activatedRules: [] }
	}

	return {
		instructions: formatResponse.kiroSteeringLocalInstructions(cwd, result.instructions),
		activatedRules: result.activatedRules,
	}
}

export async function refreshKiroSteeringToggles(
	controller: Controller,
	workingDirectory: string,
): Promise<{
	kiroGlobalToggles: ClineRulesToggles
	kiroLocalToggles: ClineRulesToggles
}> {
	// Global toggles
	const globalToggles = controller.stateManager.getGlobalSettingsKey("kiroGlobalSteeringToggles")
	const globalPath = getKiroGlobalSteeringPath()
	const updatedGlobalToggles = await synchronizeRuleToggles(globalPath, globalToggles, ".md")
	// Set manual rules to disabled for newly discovered files
	await applyManualDefaults(globalToggles, updatedGlobalToggles)
	controller.stateManager.setGlobalState("kiroGlobalSteeringToggles", updatedGlobalToggles)

	// Local toggles
	const localToggles = controller.stateManager.getWorkspaceStateKey("kiroLocalSteeringToggles")
	const localPath = path.resolve(workingDirectory, GlobalFileNames.kiroSteeringDir)
	const updatedLocalToggles = await synchronizeRuleToggles(localPath, localToggles, ".md")
	await applyManualDefaults(localToggles, updatedLocalToggles)
	controller.stateManager.setWorkspaceState("kiroLocalSteeringToggles", updatedLocalToggles)

	return {
		kiroGlobalToggles: updatedGlobalToggles,
		kiroLocalToggles: updatedLocalToggles,
	}
}

/**
 * For newly discovered files with inclusion: manual, set their toggle to false.
 * A file is "newly discovered" if it exists in updatedToggles but not in previousToggles.
 */
async function applyManualDefaults(previousToggles: ClineRulesToggles, updatedToggles: ClineRulesToggles): Promise<void> {
	for (const filePath of Object.keys(updatedToggles)) {
		// Only process newly discovered files
		if (filePath in previousToggles) continue

		try {
			const raw = await fs.readFile(filePath, "utf8")
			const parsed = parseYamlFrontmatter(raw)
			if (parsed.data.inclusion === "manual") {
				updatedToggles[filePath] = false
			}
		} catch {
			// File read failed — leave default toggle (true)
		}
	}
}
