import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSubagentRole } from '../transcriptParser.js';

test('strips namespace prefix and eng-team- prefix, title-cases', () => {
  assert.equal(formatSubagentRole('eng-team-backend-engineer'), 'Backend Engineer');
  assert.equal(formatSubagentRole('eng-team-frontend-engineer'), 'Frontend Engineer');
  assert.equal(formatSubagentRole('pr-review-toolkit:code-reviewer'), 'Code Reviewer');
  assert.equal(formatSubagentRole('superpowers:code-reviewer'), 'Code Reviewer');
});

test('handles plain type with no namespace and no eng-team prefix', () => {
  assert.equal(formatSubagentRole('general-purpose'), 'General Purpose');
});

test('handles single-word type', () => {
  assert.equal(formatSubagentRole('eng-team-architect'), 'Architect');
});
