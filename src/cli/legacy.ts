import { Command } from 'commander';
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import chalk from 'chalk';
import { ARCHIVE_DIR, CHANGES_DIR, SPECS_DIR } from '../lib/constants.js';
import { ensureDir, fail, formatDate, listChanges, listSpecs, inProject } from '../lib/utils.js';

function artifactFiles(dir: string): string[] {
  return readdirSync(dir).filter(file => file.endsWith('.md'));
}

interface ListItem {
  name: string;
  type: 'change' | 'spec';
  path: string;
  modified?: string;
  artifacts?: string[];
}

export function registerList(program: Command): void {
  program
    .command('list')
    .description('List active changes or specs')
    .option('--specs', 'list specs instead of changes')
    .option('--changes', 'list changes (default)')
    .option('--json', 'output as JSON')
    .option('--sort <order>', 'sort order: name or recent', 'recent')
    .action(
      inProject((root, opts: { specs?: boolean; changes?: boolean; json?: boolean; sort: string }) => {
        const showSpecs = opts.specs && !opts.changes;
        const items: ListItem[] = [];

        if (showSpecs) {
          for (const name of listSpecs(root)) {
            const specDir = join(root, SPECS_DIR, name);
            const specFile = join(specDir, 'spec.md');
            items.push({
              name,
              type: 'spec',
              path: specDir,
              modified: existsSync(specFile)
                ? statSync(specFile).mtime.toISOString().split('T')[0]
                : undefined,
            });
          }
        } else {
          for (const name of listChanges(root)) {
            const changeDir = join(root, CHANGES_DIR, name);
            const artifacts = existsSync(changeDir)
              ? artifactFiles(changeDir).map(f => f.replace('.md', ''))
              : [];
            items.push({
              name,
              type: 'change',
              path: changeDir,
              artifacts,
            });
          }
        }

        if (opts.sort === 'name') {
          items.sort((a, b) => a.name.localeCompare(b.name));
        }

        if (opts.json) {
          console.log(JSON.stringify(items, null, 2));
          return;
        }

        if (items.length === 0) {
          console.log(chalk.dim(showSpecs ? 'No specs found.' : 'No active changes.'));
          return;
        }

        const label = showSpecs ? 'Specs' : 'Active Changes';
        console.log(chalk.bold(`${label} (${items.length}):\n`));
        for (const item of items) {
          console.log(`  ${chalk.cyan(item.name)}`);
          if (item.artifacts?.length) {
            console.log(`    Artifacts: ${item.artifacts.join(', ')}`);
          }
          if (item.modified) {
            console.log(`    Modified: ${item.modified}`);
          }
        }
      })
    );
}

export function registerShow(program: Command): void {
  program
    .command('show')
    .description('Display a change or spec')
    .argument('[name]', 'change or spec name')
    .option('--json', 'output as JSON')
    .option('--type <type>', 'force type: change or spec')
    .action(
      inProject((root, name: string | undefined, opts: { json?: boolean; type?: string }) => {
        if (!name) {
          console.error(chalk.red('Provide a change or spec name.'));
          process.exit(1);
        }

        // Auto-detect type
        const changeDir = join(root, CHANGES_DIR, name);
        const specDir = join(root, SPECS_DIR, name);
        let type: 'change' | 'spec';
        let targetDir: string;

        if (opts.type === 'spec' || (!opts.type && !existsSync(changeDir) && existsSync(specDir))) {
          type = 'spec';
          targetDir = specDir;
        } else if (existsSync(changeDir)) {
          type = 'change';
          targetDir = changeDir;
        } else if (existsSync(specDir)) {
          type = 'spec';
          targetDir = specDir;
        } else {
          console.error(chalk.red(`'${name}' not found as a change or spec.`));
          process.exit(1);
        }

        if (type === 'spec') {
          const specFile = join(targetDir, 'spec.md');
          if (!existsSync(specFile)) {
            console.error(chalk.red(`Spec '${name}' has no spec.md file.`));
            process.exit(1);
          }
          const content = readFileSync(specFile, 'utf-8');
          if (opts.json) {
            console.log(JSON.stringify({ name, type: 'spec', content }, null, 2));
          } else {
            console.log(content);
          }
          return;
        }

        // Change: show all artifacts
        const files = artifactFiles(targetDir);
        const artifacts: Record<string, string> = {};
        for (const file of files) {
          artifacts[file.replace('.md', '')] = readFileSync(join(targetDir, file), 'utf-8');
        }

        if (opts.json) {
          console.log(JSON.stringify({ name, type: 'change', artifacts }, null, 2));
          return;
        }

        for (const [artifact, content] of Object.entries(artifacts)) {
          console.log(chalk.bold.underline(`${artifact}`));
          console.log(content);
          console.log();
        }
      })
    );
}

export function registerArchive(program: Command): void {
  program
    .command('archive')
    .description('Archive a completed change')
    .argument('[name]', 'change name')
    .option('-y, --yes', 'skip confirmation')
    .action(
      inProject((root, name: string | undefined) => {
        // If no name, list changes
        if (!name) {
          const changes = listChanges(root);
          if (changes.length === 0) {
            console.log(chalk.dim('No active changes to archive.'));
            return;
          }
          console.log(chalk.bold('Active changes:'));
          for (const c of changes) {
            console.log(`  ${c}`);
          }
          console.log(chalk.dim('\nRun: acstack archive <name>'));
          return;
        }

        const changes = join(root, CHANGES_DIR);
        if (!lstatSync(changes, { throwIfNoEntry: false })?.isDirectory() || !listChanges(root).includes(name)) {
          fail(`Change '${name}' not found.`);
        }

        const changeDir = join(changes, name);
        const archive = join(changes, ARCHIVE_DIR);
        const archiveName = `${formatDate()}-${name}`;
        const archiveDir = join(archive, archiveName);
        ensureDir(archive);
        if (!lstatSync(archive).isDirectory()) fail(`Not an archive directory: ${archive}`);
        if (lstatSync(archiveDir, { throwIfNoEntry: false })) fail(`Archive already exists: ${archiveDir}`);
        renameSync(changeDir, archiveDir);

        console.log(chalk.green(`Archived: ${name}`));
        console.log(`  From: ${CHANGES_DIR}/${name}/`);
        console.log(`  To:   ${CHANGES_DIR}/${ARCHIVE_DIR}/${archiveName}/`);
      })
    );
}
