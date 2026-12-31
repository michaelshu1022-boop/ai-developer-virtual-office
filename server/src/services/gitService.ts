import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitCommit, GitFileChange } from '../../../shared/types.js';

const execFileAsync = promisify(execFile);

export interface GitInspectionResult {
  isGitRepo: boolean;
  gitBranch: string | null;
  gitRemote: string | null;
  recentCommits: GitCommit[];
  fileChanges: GitFileChange[];
  latestCommitDate: string | null;
}

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 4000,
      maxBuffer: 512 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout;
  } catch {
    return null;
  }
}

function mapPorcelainCode(code: string): string {
  switch (code) {
    case 'M':
      return 'modified';
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case '?':
      return 'untracked';
    case 'U':
      return 'conflict';
    default:
      return code || 'modified';
  }
}

export async function inspectGitRepo(dirPath: string): Promise<GitInspectionResult> {
  const inside = await runGit(dirPath, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.trim() !== 'true') {
    return {
      isGitRepo: false,
      gitBranch: null,
      gitRemote: null,
      recentCommits: [],
      fileChanges: [],
      latestCommitDate: null,
    };
  }

  const [branchRaw, remoteRaw, logRaw, statusRaw] = await Promise.all([
    runGit(dirPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(dirPath, ['remote', 'get-url', 'origin']),
    runGit(dirPath, [
      'log',
      '-n',
      '10',
      '--date=iso-strict',
      '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad',
    ]),
    runGit(dirPath, ['status', '--porcelain=v1', '-uall']),
  ]);

  let gitBranch = branchRaw?.trim() || null;
  if (!gitBranch) {
    const symRef = await runGit(dirPath, ['symbolic-ref', '--short', 'HEAD']);
    gitBranch = symRef?.trim() || 'HEAD';
  }

  const gitRemote = remoteRaw?.trim() || null;

  const recentCommits: GitCommit[] = [];
  if (logRaw && logRaw.trim().length > 0) {
    for (const line of logRaw.split('\n')) {
      const parts = line.split('\x1f');
      if (parts.length >= 5) {
        recentCommits.push({
          hash: parts[0],
          shortHash: parts[1],
          message: parts[2],
          author: parts[3],
          date: parts[4],
        });
      }
    }
  }

  const fileChanges: GitFileChange[] = [];
  if (statusRaw && statusRaw.length > 0) {
    const lines = statusRaw.split('\n').filter((l) => l.length >= 4);
    for (const line of lines.slice(0, 60)) {
      const x = line[0];
      const y = line[1];
      const filePath = line.slice(3).trim();
      const staged = x !== ' ' && x !== '?';
      const primaryCode = x === '?' ? '?' : y !== ' ' ? y : x;
      fileChanges.push({
        path: filePath,
        status: mapPorcelainCode(primaryCode),
        staged,
      });
    }
  }

  return {
    isGitRepo: true,
    gitBranch,
    gitRemote,
    recentCommits,
    fileChanges,
    latestCommitDate: recentCommits[0]?.date ?? null,
  };
}
