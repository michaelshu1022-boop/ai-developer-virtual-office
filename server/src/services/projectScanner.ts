import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { ProjectChecklistStats } from '../../../shared/types.js';
import { inspectGitRepo } from './gitService.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'out',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.idea',
  '.vscode',
  '.DS_Store',
  'Library',
  'Applications',
  'Movies',
  'Music',
  'Pictures',
  'Downloads',
  'coverage',
  '.turbo',
  '.agents',
  '.gemini',
]);

const PROJECT_MARKERS = [
  '.git',
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'Package.swift',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Gemfile',
  'composer.json',
  'Makefile',
  'CMakeLists.txt',
  'pubspec.yaml',
];

const CHECKLIST_CANDIDATES = [
  'docs/STORIES.md',
  'STORIES.md',
  'TODO.md',
  'TASKS.md',
  'ROADMAP.md',
  'docs/TODO.md',
  'docs/TASKS.md',
];

export interface ScannedProjectData {
  name: string;
  path: string;
  description: string;
  techStack: string[];
  isGitRepo: boolean;
  gitBranch: string | null;
  gitRemote: string | null;
  recentCommits: Awaited<ReturnType<typeof inspectGitRepo>>['recentCommits'];
  fileChanges: Awaited<ReturnType<typeof inspectGitRepo>>['fileChanges'];
  readmeSummary: string | null;
  checklistStats: ProjectChecklistStats | null;
  lastActivityAt: string;
}

function isProjectDirectory(dirPath: string): boolean {
  for (const marker of PROJECT_MARKERS) {
    if (existsSync(join(dirPath, marker))) {
      return true;
    }
  }
  return false;
}

function detectTechStack(dirPath: string): { stack: string[]; descriptionFromPkg: string | null } {
  const stack = new Set<string>();
  let descriptionFromPkg: string | null = null;

  const pkgPaths = [
    join(dirPath, 'package.json'),
    join(dirPath, 'client', 'package.json'),
    join(dirPath, 'server', 'package.json'),
    join(dirPath, 'frontend', 'package.json'),
    join(dirPath, 'backend', 'package.json'),
  ];

  for (const pkgPath of pkgPaths) {
    if (!existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        description?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      stack.add('Node.js');
      if (!descriptionFromPkg && typeof pkg.description === 'string' && pkg.description.trim()) {
        descriptionFromPkg = pkg.description.trim();
      }
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if ('typescript' in deps || existsSync(join(dirPath, 'tsconfig.json'))) stack.add('TypeScript');
      if ('vue' in deps) stack.add('Vue 3');
      if ('react' in deps) stack.add('React');
      if ('next' in deps) stack.add('Next.js');
      if ('nuxt' in deps) stack.add('Nuxt');
      if ('svelte' in deps) stack.add('Svelte');
      if ('three' in deps) stack.add('Three.js');
      if ('fastify' in deps) stack.add('Fastify');
      if ('express' in deps) stack.add('Express');
      if ('vite' in deps) stack.add('Vite');
      if ('tailwindcss' in deps) stack.add('Tailwind CSS');
      if ('pinia' in deps) stack.add('Pinia');
      if ('prisma' in deps || '@prisma/client' in deps) stack.add('Prisma');
      if ('electron' in deps) stack.add('Electron');
    } catch {
      // ignore invalid package.json
    }
  }

  if (existsSync(join(dirPath, 'pyproject.toml')) || existsSync(join(dirPath, 'requirements.txt'))) {
    stack.add('Python');
  }
  if (existsSync(join(dirPath, 'Cargo.toml'))) stack.add('Rust');
  if (existsSync(join(dirPath, 'go.mod'))) stack.add('Go');
  if (existsSync(join(dirPath, 'Package.swift'))) stack.add('Swift');
  if (existsSync(join(dirPath, 'pom.xml')) || existsSync(join(dirPath, 'build.gradle'))) {
    stack.add('Java');
  }
  if (existsSync(join(dirPath, 'Gemfile'))) stack.add('Ruby');
  if (existsSync(join(dirPath, 'composer.json'))) stack.add('PHP');
  if (existsSync(join(dirPath, 'pubspec.yaml'))) stack.add('Flutter/Dart');
  if (existsSync(join(dirPath, 'Dockerfile')) || existsSync(join(dirPath, 'docker-compose.yml'))) {
    stack.add('Docker');
  }
  if (existsSync(join(dirPath, 'CMakeLists.txt'))) stack.add('C/C++');

  if (stack.size === 0 && existsSync(join(dirPath, '.git'))) {
    stack.add('Git Project');
  }

  return { stack: Array.from(stack).slice(0, 8), descriptionFromPkg };
}

function readReadmeSummary(dirPath: string): string | null {
  const candidates = ['README.md', 'readme.md', 'README.MD', 'README.txt'];
  for (const name of candidates) {
    const filePath = join(dirPath, name);
    if (!existsSync(filePath)) continue;
    try {
      const raw = readFileSync(filePath, 'utf8');
      const cleaned = raw
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/^#+\s*/gm, '')
        .replace(/[*_`>-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length > 0) {
        return cleaned.length > 360 ? `${cleaned.slice(0, 357)}...` : cleaned;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function parseProjectChecklist(dirPath: string): ProjectChecklistStats | null {
  for (const rel of CHECKLIST_CANDIDATES) {
    const filePath = join(dirPath, rel);
    if (!existsSync(filePath)) continue;
    try {
      const content = readFileSync(filePath, 'utf8');
      const matches = content.match(/^\s*[-*+]\s+\[([ xX])\]\s+/gm);
      if (matches && matches.length > 0) {
        const completed = matches.filter((m) => /\[[xX]\]/.test(m)).length;
        return {
          sourceFile: rel,
          total: matches.length,
          completed,
        };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function inspectProjectDirectory(dirPath: string): Promise<ScannedProjectData> {
  const absPath = resolve(dirPath);
  const name = basename(absPath);
  const git = await inspectGitRepo(absPath);
  const { stack, descriptionFromPkg } = detectTechStack(absPath);
  const readmeSummary = readReadmeSummary(absPath);
  const checklistStats = parseProjectChecklist(absPath);

  let mtimeIso = new Date().toISOString();
  try {
    mtimeIso = statSync(absPath).mtime.toISOString();
  } catch {
    // ignore
  }

  const description =
    descriptionFromPkg ??
    (readmeSummary ? readmeSummary.slice(0, 180) : `Local software project at ${absPath}`);

  return {
    name,
    path: absPath,
    description,
    techStack: stack,
    isGitRepo: git.isGitRepo,
    gitBranch: git.gitBranch,
    gitRemote: git.gitRemote,
    recentCommits: git.recentCommits,
    fileChanges: git.fileChanges,
    readmeSummary,
    checklistStats,
    lastActivityAt: git.latestCommitDate ?? mtimeIso,
  };
}

export async function scanProjectRoots(roots: string[], maxDepth = 2): Promise<ScannedProjectData[]> {
  const discoveredPaths = new Set<string>();

  function walk(currentDir: string, depth: number): void {
    const absDir = resolve(currentDir);
    if (!existsSync(absDir)) return;

    let stats;
    try {
      stats = statSync(absDir);
    } catch {
      return;
    }
    if (!stats.isDirectory()) return;

    // If a root itself is a project, include it and do not descend inside its subpackages
    if (depth === 0 && isProjectDirectory(absDir)) {
      discoveredPaths.add(absDir);
      return;
    }

    if (depth > 0 && isProjectDirectory(absDir)) {
      discoveredPaths.add(absDir);
      return;
    }

    if (depth >= maxDepth) return;

    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      walk(join(absDir, entry.name), depth + 1);
    }
  }

  for (const root of roots) {
    if (!root || !root.trim()) continue;
    walk(root.trim(), 0);
  }

  const results: ScannedProjectData[] = [];
  for (const projectPath of Array.from(discoveredPaths).slice(0, 40)) {
    try {
      results.push(await inspectProjectDirectory(projectPath));
    } catch {
      // skip unreadable directory
    }
  }

  return results;
}
