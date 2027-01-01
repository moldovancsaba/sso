// Removes a trailing AI attribution footer from the text of issues, pull requests, comments and reviews.
//
// Run by .github/workflows/strip-ai-footers.yml. An item event cleans that one text; otherwise every
// text is swept. --dry-run reports without writing. Each edit is read back; a failed edit exits 1.
// Needs GITHUB_REPOSITORY and GH_TOKEN (issues: write, pull-requests: write).

import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const TOOL = '(?:claude|chatgpt|copilot|codex|cursor)';
const FOOTER = [
  new RegExp(`^[\\W_]*generated (?:with|by) \\[?${TOOL}`, 'i'),
  new RegExp(`^co-authored-by:.*(?:${TOOL}|@anthropic\\.com|@openai\\.com)`, 'i'),
  /^claude-session:/i,
  /^<?https:\/\/claude\.ai\/code\/session\S*$/i,
];
const isFooter = (line) => FOOTER.some((pattern) => pattern.test(line.trim()));

/** `text` without its trailing footer; the same text when it has none. */
export function stripAiFooter(text) {
  if (!text) return text;
  const lines = text.split('\n');
  let end = lines.length;
  let found = false;
  const skipBlank = () => { while (end > 0 && lines[end - 1].trim() === '') end -= 1; };
  skipBlank();
  for (;;) {
    let next = end;
    while (next > 0 && (lines[next - 1].trim() === '' || (found && /^\s*-{3,}\s*$/.test(lines[next - 1])))) next -= 1;
    if (next === 0 || !isFooter(lines[next - 1])) break;
    end = next - 1;
    found = true;
    skipBlank();
  }
  if (!found) return text;
  if (end > 0 && /^\s*-{3,}\s*$/.test(lines[end - 1])) { end -= 1; skipBlank(); }
  return lines.slice(0, end).join('\n').trimEnd();
}

/** The path of the one text an event created or edited; null for a sweep. */
export function targetFromEvent(name, payload) {
  switch (name) {
    case 'issues': return `/issues/${payload.issue.number}`;
    case 'pull_request': return `/issues/${payload.pull_request.number}`;
    case 'issue_comment': return `/issues/comments/${payload.comment.id}`;
    case 'pull_request_review_comment': return `/pulls/comments/${payload.comment.id}`;
    case 'pull_request_review': return `/pulls/${payload.pull_request.number}/reviews/${payload.review.id}`;
    default: return null;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const base = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}`;
  const request = async (path, init = {}) => {
    const response = await fetch(base + path, { ...init, headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' } });
    const body = await response.json();
    if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${response.status} ${body.message ?? ''}`);
    return body;
  };
  let scanned = 0;
  const changed = [];
  const failures = [];
  const clean = async (path, listed) => {
    scanned += 1;
    if (stripAiFooter(listed ?? '') === (listed ?? '')) return;
    try {
      // A sweep lists everything first; the text may have been edited since.
      const text = (await request(path)).body ?? '';
      const cleaned = stripAiFooter(text);
      if (cleaned === text) return;
      if (cleaned === '') { failures.push(`${path}: nothing would be left; not changed`); return; }
      if (dryRun) { changed.push(path); return; }
      await request(path, { method: path.includes('/reviews/') ? 'PUT' : 'PATCH', body: JSON.stringify({ body: cleaned }) });
      if (((await request(path)).body ?? '') === cleaned) changed.push(path);
      else failures.push(`${path}: reads back differently`);
    } catch (error) { failures.push(error.message); }
    await sleep(1000);
  };

  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  const target = targetFromEvent(process.env.GITHUB_EVENT_NAME, event);
  if (target) await clean(target, (await request(target)).body);
  else {
    const lists = [
      ['/issues?state=all&', (item) => `/issues/${item.number}`],
      ['/issues/comments?', (item) => `/issues/comments/${item.id}`],
      ['/pulls/comments?', (item) => `/pulls/comments/${item.id}`],
    ];
    const all = async (list) => {
      const items = [];
      for (let page = 1; ; page += 1) {
        const batch = await request(`${list}sort=created&direction=asc&per_page=100&page=${page}`);
        items.push(...batch);
        if (batch.length < 100) return items;
      }
    };
    // Reviews are listed one pull request at a time, so the nightly sweep reads only recently updated ones.
    const since = process.env.GITHUB_EVENT_NAME === 'schedule' ? Date.now() - 7 * 86_400_000 : 0;
    const pulls = [];
    for (const [list, path] of lists) {
      for (const item of await all(list)) {
        await clean(path(item), item.body);
        if (item.pull_request && Date.parse(item.updated_at) >= since) pulls.push(item.number);
      }
    }
    for (const number of pulls) {
      for (const review of await all(`/pulls/${number}/reviews?`)) await clean(`/pulls/${number}/reviews/${review.id}`, review.body);
    }
  }

  const report = [`${dryRun ? 'Would change' : 'Changed'} ${changed.length} of ${scanned} texts; ${failures.length} failed.`, ...failures.map((item) => `- FAILED ${item}`), ...changed.map((item) => `- ${item}`)].join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  if (failures.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
