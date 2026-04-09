import fs from "fs/promises"
import os from "os"
import path from "path"
import { Logger } from "@/shared/services/Logger"

const FILE_DIRECTIVE_REGEX = /#\[\[file:([^\]]+)\]\]/g

/**
 * Resolve a single raw path from a #[[file:<path>]] directive to an absolute path.
 * Returns undefined if the path cannot be resolved.
 */
function resolveDirectivePath(rawPath: string, workspaceRoot: string | undefined): string | undefined {
	if (rawPath.startsWith("~/")) {
		return path.resolve(os.homedir(), rawPath.slice(2))
	}
	if (!workspaceRoot) {
		return undefined
	}
	return path.resolve(workspaceRoot, rawPath)
}

/**
 * Read a file and return its content, or undefined if it cannot be read.
 */
async function tryReadFile(absolutePath: string): Promise<string | undefined> {
	try {
		return await fs.readFile(absolutePath, "utf8")
	} catch {
		return undefined
	}
}

/**
 * Perform one pass of directive substitution over the text.
 * Returns the new text and whether any substitution occurred.
 */
async function substituteDirectives(
	text: string,
	workspaceRoot: string | undefined,
	seen: Set<string>,
): Promise<{ result: string; substituted: boolean }> {
	const matches = [...text.matchAll(FILE_DIRECTIVE_REGEX)]
	if (matches.length === 0) {
		return { result: text, substituted: false }
	}

	let result = ""
	let lastIndex = 0
	let substituted = false

	for (const match of matches) {
		const fullMatch = match[0]
		const rawPath = match[1].trim()
		const matchStart = match.index ?? 0

		result += text.slice(lastIndex, matchStart)
		lastIndex = matchStart + fullMatch.length

		const replacement = await resolveOneDirective(fullMatch, rawPath, workspaceRoot, seen)
		if (replacement !== fullMatch) {
			substituted = true
		}
		result += replacement
	}

	result += text.slice(lastIndex)
	return { result, substituted }
}

/**
 * Resolve a single directive to either its file content or the original directive text.
 */
async function resolveOneDirective(
	fullMatch: string,
	rawPath: string,
	workspaceRoot: string | undefined,
	seen: Set<string>,
): Promise<string> {
	if (!rawPath) {
		Logger.warn(`Empty path in file directive: ${fullMatch}`)
		return fullMatch
	}

	const absolutePath = resolveDirectivePath(rawPath, workspaceRoot)
	if (!absolutePath) {
		Logger.warn(`Cannot resolve workspace-relative file directive without a workspace root: ${fullMatch}`)
		return fullMatch
	}

	if (seen.has(absolutePath)) {
		return fullMatch
	}

	seen.add(absolutePath)

	const content = await tryReadFile(absolutePath)
	if (content === undefined) {
		Logger.warn(`Could not resolve file directive ${fullMatch}: file not found at ${absolutePath}`)
		return fullMatch
	}

	return content
}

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
 * Iterative expansion: after substituting included content, the result is
 * re-scanned for new directives from the included files. The seen-set
 * prevents circular includes — a directive whose resolved path is already
 * in the set is left in place unmodified.
 */
export async function resolveFileDirectives(
	content: string,
	workspaceRoot: string | undefined,
	seen?: Set<string>,
): Promise<string> {
	const seenSet = seen ?? new Set<string>()
	let text = content

	// Each pass substitutes directives; new directives from included content
	// are picked up on the next pass. The seen-set guarantees termination.
	while (true) {
		const { result, substituted } = await substituteDirectives(text, workspaceRoot, seenSet)
		text = result
		if (!substituted) break
	}

	return text
}
