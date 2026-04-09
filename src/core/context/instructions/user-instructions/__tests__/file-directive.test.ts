import { expect } from "chai"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { resolveFileDirectives } from "../file-directive"

describe("resolveFileDirectives", () => {
	it("returns content unchanged when no directives are present", async () => {
		const content = "Just some plain text\nwith multiple lines."
		const result = await resolveFileDirectives(content, "/fake/workspace")
		expect(result).to.equal(content)
	})

	it("resolves a single workspace-relative directive", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			await fs.writeFile(path.join(tmp, "included.md"), "included content")
			const content = "before #[[file:included.md]] after"
			const result = await resolveFileDirectives(content, tmp)
			expect(result).to.equal("before included content after")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("resolves nested directives recursively", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			await fs.writeFile(path.join(tmp, "b.md"), "leaf content")
			await fs.writeFile(path.join(tmp, "a.md"), "outer #[[file:b.md]] end")
			const content = "#[[file:a.md]]"
			const result = await resolveFileDirectives(content, tmp)
			expect(result).to.equal("outer leaf content end")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("resolves ~/ paths relative to home directory", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			await fs.writeFile(path.join(tmp, "home-file.md"), "home content")
			// Build a ~/relative path by computing the relative path from homedir to tmp
			const relFromHome = path.relative(os.homedir(), path.join(tmp, "home-file.md"))
			const content = `#[[file:~/${relFromHome}]]`
			const result = await resolveFileDirectives(content, "/nonexistent/workspace")
			expect(result).to.equal("home content")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("leaves directive in place when file is missing", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			const content = "before #[[file:nonexistent.md]] after"
			const result = await resolveFileDirectives(content, tmp)
			expect(result).to.equal("before #[[file:nonexistent.md]] after")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("prevents circular includes (A→B→A)", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			await fs.writeFile(path.join(tmp, "a.md"), "A-start #[[file:b.md]] A-end")
			await fs.writeFile(path.join(tmp, "b.md"), "B-start #[[file:a.md]] B-end")
			const content = "#[[file:a.md]]"
			const result = await resolveFileDirectives(content, tmp)
			// a.md is resolved, inside it b.md is resolved, inside b.md the
			// back-reference to a.md is left in place (already seen).
			expect(result).to.equal("A-start B-start #[[file:a.md]] B-end A-end")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("does NOT fall back from workspace .kiro/ path to global ~/.kiro/", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			// .kiro/steering/test.md does not exist in workspace — should NOT resolve from ~/.kiro/
			const content = "before #[[file:.kiro/steering/test.md]] after"
			const result = await resolveFileDirectives(content, tmp)
			expect(result).to.equal("before #[[file:.kiro/steering/test.md]] after")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("resolves multiple directives in one document", async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "file-directive-test-"))
		try {
			await fs.writeFile(path.join(tmp, "one.md"), "first")
			await fs.writeFile(path.join(tmp, "two.md"), "second")
			const content = "#[[file:one.md]] and #[[file:two.md]]"
			const result = await resolveFileDirectives(content, tmp)
			expect(result).to.equal("first and second")
		} finally {
			await fs.rm(tmp, { recursive: true, force: true })
		}
	})

	it("leaves directive with empty path in place", async () => {
		const content = "before #[[file:]] after"
		const result = await resolveFileDirectives(content, "/fake/workspace")
		expect(result).to.equal("before #[[file:]] after")
	})

	it("leaves directive in place when no workspace root is provided", async () => {
		const content = "before #[[file:some/file.md]] after"
		const result = await resolveFileDirectives(content, undefined)
		expect(result).to.equal("before #[[file:some/file.md]] after")
	})
})
