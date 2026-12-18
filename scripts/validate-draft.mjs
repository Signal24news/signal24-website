#!/usr/bin/env node
/**
 * CLI runner for Signal 24 pre-publish validation gates.
 * Usage:
 *   node scripts/validate-draft.mjs <path-to-markdown> [--approver="Saad Ali"] [--expected-author="Writer Name"] [--automated]
 *
 * Exits 0 if all gates pass; exits 1 with a clear list of every failed gate otherwise.
 */

import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { validatePublishGates } from './lib/publish-gates.mjs';

const AUTHORS_DIR = path.join(process.cwd(), 'content', 'authors');

function loadValidAuthors() {
  const names = new Set();
  if (!fs.existsSync(AUTHORS_DIR)) return names;
  for (const f of fs.readdirSync(AUTHORS_DIR).filter((x) => x.endsWith('.json'))) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(AUTHORS_DIR, f), 'utf8'));
      if (data.name) names.add(String(data.name).trim());
    } catch {
      // ignore invalid author file
    }
  }
  return names;
}

const args = process.argv.slice(2);
const filePath = args.find((a) => !a.startsWith('--'));
const approverArg = args.find((a) => a.startsWith('--approver='));
const expectedAuthorArg = args.find((a) => a.startsWith('--expected-author='));
const isAutomatedDraft = args.includes('--automated');
const requireApprover = args.includes('--require-approver') || Boolean(approverArg);

if (!filePath) {
  console.error('Usage: node scripts/validate-draft.mjs <file.md> [--approver="Name"] [--require-approver]');
  process.exit(2);
}

const absPath = path.resolve(filePath);
if (!fs.existsSync(absPath)) {
  console.error(`File not found: ${absPath}`);
  process.exit(2);
}

const raw = fs.readFileSync(absPath, 'utf8');
const { data, content } = matter(raw);
const slug = path.basename(absPath, '.md');

const result = validatePublishGates({
  slug,
  frontmatter: data,
  body: content,
  options: {
    validAuthors: loadValidAuthors(),
    expectedAuthor: expectedAuthorArg ? expectedAuthorArg.slice('--expected-author='.length) : '',
    isAutomatedDraft,
    requireApprover,
    approvedBy: approverArg ? approverArg.slice('--approver='.length) : '',
  },
});

if (result.passed) {
  console.log(`✓ PASS [${slug}] — All pre-publish validation gates passed.`);
  console.log(`  Headline: ${result.summary.titleLength} chars | Slug: ${result.summary.slugWords} words | Internal links: ${result.summary.internalLinkCount} | Sources: ${result.summary.primarySourceCount} | Author: ${result.summary.author}`);
  process.exit(0);
} else {
  console.error(`✕ BLOCKED FROM PUBLISHING [${slug}] — ${result.failures.length} validation gate(s) failed:`);
  for (const f of result.failures) {
    console.error(`  • [${f.gate}] ${f.label}: ${f.reason}`);
  }
  console.error('\nAction required: Draft returned to draft/review. Fix all failed gates before publishing.');
  process.exit(1);
}
