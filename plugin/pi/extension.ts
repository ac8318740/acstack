/**
 * ACStack on pi.
 *
 * The pi port of the Claude Code hooks in hooks/, sharing their code where it can.
 * Claude Code and Codex never load this file, and nothing in hooks/ depends on it.
 *
 *   session_start        symlink the CLI, warn once if delegation is
 *                        unavailable                (hooks/session-start.sh)
 *   before_agent_start   list ACStack's skills in every session and add
 *                        orchestrator/AGENTS.md when the Git project resolves
 *                                                   (hooks/session-start.sh)
 *                        add the writing style and its per-turn reminder
 *                        from the SSOT style file   (hooks/communication-standard.mjs)
 *   agent_before_settle  nudge with a continuity-versus-freshness checkpoint
 *                        as context fills          (hooks/context-pressure.mjs),
 *                        and suggest a restart as process memory grows
 *                        in every session, block once on UI check
 *                        findings for files the turn changed (hooks/ui-check.mjs)
 *   agent_settled        run a restart that acstack_restart_session scheduled
 *   session_compact      re-inject <project folder>/HANDOFF.md after a compaction, and
 *                        restart the nudge ladder   (hooks/session-start-handoff.mjs,
 *                                                    hooks/context-pressure.mjs)
 *   tool_call            block a main agent's first whole read of a large
 *                        file                       (hooks/read-guard.mjs),
 *                        and a `git commit` that adds a gated unit
 *                        nobody ruled on            (hooks/shape-gate.mjs)
 *                        and a write that holds a masked secret
 *                                                   (hooks/mask-secrets.mjs)
 *   tool_result          mask secret values before the model and the session
 *                        file get them              (hooks/mask-secrets.mjs),
 *                        and start the UI browser check after an edit, so it is
 *                        ready when the turn ends   (hooks/ui-check.mjs)
 *
 * It also registers /acstack <skill>, a /acstack:<skill> command per skill,
 * and /acstack-writing-style for the bundled/default/custom style choice.
 * The first two forms are the only way a user runs an ACStack skill on pi:
 * package.json lists no skills, so pi adds no /skill:<name> commands for them.
 *
 * Only type imports come from pi, so Node can strip the types and load this
 * file in tests/test-pi-extension.sh with a stub API.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
// @ts-ignore -- plain ESM shared with hooks/read-guard.mjs, no type declarations
import { decide, envSaysNotMain, readGuardSettings } from "../hooks/lib/read-guard.mjs";
// @ts-ignore -- plain ESM shared with the Claude Code and Codex hooks, no type declarations
import { communicationBlock } from "../hooks/lib/communication-standard.mjs";
// @ts-ignore -- plain ESM shared with hooks/session-start.sh, no type declarations
import { compareInstalls } from "../hooks/lib/cli-link.mjs";
// @ts-ignore -- plain ESM shared with hooks/session-start.sh, no type declarations
import { orchestratorContext } from "../hooks/lib/orchestrator.mjs";
// @ts-ignore -- plain ESM that is also the Claude Code and Codex hook, no type declarations
import { contextNudge, handoffConfig, keyPart, ladderStep, pressureStateDir } from "../hooks/context-pressure.mjs";
// @ts-ignore -- plain ESM that is also the Claude Code and Codex hook, no type declarations
import { consumeHandoff } from "../hooks/session-start-handoff.mjs";
// @ts-ignore -- plain ESM that is also the Claude Code and Codex hook, no type declarations
import { shapeGate } from "../hooks/shape-gate.mjs";
// @ts-ignore -- plain ESM that is also the Claude Code and Codex hook, no type declarations
import { knownSecrets, maskGuard, maskSecrets } from "../hooks/mask-secrets.mjs";
// @ts-ignore -- plain ESM that is also the Claude Code and Codex hook, no type declarations
import { repoRoot, stopCheck, turnFingerprint } from "../hooks/ui-check.mjs";
// @ts-ignore -- plain ESM shared with the hook, no type declarations
import { warm } from "../skills/browser-verify/ui-check.mjs";
// @ts-ignore -- plain ESM shared with the hooks, no type declarations
import { NODE } from "../hooks/lib/runtime.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const troubleshoot = path.join(packageRoot, "docs", "troubleshooting.md");

/**
 * Ask the bundled CLI for this repository's project folder, the way the
 * Claude Code hooks do. Null outside a Git repository, or when the CLI names a
 * fix (legacy data, orphaned entry, conflicting modes); that message and any
 * legacy-data warning reach the user once per cwd.
 */
const projectFolders = new Map<string, string | null>();
function projectFolder(ctx: ExtensionContext | undefined, cwd: string): string | null {
	const key = path.resolve(cwd);
	if (projectFolders.has(key)) return projectFolders.get(key)!;
	let folder: string | null = null;
	try {
		const result = spawnSync(NODE, [path.join(packageRoot, "cli", "bin", "acstack.js"), "project-data", "path"], { cwd: key, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 });
		if (result.error && ctx) report(ctx, `acstack: cannot run ${NODE} (${result.error.message}); ACStack's CLI needs Node 22 or later on PATH`, "error");
		const message = result.stderr.trim();
		if (message && ctx) report(ctx, message.startsWith("acstack:") ? message : `acstack: ${message}`, result.status === 0 ? "warning" : "error");
		if (result.status === 0) folder = result.stdout.trim() || null;
	} catch {
		folder = null;
	}
	projectFolders.set(key, folder);
	return folder;
}

/**
 * A config-derived value for cwd, recomputed only when project.yaml or the
 * user-level config.json changes, so pi's hot paths skip the CLI spawn.
 */
const configCache = new Map<string, { stamp: string; value: unknown }>();
function cachedConfig<T>(name: string, cwd: string, compute: (cwd: string) => T): T {
	const folder = projectFolder(undefined, cwd);
	const home = process.env.ACSTACK_HOME || path.join(os.homedir(), ".acstack");
	let settings = folder && path.join(folder, "project.yaml");
	// `project-data location settings` can move project.yaml; its designation file names the folder, or the checkout that holds .acstack/.
	if (folder) try {
		const moved = JSON.parse(fs.readFileSync(path.join(folder, "coordination", "locations", "settings"), "utf8"));
		settings = path.join(moved.base, moved.branch ? ".acstack" : "", "project.yaml");
	} catch { /* Not moved. */ }
	const stamp = [settings, path.join(home, "config.json")]
		.map((file) => { try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; } })
		.join();
	const key = `${name}\0${path.resolve(cwd)}`;
	const hit = configCache.get(key);
	if (hit?.stamp === stamp) return hit.value as T;
	const value = compute(cwd);
	configCache.set(key, { stamp, value });
	return value;
}

/** pi-subagents' background runner sets this in every child process. */
const SUBAGENT_CHILD_ENV = "PI_SUBAGENT_CHILD";
/** pi-subagents sets this instead in a child it places in its own herdr pane. */
const HERDR_BRIDGE_CHILD_ENV = "PI_SUBAGENTS_HERDR_BRIDGE";
/** ac-teams sets this in every member it launches. */
const AC_TEAMS_MEMBER_ENV = "AC_TEAMS_MEMBER";

function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

const settingsFile = (): string => path.join(agentDir(), "acstack.json");

type WritingStyleMode = "default" | "off" | "custom";
type WritingStyleSettings = { mode?: WritingStyleMode; path?: string };
type AcstackSettings = { writingStyle?: boolean | WritingStyleSettings };

function readText(file: string): string | undefined {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch {
		return undefined;
	}
}

function readSettings(): AcstackSettings {
	try {
		const parsed = JSON.parse(readText(settingsFile()) ?? "{}");
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

function writeSettings(settings: AcstackSettings): void {
	fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
	fs.writeFileSync(settingsFile(), `${JSON.stringify(settings, null, 2)}\n`, "utf-8");
}

function writingStyleSettings(settings: AcstackSettings = readSettings()): WritingStyleSettings {
	const value = settings.writingStyle;
	if (value === false) return { mode: "off" };
	if (value === true || value === undefined) return { mode: "default" };
	if (value && typeof value === "object") return { mode: value.mode ?? "default", path: value.path };
	return { mode: "default" };
}

function expandUserPath(file: string, cwd = process.cwd()): string {
	if (file === "~") return os.homedir();
	if (file.startsWith(`~${path.sep}`)) return path.join(os.homedir(), file.slice(2));
	return path.isAbsolute(file) ? file : path.resolve(cwd, file);
}

function report(ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info"): void {
	if (ctx.hasUI) ctx.ui.notify(message, level);
	else process.stderr.write(`${message}\n`);
}

// --------------------------------------------------------------------------
// CLI symlinks
// --------------------------------------------------------------------------

/**
 * Point `link` at `src`, with the non-clobber rules of link_cli in
 * hooks/session-start.sh: create when absent, retarget a stale symlink, and
 * never touch a real file or a link to a newer install.
 */
function linkCli(ctx: ExtensionContext, src: string, link: string, label: string): void {
	let current: string | undefined;
	let exists = false;
	try {
		const stat = fs.lstatSync(link);
		exists = true;
		if (stat.isSymbolicLink()) current = fs.readlinkSync(link);
	} catch {
		// Absent.
	}

	if (!exists) {
		try {
			fs.mkdirSync(path.dirname(link), { recursive: true });
			fs.symlinkSync(src, link);
			report(ctx, `acstack: linked ${label} at ${link} -> ${src}`);
		} catch {
			report(ctx, `acstack: failed to create symlink at ${link} – see ${troubleshoot} (section: command not found).`, "warning");
		}
		return;
	}

	if (current === undefined) {
		report(ctx, `acstack: ${link} exists but is not a symlink – not overwriting. See ${troubleshoot} (section: command not found).`, "warning");
		return;
	}

	if (current === src || compareInstalls(link, src) > 0) return;
	try {
		const tmp = `${link}.acstack-${process.pid}`;
		fs.symlinkSync(src, tmp);
		fs.renameSync(tmp, link);
		// A repoint is routine after every upgrade, so it stays off the UI.
		process.stderr.write(`acstack: updated ${label} at ${link} -> ${src}\n`);
	} catch {
		report(ctx, `acstack: failed to update stale symlink at ${link} (was: ${current}) – see ${troubleshoot} (section: stale symlink).`, "warning");
	}
}

/** The first executable `acstack` on PATH, like `command -v acstack`. */
function acstackOnPath(): string | undefined {
	for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
		if (!dir) continue;
		const candidate = path.join(dir, "acstack");
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			if (fs.statSync(candidate).isFile()) return candidate;
		} catch {
			// Not here.
		}
	}
	return undefined;
}

function realpathOrSelf(file: string): string {
	try {
		return fs.realpathSync(file);
	} catch {
		return file;
	}
}

/**
 * The same symlinks hooks/session-start.sh refreshes.
 *
 * Every skill and agent calls the CLI as ~/.acstack/bin/acstack. Every installed
 * host shares that link, and the newest version wins. The ~/.claude/acstack/bin
 * links keep open sessions and user scripts from 0.82.0 and earlier working.
 */
function linkClis(ctx: ExtensionContext): void {
	const wrapper = path.join(packageRoot, "cli", "bin", "acstack.js");
	const dist = path.join(packageRoot, "cli", "dist", "index.mjs");
	if (!fs.existsSync(wrapper)) return;
	if (!fs.existsSync(dist)) {
		report(ctx, `acstack: CLI is missing its built output (${dist}) – see ${troubleshoot} (section: ERR_MODULE_NOT_FOUND).`, "error");
		return;
	}

	const home = os.homedir();
	const agentBin = path.join(home, ".acstack", "bin");
	const oldAgentBin = path.join(home, ".claude", "acstack", "bin");
	linkCli(ctx, wrapper, path.join(agentBin, "acstack"), "agent CLI");
	linkCli(ctx, wrapper, path.join(oldAgentBin, "acstack"), "old agent CLI path");

	// Defer to an acstack on PATH that someone else installed. The agent path
	// above is absolute, so it is never affected.
	const humanLink = path.join(home, ".local", "bin", "acstack");
	const onPath = acstackOnPath();
	// The shell hook says so on every session. pi shows each report as a
	// notification, so this stays silent instead.
	if (!onPath || onPath === humanLink || realpathOrSelf(onPath) === realpathOrSelf(humanLink)) {
		linkCli(ctx, wrapper, humanLink, "human CLI");
	}

	if (process.platform === "linux" || process.platform === "darwin") {
		const vmFreePort = path.join(packageRoot, "assets", "playwriter-bridge", "vm-free-port.sh");
		if (fs.existsSync(vmFreePort)) {
			linkCli(ctx, vmFreePort, path.join(agentBin, "vm-free-port.sh"), "vm-free-port.sh");
			linkCli(ctx, vmFreePort, path.join(oldAgentBin, "vm-free-port.sh"), "old vm-free-port.sh path");
		}
	}
}

// --------------------------------------------------------------------------
// Writing style
// --------------------------------------------------------------------------

function stripFrontmatter(text: string): string {
	const match = /^---\n[\s\S]*?\n---\n/.exec(text);
	return (match ? text.slice(match[0].length) : text).trim();
}

/**
 * The per-turn reminder, extracted from the style file on every call so it
 * cannot drift. The bundled style uses a complete marked communication block,
 * the block hooks/communication-standard.mjs injects. Keep the older heading-based
 * extraction below for user-owned custom styles.
 */
export function extractWritingReminder(style: string): string | undefined {
	if (style.includes("<!-- acstack:communication:start -->")) {
		try {
			return `ac-writing-style reminder\n\n${communicationBlock(style, "the writing style")}\n`;
		} catch {
			return undefined;
		}
	}
	const out: string[] = [];
	let persona = false;
	let checklist = false;
	// awk sees no line after the file's final newline, so neither does this.
	for (const line of style.replace(/\n$/, "").split("\n")) {
		if (checklist) {
			out.push(line);
			continue;
		}
		if (line === "## Who you are") {
			persona = true;
			continue;
		}
		if (line === "## Shape: Minto pyramid") persona = false;
		if (persona && line.startsWith("### ")) {
			out.push("", line);
			continue;
		}
		if (persona && /^[*-]/.test(line)) {
			out.push(line);
			continue;
		}
		if (line === "## Before you send") {
			checklist = true;
			out.push("", line);
		}
	}
	if (out.length === 0) return undefined;
	return `ac-writing-style reminder\n\n${out.join("\n")}\n`;
}

// --------------------------------------------------------------------------
// Context pressure
// --------------------------------------------------------------------------

/** The workflow.handoff settings hooks/context-pressure.mjs reads, memory_mb included. */
interface HandoffConfig {
	memory_mb?: number;
}

const DEFAULT_MEMORY_MB = 2048;
const MEMORY_STEP_MB = 1024;
export const RESTART_TOOL = "acstack_restart_session";

/** Resident plus swapped memory in MB from a /proc/<pid>/status text, or undefined when absent. */
export function processMemoryMb(status: string): number | undefined {
	const kb = (field: string) => Number(new RegExp(`^${field}:\\s*(\\d+)\\s*kB`, "m").exec(status)?.[1] ?? Number.NaN);
	const rss = kb("VmRSS");
	if (!Number.isFinite(rss)) return undefined;
	const swap = kb("VmSwap");
	return Math.round((rss + (Number.isFinite(swap) ? swap : 0)) / 1024);
}

/**
 * The restart suggestion for a process holding `mb`, or undefined when no new
 * rung was crossed. Rungs start at workflow.handoff.memory_mb (default 2048,
 * below 1 disables) and repeat every 1024 MB.
 */
export function memoryNudge(
	mb: number,
	cfg: HandoffConfig,
	lastRung: number | undefined,
	inHerdr: boolean,
	sessionId: string,
): { rung: number; reason: string } | undefined {
	const threshold = cfg.memory_mb ?? DEFAULT_MEMORY_MB;
	if (threshold < 1 || mb < threshold) return undefined;
	const rung = threshold + Math.floor((mb - threshold) / MEMORY_STEP_MB) * MEMORY_STEP_MB;
	if (lastRung !== undefined && rung <= lastRung) return undefined;
	const gb = (n: number) => (n < 1024 ? `${Math.round(n)} MB` : `${(n / 1024).toFixed(1)} GB`);
	const how = inHerdr
		? `call ${RESTART_TOOL}. It restarts Pi in this pane once your turn ends, and ac-teams members pause and rejoin automatically.`
		: `ask the user to quit Pi and run \`pi --session ${sessionId}\` in this directory.`;
	return {
		rung,
		reason:
			`Memory check: this Pi process holds about ${gb(mb)} (RAM plus swap), past the ${gb(rung)} mark. ` +
			"Restarting it on the same session frees that memory and keeps the transcript and compressed context. " +
			"A restart loses only in-process work: running tools, background jobs, and timers. " +
			`At a natural break with none of those in flight, ${how} ` +
			"Otherwise keep going; the next reminder comes 1 GB later.",
	};
}

const PI_VALUE_FLAGS = new Set([
	"--provider", "--model", "--api-key", "--system-prompt", "--append-system-prompt", "--mode",
	"--session", "--session-id", "--fork", "--session-dir", "--name", "-n", "--models", "--tools", "-t",
	"--exclude-tools", "-xt", "--thinking", "--extension", "-e", "--skill", "--prompt-template",
	"--theme", "--use-theme", "--tui-mode",
]);
const PI_BOOLEAN_FLAGS = new Set([
	"--approve", "-a", "--no-approve", "-na", "--continue", "-c", "--resume", "-r", "--no-session", "--print", "-p",
	"--help", "-h", "--version", "-v", "--verbose", "--offline", "--list-models", "--no-tools", "-nt",
	"--no-builtin-tools", "-nbt", "--no-extensions", "-ne", "--no-skills", "-ns", "--no-prompt-templates", "-np",
	"--no-themes", "--no-context-files", "-nc", "--no-mcp",
]);
const PI_SESSION_FLAGS = new Set(["--session", "--session-id", "--fork", "--continue", "-c", "--resume", "-r", "--no-session", "--print", "-p"]);

/**
 * Pi's launch options to repeat on a restart: everything except the session
 * selector, print mode, and the original messages and @files.
 * An unknown --flag takes the next argument as its value unless that starts
 * with - or @, the same rule Pi's own parser applies to extension flags.
 */
export function relaunchArgs(argv: string[]): string[] {
	const kept: string[] = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") break;
		if (!arg.startsWith("-")) continue;
		const name = arg.split("=")[0];
		const next = argv[i + 1];
		const takesValue = PI_VALUE_FLAGS.has(name)
			|| (name.startsWith("--") && !PI_BOOLEAN_FLAGS.has(name) && next !== undefined && !next.startsWith("-") && !next.startsWith("@"));
		const value = !arg.includes("=") && takesValue && next !== undefined ? [argv[++i]] : [];
		if (!PI_SESSION_FLAGS.has(name)) kept.push(arg, ...value);
	}
	return kept;
}

/** Why this process cannot replace itself in its herdr pane, or undefined when it can. */
function restartBlocker(ctx: ExtensionContext): string | undefined {
	if (process.env.HERDR_ENV !== "1" || !process.env.HERDR_PANE_ID) return "Pi is not running in a herdr pane";
	const file = ctx.sessionManager.getSessionFile();
	if (!file || !fs.existsSync(file)) return "this session is not saved to a file";
	// The pane must fall back to a shell prompt when Pi exits, or herdr cannot start the new Pi there.
	const parent = readText(`/proc/${process.ppid}/comm`)?.trim() ?? "";
	if (!["bash", "zsh", "sh", "fish", "dash"].includes(parent)) return "Pi was not started from a shell in this pane";
	if (spawnSync(NODE, ["--version"], { stdio: "ignore", timeout: 5000 }).status !== 0) return `the restart helper needs Node, and ${NODE} did not run`;
	return undefined;
}

/** The herdr agent name of `pane`, or "pi" when herdr does not report one. */
function herdrAgentName(pane: string): string {
	const result = spawnSync(process.env.HERDR_BIN_PATH || "herdr", ["agent", "get", pane], { encoding: "utf-8", timeout: 5000 });
	try {
		const name = JSON.parse(result.stdout).result.agent.name;
		return typeof name === "string" && name ? name : "pi";
	} catch {
		return "pi";
	}
}

/** The ladder-state key hooks/context-pressure.mjs uses, from the pi session id. */
function sessionKey(ctx: ExtensionContext): string | undefined {
	return keyPart(ctx.sessionManager.getSessionId()) || undefined;
}

// --------------------------------------------------------------------------
// Skill commands
// --------------------------------------------------------------------------

interface SkillInfo {
	file: string;
	description: string;
	/** disable-model-invocation: true – runs only when the user asks for it. */
	userOnly: boolean;
}

/** One frontmatter value: every SKILL.md keeps its fields on one line. */
function frontmatterField(text: string, key: string): string | undefined {
	const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
	const raw = new RegExp(`^${key}:[ \t]*(.*)$`, "m").exec(frontmatter)?.[1].trim();
	if (raw === undefined) return undefined;
	if (raw.startsWith('"') && raw.endsWith('"')) {
		try {
			return JSON.parse(raw);
		} catch {
			return raw.slice(1, -1);
		}
	}
	if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
	return raw;
}

/** This package's skills, by name, from skills/<dir>/SKILL.md. */
export function listSkills(root: string = packageRoot): Map<string, SkillInfo> {
	const skills = new Map<string, SkillInfo>();
	const dir = path.join(root, "skills");
	let entries: fs.Dirent[] = [];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return skills;
	}
	for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
		const file = path.join(dir, entry.name, "SKILL.md");
		const text = readText(file) ?? "";
		const name = frontmatterField(text, "name");
		if (!name) continue;
		skills.set(name, {
			file,
			description: frontmatterField(text, "description") ?? "",
			userOnly: frontmatterField(text, "disable-model-invocation") === "true",
		});
	}
	return skills;
}

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/**
 * The skills section of the system prompt. ACStack's skills are not pi skills,
 * because pi would turn each one into a /skill:<name> command, so this lists
 * them the way pi's formatSkillsForPrompt lists its own. Like pi, it leaves
 * out a skill only the user may run.
 */
export function skillsSection(skills: Map<string, SkillInfo>): string | undefined {
	const visible = [...skills].filter(([, skill]) => !skill.userOnly);
	if (visible.length === 0) return undefined;
	const lines = [
		"The following ACStack skills provide specialized instructions for specific tasks.",
		"Use the read tool to load a skill's file when the task matches its description.",
		"When a skill file references a relative path, resolve it against the skill directory (parent of SKILL.md / dirname of the path) and use that absolute path in tool commands.",
		"When you tell the user to run an ACStack skill, write /acstack:<name>, never /skill:<name>.",
		"",
		"<available_skills>",
	];
	for (const [name, skill] of visible) {
		lines.push(
			"  <skill>",
			`    <name>${escapeXml(name)}</name>`,
			`    <description>${escapeXml(skill.description)}</description>`,
			`    <location>${escapeXml(skill.file)}</location>`,
			"  </skill>",
		);
	}
	lines.push("</available_skills>");
	return lines.join("\n");
}

/**
 * The user message for one ACStack skill, in the same shape pi's own
 * /skill:<name> expansion produces. Built from this package's file, so a
 * generic name such as map or commit that another package's skill took
 * first still runs the ACStack skill.
 */
export function skillInvocation(name: string, file: string, args: string): string | undefined {
	const content = readText(file);
	if (content === undefined) return undefined;
	const block = `<skill name="${name}" location="${file}">\nReferences are relative to ${path.dirname(file)}.\n\n${stripFrontmatter(content)}\n</skill>`;
	return args.trim() ? `${block}\n\n${args.trim()}` : block;
}

// --------------------------------------------------------------------------
// The extension
// --------------------------------------------------------------------------

export default function acstack(pi: ExtensionAPI): void {
	// A delegated session keeps the shared guidance but not the lead's role,
	// CLI symlinks, launcher warning, context nudges, or handoff reload.
	const delegated = process.env[SUBAGENT_CHILD_ENV] === "1" || process.env[HERDR_BRIDGE_CHILD_ENV] === "1" || Boolean(process.env[AC_TEAMS_MEMBER_ENV]);

	const orchestratorFile = path.join(packageRoot, "orchestrator", "AGENTS.md");
	const styleFile = path.join(packageRoot, "output-styles", "ac-writing-style.md");
	let warnedSubagents = false;

	pi.on("session_start", async (_event, ctx) => {
		if (!delegated) linkClis(ctx);
		projectFolders.delete(path.resolve(ctx.cwd));
		if (projectFolder(ctx, ctx.cwd) === null) return;

		if (delegated) return;
		if (!warnedSubagents && !pi.getAllTools().some((tool) => tool.name === "subagent" || tool.name === "Agent" || tool.name === "team_agent")) {
			warnedSubagents = true;
			report(
				ctx,
				"acstack: no supported subagent tool is loaded (Agent, subagent, or team_agent), so the investigator, reviewer, scope-worker, and frontend-verifier agents cannot run. Install `npm:ac-teams` with `pi install`.",
				"warning",
			);
		}
	});

	// /acstack map <args> and /acstack:map <args> both run ACStack's own map
	// skill, matching the /acstack:map names Claude Code shows.
	const skills = listSkills();
	const skillsPrompt = skillsSection(skills);

	// UI checks, in every session: the turn's starting fingerprint, and whether the last settle blocked.
	let uiBefore: string | undefined;
	let uiBlocked = false;

	pi.on("before_agent_start", async (event, ctx) => {
		if (event.messageType === "user") {
			uiBefore = turnFingerprint(repoRoot(ctx.cwd));
			uiBlocked = false;
		}
		const sections = event.systemPromptOptions.sections;

		// Every session, like the plugin's skills on Claude Code.
		if (skillsPrompt) sections["acstack-skills"] = skillsPrompt;

		const folder = projectFolder(undefined, ctx.cwd);
		if (folder !== null) {
			const orchestrator = readText(orchestratorFile);
			if (orchestrator) sections["acstack-orchestrator"] = orchestratorContext(orchestrator, delegated ? "delegated" : "lead", folder, packageRoot);
			else report(ctx, `acstack: could not read ${orchestratorFile}`, "warning");
		}

		const styleCfg = writingStyleSettings();
		if (styleCfg.mode === "off") return;
		const resolvedStyleFile = styleCfg.mode === "custom" && styleCfg.path ? expandUserPath(styleCfg.path) : styleFile;
		let style = readText(resolvedStyleFile);
		// A sandboxed delegated session may not see a custom file outside its read roots.
		if (!style && delegated && resolvedStyleFile !== styleFile) {
			report(ctx, `acstack: could not read writing style at ${resolvedStyleFile}; using the bundled style`, "warning");
			style = readText(styleFile);
		}
		if (!style) {
			report(ctx, `acstack: could not read writing style at ${resolvedStyleFile}`, "warning");
			return;
		}
		sections["acstack-writing-style"] = stripFrontmatter(style);
		if (event.messageType !== "user") return;
		const reminder = extractWritingReminder(style);
		if (!reminder) return;
		return { message: { customType: "acstack-writing-style-reminder", content: reminder, display: false } };
	});

	pi.on("tool_result", async (event, ctx) => {
		const repo = ["edit", "write", "bash"].includes(event.toolName) && repoRoot(ctx.cwd);
		if (repo) warm(repo);
		// pi keeps the original result when a handler throws, so a failure on details must not undo the masked content.
		let known: string[] = [];
		try { known = knownSecrets(ctx.cwd); } catch { /* The name and shape rules still run. */ }
		const mask = <T,>(value: T, fallback: T): T => { try { return maskSecrets(value, ctx.cwd, known); } catch { return fallback; } };
		const content = mask(event.content, [{ type: "text", text: "ACStack withheld this output: masking its secrets failed." }]);
		const details = mask<unknown>(event.details, {});
		const structuredContent = mask(event.structuredContent, undefined);
		if (content !== event.content || details !== event.details || structuredContent !== event.structuredContent) return { content, details, structuredContent };
	});
	// Collapsed: one summary line; expanded: the full message. ctrl+o sets every block; a click toggles this one.
	pi.registerMessageRenderer?.("acstack-ui-check", (message, { expanded, outputPad, keyHint }, theme) => {
		let open = expanded;
		const text = String(message.content);
		let counts = "";
		try {
			const r = JSON.parse(text.slice(text.indexOf("\n{") + 1));
			counts = `: ${r.findings.length} to fix, ${r.review.length} to judge`;
		} catch {
			// no findings JSON: show the label alone
		}
		const pad = " ".repeat(outputPad);
		return {
			render: (width: number) => {
				const summary = pad + theme.fg("customMessageLabel", `UI check${counts}`.slice(0, Math.max(0, width - outputPad - 26))) + ` ${theme.fg("dim", `(${keyHint("app.tools.expand", open ? "to collapse" : "to expand")})`)}`;
				if (!open) return [summary];
				const body = text.split("\n").flatMap((line) => {
					// A character takes at most two columns, and pi rejects a line wider than the terminal.
					const max = Math.max(2, Math.floor((width - outputPad) / (/[^\x20-\x7e]/.test(line) ? 2 : 1)));
					return line.match(new RegExp(`.{1,${max - 1}}(?: |$)|.{1,${max}}`, "gu")) ?? [""];
				});
				return [summary, ...body.map((line) => pad + theme.fg("customMessageText", line))];
			},
			handleMouse: (event: { type: string; button: string }) => {
				if (event.type !== "click" || event.button !== "left") return undefined;
				open = !open;
				return { handled: true };
			},
			invalidate: () => {},
		};
	});
	pi.on("agent_before_settle", async (event, ctx) => {
		if (event.outcome !== "completed") return;
		const { fp, reason } = await stopCheck(repoRoot(ctx.cwd), uiBefore, uiBlocked);
		uiBefore = fp;
		uiBlocked = Boolean(reason);
		if (reason) return { entries: [{ type: "custom_message", customType: "acstack-ui-check", content: reason, display: true }], continue: true };
	});

	let restartPending = false;

	if (!delegated) pi.on("agent_before_settle", async (event, ctx) => {
		if (event.outcome !== "completed" || restartPending) return;
		const key = sessionKey(ctx);
		if (!key) return;
		const dir = pressureStateDir();
		if (fs.existsSync(path.join(dir, `${key}.quiet`))) return;
		const cfg = cachedConfig("handoff", ctx.cwd, handoffConfig);

		const entries: Array<{ type: "custom_message"; customType: string; content: string; display: boolean }> = [];
		const ladder = (suffix: string, customType: string, nudge: (last: number | undefined) => { rung: number; reason: string } | undefined) => {
			const reason = ladderStep(dir, key, suffix, nudge);
			if (reason) entries.push({ type: "custom_message", customType, content: reason, display: true });
		};

		const usage = ctx.getContextUsage();
		if (usage && usage.tokens !== null) {
			const tokens = usage.tokens;
			ladder(".last", "acstack-context-pressure", (last) => contextNudge(tokens, usage.contextWindow, cfg, last, true));
		}
		const mb = processMemoryMb(readText("/proc/self/status") ?? "");
		// The rung survives a restart, so a process that starts above the
		// threshold is not told to restart again; dropping below re-arms it.
		if (mb !== undefined && mb < (cfg.memory_mb ?? DEFAULT_MEMORY_MB)) fs.rmSync(path.join(dir, `${key}.mem`), { force: true });
		else if (mb !== undefined) {
			ladder(".mem", "acstack-memory-pressure", (last) => memoryNudge(mb, cfg, last, process.env.HERDR_ENV === "1", ctx.sessionManager.getSessionId()));
		}
		if (entries.length) return { entries, continue: true };
	});

	// A restart replaces this process with `pi --session` in the same herdr
	// pane. The tool only schedules it: the swap runs after the turn settles,
	// when no tool is running and no input is queued.
	if (!delegated) pi.registerTool({
		name: RESTART_TOOL,
		label: "Restart session",
		description:
			"Restart this Pi process on the same session to free memory, after the current turn ends. " +
			"Keeps the transcript and billion-context compressed context; ac-teams members pause and rejoin automatically. " +
			"Loses in-process work that is still running: background jobs, timers, and async work started by other extensions. " +
			"Works only in a herdr pane where Pi was started from a shell. After calling it, end your turn.",
		parameters: { type: "object", properties: {}, additionalProperties: false } as never,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			const blocker = restartBlocker(ctx);
			const text = blocker
				? `Cannot restart automatically: ${blocker}. Ask the user to quit Pi and run \`pi --session ${ctx.sessionManager.getSessionId()}\` in ${ctx.cwd}.`
				: "Restart scheduled. It runs once this turn ends, unless new input arrives first. End your turn now with a one-line note; do not start new work.";
			restartPending = !blocker;
			return { content: [{ type: "text", text }], details: undefined };
		},
	});

	if (!delegated) pi.on("agent_settled", async (event, ctx) => {
		if (!restartPending) return;
		restartPending = false;
		if (event.aborted || !ctx.isIdle() || ctx.hasPendingMessages()) {
			report(ctx, "acstack: restart skipped because the turn was interrupted or new input is queued", "warning");
			return;
		}
		const blocker = restartBlocker(ctx);
		if (blocker) return report(ctx, `acstack: restart skipped: ${blocker}`, "warning");

		// ac-teams pauses its members and records that the next process on this
		// session should rejoin without asking. A version that cannot answer
		// would leave live teammates orphaned, so refuse instead.
		// Everything that can fail runs before the team pauses: once paused, this process must exit.
		const pane = process.env.HERDR_PANE_ID as string;
		const log = path.join(process.env.TMPDIR || "/tmp", `acstack-restart-${process.pid}.log`);
		let out: number;
		try {
			out = fs.openSync(log, "a", 0o600);
		} catch (error) {
			return report(ctx, `acstack: restart skipped: cannot write ${log}: ${error instanceof Error ? error.message : String(error)}`, "warning");
		}
		const waiterArgs = [path.join(packageRoot, "pi", "restart-session.mjs"), String(process.pid), pane, herdrAgentName(pane), ctx.sessionManager.getSessionFile() as string, ...relaunchArgs(process.argv.slice(2))];

		const request: { ctx: ExtensionContext; reply?: Promise<void> } = { ctx };
		pi.events.emit("ac-teams:prepare-restart", request);
		if (request.reply) {
			try {
				await request.reply;
			} catch (error) {
				fs.closeSync(out);
				return report(ctx, `acstack: restart skipped: ${error instanceof Error ? error.message : String(error)}`, "warning");
			}
		} else if (pi.getAllTools().some((tool) => tool.name === "team_agent")) {
			fs.closeSync(out);
			return report(ctx, "acstack: restart skipped: the installed ac-teams cannot pause its team for a restart; update ac-teams", "warning");
		}

		// The team is already paused, so exit anyway; a manual `pi --session` rejoins it.
		const helperFailed = (error: unknown) => report(ctx, `acstack: could not start the restart helper (${error instanceof Error ? error.message : String(error)}); run pi --session ${ctx.sessionManager.getSessionFile()} yourself`, "error");
		try {
			// A missing binary arrives as an async error event, which would otherwise crash pi.
			spawn(NODE, waiterArgs, { detached: true, stdio: ["ignore", out, out] }).on("error", helperFailed).unref();
			report(ctx, `acstack: restarting Pi on this session (log: ${log})`);
		} catch (error) {
			helperFailed(error);
		}
		fs.closeSync(out);
		ctx.shutdown();
	});

	if (!delegated) pi.on("session_compact", async (_event, ctx) => {
		// The compaction threw the old context away, so the ladder starts over.
		const key = sessionKey(ctx);
		if (key) {
			for (const suffix of [".last", ".quiet"]) {
				try {
					fs.rmSync(path.join(pressureStateDir(), key + suffix), { force: true });
				} catch {
					// Unremovable: the handoff below still has to load.
				}
			}
		}

		const folder = projectFolder(ctx, ctx.cwd);
		if (folder === null) return;
		const handoff = consumeHandoff(folder);
		if (handoff) {
			pi.sendMessage({ customType: "acstack-handoff", content: handoff, display: true }, { deliverAs: "nextTurn" });
		}
	});

	// The large-read guard. Environment markers are read once, at load, which
	// is when pi-subagents sets them for an in-process child. A session with a
	// parentSession header (a tintinweb/pi-subagents child, or a user's /fork)
	// or with no session file is not treated as main: unclear means off.
	const readGuardOff = delegated || envSaysNotMain();
	const readLedgers = new Map<string, Set<string>>();
	pi.on("tool_call", async (event, ctx) => {
		// The shape gate watches every agent, delegated ones included: any of them can commit.
		const gate = shapeGate(event.toolName, event.input, ctx.cwd);
		if (gate.block) return { block: true, reason: gate.message };
		const mask = maskGuard(event.toolName, event.input);
		if (mask.block) return { block: true, reason: mask.message };
		if (readGuardOff || (event.toolName !== "read" && event.toolName !== "bash")) return;
		const sessions = ctx.sessionManager;
		const sessionId = sessions.getSessionId();
		const main = Boolean(sessionId && sessions.getSessionFile?.() && !sessions.getHeader?.()?.parentSession);
		if (!main) return;
		let ledger = readLedgers.get(sessionId);
		if (!ledger) readLedgers.set(sessionId, (ledger = new Set()));
		const result = decide({ toolName: event.toolName, toolInput: event.input, cwd: ctx.cwd, main, ledger, settings: cachedConfig("readGuard", ctx.cwd, readGuardSettings) });
		if (result.block) return { block: true, reason: result.message };
	});

	const runSkill = (name: string, args: string, ctx: ExtensionContext): void => {
		const file = skills.get(name)?.file;
		const message = file && skillInvocation(name, file, args);
		if (!message) {
			report(ctx, `acstack: no skill named "${name}". Skills: ${[...skills.keys()].join(", ")}`, "warning");
			return;
		}
		if (ctx.isIdle()) pi.sendUserMessage(message);
		else pi.sendUserMessage(message, { deliverAs: "followUp" });
	};

	pi.registerCommand("acstack-writing-style", {
		description: "Configure ACStack writing style injection: default | off | custom <path>",
		handler: async (args, ctx) => {
			const [choice = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
			const settings = readSettings();
			const current = writingStyleSettings(settings);
			if (!choice || choice === "show") {
				report(ctx, `acstack: writing style is ${current.mode}${current.path ? ` (${current.path})` : ""} (${settingsFile()}).`);
				return;
			}
			if (choice === "default") {
				settings.writingStyle = { mode: "default" };
				writeSettings(settings);
				report(ctx, `acstack: writing style is default (${settingsFile()}).`);
				return;
			}
			if (choice === "off") {
				settings.writingStyle = { mode: "off" };
				writeSettings(settings);
				report(ctx, `acstack: writing style is off (${settingsFile()}).`);
				return;
			}
			if (choice === "custom") {
				const customPath = rest.join(" ").trim();
				if (!customPath) {
					report(ctx, "acstack: usage is /acstack-writing-style custom <path>", "warning");
					return;
				}
				const resolvedPath = expandUserPath(customPath, ctx.cwd);
				settings.writingStyle = { mode: "custom", path: resolvedPath };
				writeSettings(settings);
				report(ctx, `acstack: writing style is custom (${resolvedPath}) (${settingsFile()}).`);
				return;
			}
			report(ctx, "acstack: usage is /acstack-writing-style [show|default|off|custom <path>]", "warning");
		},
	});

	pi.registerCommand("acstack", {
		description: "Run an ACStack skill: /acstack <skill> [args], e.g. /acstack map",
		handler: async (args, ctx) => {
			const [name = "", ...rest] = args.trim().split(/\s+/);
			if (!name) {
				report(ctx, `acstack: usage is /acstack <skill> [args]. Skills: ${[...skills.keys()].join(", ")}`);
				return;
			}
			runSkill(name, rest.join(" "), ctx);
		},
	});

	for (const name of skills.keys()) {
		pi.registerCommand(`acstack:${name}`, {
			description: `Run the ACStack ${name} skill`,
			handler: async (args, ctx) => runSkill(name, args, ctx),
		});
	}
}
