import fs from "fs/promises"
import os from "os"
import path from "path"
import { Logger } from "@/shared/services/Logger"

const FILE_DIRECTIVE_REGEX = /#\[\[file:([^\]]+)\]\]/g

/**
 * Resolve all #[[file:<path>]] directives in content by expanding them inline.
 *
 * Resolution rules:
 * 1. Paths starting with "~/" → resolve relative to user's home directory
 * 2. All other paths → resolve relative to workspaceRoot
 *
 * No fallback between scopes — workspace paths resolve in workspace only,
 * home paths resolve from home only.
 *
 * Circular includes are prevented by tracking resolved absolute paths in a Set.
 * Unresolvable directives are left in place with a warning logged.
 * Referenced files are themselves scanned for directives (recursive expansion),
 * sharing the same seen-set to prevent cycles across the entire include chain.
 */
export async function resolveFileDirectives(
	content: string,
	workspaceRoot: string | undefined,
	seen?: Set<string>,
): Promise<string> {
	const seenSet = seen ?? new Set<string>()
	const matches = [...content.matchAll(FILE_DIRECTIVE_REGEX)]

	if (matches.length === 0) {
		return content
	}

	let result = ""
	let lastIndex = 0

	for (const match of matches) {
		const fullMatch = match[0]
		const rawPath = match[1].trim()
		const matchStart = match.index!

		// Append content before this match
		result += content.slice(lastIndex, matchStart)
		lastIndex = matchStart + fullMatch.length

		if (!rawPath) {
			Logger.warn(`Empty path in file directive: ${fullMatch}`)
			result += fullMatch
			continue
		}

		let absolutePath: string

		if (rawPath.startsWith("~/")) {
			absolutePath = path.resolve(os.homedir(), rawPath.slice(2))
		} else {
			if (!workspaceRoot) {
				Logger.warn(`Cannot resolve workspace-relative file directive without a workspace root: ${fullMatch}`)
				result += fullMatch
				continue
			}
			absolutePath = path.resolve(workspaceRoot, rawPath)
		}

		if (seenSet.has(absolutePath)) {
			result += fullMatch
			continue
		}

		seenSet.add(absolutePath)

		let fileContent: string
		try {
			fileContent = await fs.readFile(absolutePath, "utf8")
		} catch {
			Logger.warn(`Could not resolve file directive ${fullMatch}: file not found at ${absolutePath}`)
			result += fullMatch
			continue
		}

		const resolved = await resolveFileDirectives(fileContent, workspaceRoot, seenSet)
		result += resolved
	}

	// Append any remaining content after the last match
	result += content.slice(lastIndex)

	return result
}
