import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { apiFetch, isBanListRuleText } from '../api';
import type { ClassDetail, LabConstraint, LabTestCase, MeResponse } from '../types';
import { formatUtcFromDate, localDatetimeInputToUtc, utcToLocalDatetimeInput } from '../utils';
import { CheckIcon, PlusIcon, SparklesIcon, TerminalIcon, UploadIcon } from './Icons';
import { MarkdownView } from './MarkdownView';

interface CreateLabViewProps {
  token: string;
  me: MeResponse;
  onCreated: (labId: number) => Promise<void>;
  onCancel: () => void;
  onStatus: (message: string, tone: 'info' | 'success' | 'error') => void;
}

interface TestCaseDraft {
  stem?: string;
  input: string;
  expectedOutput: string;
  hasInput: boolean;
  hasOutput: boolean;
}

interface ConstraintDraft {
  code: string;
  text: string;
  deductionText: string;
}

const CONSTRAINT_PRESETS = [
  { text: 'Do not use `std::sort`', deduction: '3' },
  { text: 'Do not use `std::vector`', deduction: '3' },
  { text: 'Implement using recursion (no iterative loops)', deduction: '4' },
  { text: 'Maintain O(1) worst-case operation complexity', deduction: '4' },
];

function parseConstraintsPayload(raw: unknown): ConstraintDraft[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === 'object' &&
        Array.isArray((raw as { constraints?: unknown }).constraints)
      ? (raw as { constraints: unknown[] }).constraints
      : null;
  if (!list) {
    throw new Error('Expected a JSON array or {"constraints": [...]} object.');
  }
  return list.map((c, idx) => {
    const obj = (c ?? {}) as Record<string, unknown>;
    const ded = obj.deduction;
    return {
      code:
        typeof obj.code === 'string'
          ? obj.code
          : typeof obj.id === 'string'
            ? obj.id
            : `C${idx + 1}`,
      text: typeof obj.text === 'string' ? obj.text : '',
      deductionText: typeof ded === 'number' && Number.isFinite(ded) ? String(ded) : '2',
    };
  });
}

function toApiConstraints(drafts: ConstraintDraft[]): LabConstraint[] {
  return drafts.map((d, idx) => {
    const trimmed = d.deductionText.trim();
    const num = Number(trimmed);
    if (!trimmed || !Number.isInteger(num) || num < 0 || num > 10) {
      throw new Error(
        `Constraint ${d.code || `#${idx + 1}`} deduction must be an integer between 0 and 10.`,
      );
    }
    return {
      code: d.code,
      text: d.text,
      deduction: num,
    };
  });
}

function toApiTests(drafts: TestCaseDraft[]): LabTestCase[] {
  return drafts.map((t) => ({ input: t.input, expectedOutput: t.expectedOutput }));
}

export function CreateLabView({ token, me, onCreated, onCancel, onStatus }: CreateLabViewProps) {
  const classOptions: ClassDetail[] =
    me.classDetails && me.classDetails.length > 0
      ? me.classDetails
      : me.classes.map((id) => ({ id, code: `Class ${id}`, title: '' }));

  const [classId, setClassId] = useState<number>(classOptions[0]?.id ?? 1);
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [statementTab, setStatementTab] = useState<'write' | 'preview' | 'split'>('write');
  const [deadlineAt, setDeadlineAt] = useState('2099-12-31 23:59:59');
  const [cpuLimitText, setCpuLimitText] = useState('2');
  const [memoryLimitText, setMemoryLimitText] = useState('256');

  const [testsMode, setTestsMode] = useState<'visual' | 'json'>('visual');
  const [tests, setTests] = useState<TestCaseDraft[]>([
    { input: '', expectedOutput: '', hasInput: false, hasOutput: false },
  ]);
  const [testsJson, setTestsJson] = useState('[{"input":"","expectedOutput":""}]');

  const [constraintsMode, setConstraintsMode] = useState<'visual' | 'json'>('visual');
  const [constraints, setConstraints] = useState<ConstraintDraft[]>([
    { code: 'C1', text: 'Do not use `std::sort`', deductionText: '3' },
  ]);
  const [constraintsJson, setConstraintsJson] = useState(
    JSON.stringify([{ code: 'C1', text: 'Do not use `std::sort`', deduction: 3 }], null, 2),
  );

  const [submitting, setSubmitting] = useState(false);

  const hardCount = constraints.filter((c) => isBanListRuleText(c.text)).length;
  const aiCount = constraints.length - hardCount;
  const totalDeduction = constraints.reduce((sum, c) => {
    const n = Number(c.deductionText);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
  const localPickerValue = utcToLocalDatetimeInput(deadlineAt);

  function switchTestsMode(nextMode: 'visual' | 'json') {
    if (nextMode === testsMode) return;
    if (nextMode === 'json') {
      setTestsJson(JSON.stringify(toApiTests(tests), null, 2));
      setTestsMode('json');
      return;
    }
    try {
      const parsed = JSON.parse(testsJson) as unknown;
      if (!Array.isArray(parsed)) throw new Error('Hidden tests JSON must be an array.');
      setTests(
        parsed.map((t) => {
          const tc = t as Partial<LabTestCase> | null;
          return {
            input: typeof tc?.input === 'string' ? tc.input : '',
            expectedOutput: typeof tc?.expectedOutput === 'string' ? tc.expectedOutput : '',
            hasInput: typeof tc?.input === 'string',
            hasOutput: typeof tc?.expectedOutput === 'string',
          };
        }),
      );
      setTestsMode('visual');
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Invalid tests JSON.', 'error');
    }
  }

  function switchConstraintsMode(nextMode: 'visual' | 'json') {
    if (nextMode === constraintsMode) return;
    if (nextMode === 'json') {
      const serializable = constraints.map((d) => ({
        code: d.code,
        text: d.text,
        deduction: d.deductionText.trim() !== '' ? Number(d.deductionText) : 0,
      }));
      setConstraintsJson(JSON.stringify(serializable, null, 2));
      setConstraintsMode('json');
      return;
    }
    try {
      setConstraints(parseConstraintsPayload(JSON.parse(constraintsJson)));
      setConstraintsMode('visual');
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Invalid constraints JSON.', 'error');
    }
  }

  async function handleStatementUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setStatement(text);
    if (!title.trim()) {
      const heading = text
        .split('\n')
        .find((l) => l.trim().startsWith('#'))
        ?.replace(/^#+\s*/, '')
        .trim();
      if (heading) setTitle(heading);
    }
    onStatus(`Loaded statement from ${file.name}`, 'info');
    e.target.value = '';
  }

  async function handleTestFilesUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const mergedByStem = new Map<string, TestCaseDraft>();
    const manualCases: TestCaseDraft[] = [];

    for (const existing of tests) {
      if (existing.stem) {
        mergedByStem.set(existing.stem, { ...existing });
      } else if (existing.input !== '' || existing.expectedOutput !== '') {
        manualCases.push(existing);
      }
    }

    let uploadedMatchedCount = 0;
    let ignoredCount = 0;

    for (const file of files) {
      const match = /^(.*)\.(in|out|ans)$/i.exec(file.name);
      if (!match) {
        ignoredCount += 1;
        continue;
      }
      uploadedMatchedCount += 1;
      const stem = match[1];
      const ext = match[2].toLowerCase();
      const entry = mergedByStem.get(stem) ?? {
        stem,
        input: '',
        expectedOutput: '',
        hasInput: false,
        hasOutput: false,
      };
      const content = await file.text();
      if (ext === 'in') {
        entry.input = content;
        entry.hasInput = true;
      } else {
        entry.expectedOutput = content;
        entry.hasOutput = true;
      }
      mergedByStem.set(stem, entry);
    }

    if (uploadedMatchedCount === 0) {
      onStatus('Select .in and .out file pairs (e.g. 01.in + 01.out).', 'error');
      e.target.value = '';
      return;
    }

    const sortedStems = Array.from(mergedByStem.keys()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    const loaded: TestCaseDraft[] = [
      ...manualCases,
      ...sortedStems.map((stem) => mergedByStem.get(stem)!),
    ];

    setTests(loaded);
    setTestsJson(JSON.stringify(toApiTests(loaded), null, 2));
    const missingPairs = sortedStems
      .map((stem) => mergedByStem.get(stem)!)
      .filter((t) => !t.hasInput || !t.hasOutput).length;
    onStatus(
      `Loaded ${loaded.length} test case(s)` +
        (missingPairs > 0 ? ` (${missingPairs} still missing a matching .in or .out file)` : '') +
        (ignoredCount > 0 ? `, ignored ${ignoredCount} non-.in/.out file(s)` : ''),
      missingPairs > 0 ? 'info' : 'success',
    );
    e.target.value = '';
  }

  async function handleConstraintsUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const normalized = parseConstraintsPayload(JSON.parse(await file.text()));
      setConstraints(normalized);
      setConstraintsJson(JSON.stringify(toApiConstraints(normalized), null, 2));
      onStatus(`Loaded ${normalized.length} constraint(s) from ${file.name}`, 'success');
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to parse constraints JSON.', 'error');
    }
    e.target.value = '';
  }

  function nextConstraintCode(list: ConstraintDraft[]): string {
    let maxNum = 0;
    for (const c of list) {
      const m = /^C(\d+)$/i.exec(c.code.trim());
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return `C${maxNum + 1}`;
  }

  function addPresetConstraint(text: string, deductionText: string) {
    setConstraints((prev) => [...prev, { code: nextConstraintCode(prev), text, deductionText }]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    const cpuLimitSec = Number(cpuLimitText.trim());
    const memoryLimitMb = Number(memoryLimitText.trim());
    if (
      !cpuLimitText.trim() ||
      !Number.isInteger(cpuLimitSec) ||
      cpuLimitSec < 1 ||
      cpuLimitSec > 5
    ) {
      onStatus('CPU limit must be an integer between 1 and 5 seconds.', 'error');
      return;
    }
    if (
      !memoryLimitText.trim() ||
      !Number.isInteger(memoryLimitMb) ||
      memoryLimitMb < 64 ||
      memoryLimitMb > 512
    ) {
      onStatus('Memory limit must be an integer between 64 and 512 MB.', 'error');
      return;
    }

    let payloadTests: LabTestCase[];
    let payloadConstraints: LabConstraint[];

    if (testsMode === 'json') {
      try {
        const parsed = JSON.parse(testsJson) as unknown;
        if (!Array.isArray(parsed)) throw new Error('Hidden tests JSON must be an array.');
        payloadTests = parsed as LabTestCase[];
      } catch (err) {
        onStatus(err instanceof Error ? err.message : 'Invalid hidden tests JSON.', 'error');
        return;
      }
    } else {
      payloadTests = toApiTests(tests);
    }

    try {
      const drafts =
        constraintsMode === 'json'
          ? parseConstraintsPayload(JSON.parse(constraintsJson))
          : constraints;
      payloadConstraints = toApiConstraints(drafts);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Invalid constraints JSON.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiFetch<{ id: number }>(
        token,
        'POST',
        `/api/classes/${classId}/labs`,
        {
          title,
          statement,
          deadlineAt,
          cpuLimitSec,
          memoryLimitMb,
          tests: payloadTests,
          constraints: payloadConstraints,
        },
      );
      await onCreated(created.id);
    } catch (err) {
      onStatus(err instanceof Error ? err.message : 'Failed to create lab.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="createLabSection" className="card">
      <div className="card-header">
        <div>
          <h1 className="page-title">Create New C++ Lab</h1>
          <p className="muted">
            Configure hidden test cases, resource limits, and public constraints. Rules starting
            with &ldquo;Do not use/call `...`&rdquo; run deterministically in the AST checker;
            semantic rules run on Gemini Helium with TA sign-off.
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Back to lab
        </button>
      </div>

      {/* Live Builder Summary Strip */}
      <div className="summary-grid summary-grid-4">
        <div className="summary-tile">
          <span className="summary-label">Hidden Tests</span>
          <strong className="summary-value">{tests.length}</strong>
          <span className="summary-sub">stdin / expected stdout</span>
        </div>
        <div className="summary-tile">
          <span className="summary-label">AST Hard Rules</span>
          <strong className="summary-value">{hardCount}</strong>
          <span className="summary-sub">Zero LLM cost</span>
        </div>
        <div className="summary-tile">
          <span className="summary-label">AI Semantic Rules</span>
          <strong className="summary-value">{aiCount}</strong>
          <span className="summary-sub">Guarded G1–G5 check</span>
        </div>
        <div className={`summary-tile ${totalDeduction > 10 ? 'tile-warn' : ''}`}>
          <span className="summary-label">Deduction Sum</span>
          <strong className="summary-value">-{totalDeduction} pts</strong>
          <span className="summary-sub">
            {totalDeduction > 10 ? 'Capped at 0/10 floor' : 'Out of 10 base points'}
          </span>
        </div>
      </div>

      <form className="builder-list" onSubmit={(e) => void handleSubmit(e)}>
        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor="classId">Class</label>
            <select
              id="classId"
              className="select"
              value={classId}
              onChange={(e) => setClassId(Number(e.target.value))}
            >
              {classOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.title ? `— ${c.title}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="newTitle">Lab Title</label>
            <input
              id="newTitle"
              className="input"
              type="text"
              required
              maxLength={200}
              placeholder="e.g. Lab 4 — Divide & Conquer Sorting"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
        </div>

        {/* Problem Statement with Write / Preview / Split */}
        <div className="form-field">
          <div className="builder-header">
            <label htmlFor="newStatement">Problem Statement (Markdown supported)</label>
            <div className="toolbar-row">
              <div className="segmented" role="group" aria-label="Statement editor view">
                {(['write', 'split', 'preview'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={statementTab === mode ? 'is-active' : ''}
                    onClick={() => setStatementTab(mode)}
                  >
                    {mode === 'write' ? 'Write' : mode === 'split' ? 'Split' : 'Preview'}
                  </button>
                ))}
              </div>
              <label className="btn btn-sm file-btn">
                <UploadIcon />
                <span>Upload .md / .txt</span>
                <input
                  type="file"
                  accept=".md,.txt,text/markdown,text/plain"
                  onChange={(e) => void handleStatementUpload(e)}
                />
              </label>
            </div>
          </div>

          <div className={statementTab === 'split' ? 'form-grid-2' : ''}>
            {statementTab !== 'preview' && (
              <textarea
                id="newStatement"
                className="textarea textarea-mono"
                rows={8}
                required
                placeholder="## Problem&#10;Describe input format, output format, sample I/O, and algorithmic requirements..."
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
              />
            )}
            {statementTab !== 'write' && (
              <div className="statement-box statement-preview-pane">
                <MarkdownView
                  source={statement || '_Start writing Markdown on the left to see live preview._'}
                />
              </div>
            )}
          </div>
        </div>

        {/* Deadline & Resource Limits */}
        <div className="form-grid-3">
          <div className="form-field">
            <label htmlFor="newDeadline">Deadline (UTC YYYY-MM-DD HH:mm:ss)</label>
            <input
              id="newDeadline"
              className="input mono-nums"
              type="text"
              required
              value={deadlineAt}
              onChange={(e) => setDeadlineAt(e.target.value)}
            />
            <div className="field-inline">
              <label htmlFor="localDeadlinePicker" className="muted">
                Local picker:
              </label>
              <input
                id="localDeadlinePicker"
                type="datetime-local"
                className="input"
                value={localPickerValue}
                onChange={(e) => {
                  const utc = localDatetimeInputToUtc(e.target.value);
                  if (utc) setDeadlineAt(utc);
                }}
              />
            </div>
            <div className="toolbar-row">
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt(formatUtcFromDate(new Date(Date.now() + 2 * 60e3)))}
              >
                +2 min
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt(formatUtcFromDate(new Date(Date.now() + 5 * 60e3)))}
              >
                +5 min
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt(formatUtcFromDate(new Date(Date.now() + 3600e3)))}
              >
                +1 hour
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt(formatUtcFromDate(new Date(Date.now() + 7 * 86400e3)))}
              >
                +7 days
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt('2099-12-31 23:59:59')}
              >
                Open (2099)
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setDeadlineAt(formatUtcFromDate(new Date(Date.now() - 60e3)))}
              >
                Past (-1m)
              </button>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="newCpuLimit">CPU limit (1–5 sec)</label>
            <input
              id="newCpuLimit"
              className="input mono-nums"
              type="number"
              min="1"
              max="5"
              required
              value={cpuLimitText}
              onChange={(e) => setCpuLimitText(e.target.value)}
            />
            <span className="muted">Per test case inside Docker sandbox (FAQ-05).</span>
          </div>

          <div className="form-field">
            <label htmlFor="newMemoryLimit">Memory limit (64–512 MB)</label>
            <input
              id="newMemoryLimit"
              className="input mono-nums"
              type="number"
              min="64"
              max="512"
              required
              value={memoryLimitText}
              onChange={(e) => setMemoryLimitText(e.target.value)}
            />
            <span className="muted">Hard cgroup cap without swap.</span>
          </div>
        </div>

        {/* Hidden Tests Builder */}
        <div className="builder-list">
          <div className="builder-header">
            <span className="field-label">Hidden Tests (stdin / expected stdout)</span>
            <div className="toolbar-row">
              <label className="btn btn-sm file-btn">
                <UploadIcon />
                <span>Upload .in / .out files</span>
                <input
                  type="file"
                  multiple
                  accept=".in,.out,.ans,.txt"
                  onChange={(e) => void handleTestFilesUpload(e)}
                />
              </label>
              <div className="segmented" role="group" aria-label="Hidden tests editor mode">
                <button
                  type="button"
                  className={testsMode === 'visual' ? 'is-active' : ''}
                  onClick={() => switchTestsMode('visual')}
                >
                  Visual
                </button>
                <button
                  type="button"
                  className={testsMode === 'json' ? 'is-active' : ''}
                  onClick={() => switchTestsMode('json')}
                >
                  JSON
                </button>
              </div>
            </div>
          </div>

          {testsMode === 'visual' ? (
            <div className="builder-list">
              {tests.map((tc, idx) => (
                <div key={idx} className="builder-card">
                  <div className="builder-card-top">
                    <div className="toolbar-row">
                      <strong>
                        Test #{idx + 1}
                        {tc.stem ? ` (${tc.stem})` : ''}
                      </strong>
                      {tc.stem && (
                        <span
                          className={
                            tc.hasInput && tc.hasOutput
                              ? 'pill pill-success inline-icon-text'
                              : 'pill pill-warn'
                          }
                        >
                          {tc.hasInput && tc.hasOutput ? (
                            <>
                              <CheckIcon />
                              <span>Paired .in + .out</span>
                            </>
                          ) : !tc.hasInput ? (
                            'Missing .in'
                          ) : (
                            'Missing .out'
                          )}
                        </span>
                      )}
                    </div>
                    {tests.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setTests((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="form-grid-2">
                    <div className="form-field">
                      <label htmlFor={`test-in-${idx}`}>Input (stdin)</label>
                      <textarea
                        id={`test-in-${idx}`}
                        className="textarea textarea-mono"
                        rows={3}
                        placeholder="e.g. 5&#10;3 1 4 1 5"
                        value={tc.input}
                        onChange={(e) =>
                          setTests((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, input: e.target.value, hasInput: true } : row,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor={`test-out-${idx}`}>Expected output (stdout)</label>
                      <textarea
                        id={`test-out-${idx}`}
                        className="textarea textarea-mono"
                        rows={3}
                        placeholder="e.g. 1 1 3 4 5"
                        value={tc.expectedOutput}
                        onChange={(e) =>
                          setTests((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, expectedOutput: e.target.value, hasOutput: true }
                                : row,
                            ),
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setTests((prev) => [
                      ...prev,
                      { input: '', expectedOutput: '', hasInput: false, hasOutput: false },
                    ])
                  }
                >
                  <PlusIcon />
                  <span>Add test</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="form-field">
              <label htmlFor="newTests" className="sr-only">
                Hidden tests JSON
              </label>
              <textarea
                id="newTests"
                className="textarea textarea-mono"
                rows={7}
                value={testsJson}
                onChange={(e) => setTestsJson(e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Public Constraints Builder */}
        <div className="builder-list">
          <div className="builder-header">
            <span className="field-label">Public Constraints &amp; Deductions</span>
            <div className="toolbar-row">
              <label className="btn btn-sm file-btn">
                <UploadIcon />
                <span>Upload constraints.json</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => void handleConstraintsUpload(e)}
                />
              </label>
              <div className="segmented" role="group" aria-label="Constraints editor mode">
                <button
                  type="button"
                  className={constraintsMode === 'visual' ? 'is-active' : ''}
                  onClick={() => switchConstraintsMode('visual')}
                >
                  Visual
                </button>
                <button
                  type="button"
                  className={constraintsMode === 'json' ? 'is-active' : ''}
                  onClick={() => switchConstraintsMode('json')}
                >
                  JSON
                </button>
              </div>
            </div>
          </div>

          {constraintsMode === 'visual' && (
            <div className="preset-bar">
              <span className="muted">Quick add:</span>
              {CONSTRAINT_PRESETS.map((preset) => (
                <button
                  key={preset.text}
                  type="button"
                  className="chip-btn"
                  onClick={() => addPresetConstraint(preset.text, preset.deduction)}
                >
                  + {preset.text} (-{preset.deduction})
                </button>
              ))}
            </div>
          )}

          {constraintsMode === 'visual' ? (
            <div className="builder-list">
              {constraints.map((c, idx) => {
                const isHard = isBanListRuleText(c.text);
                return (
                  <div key={idx} className="builder-card">
                    <div className="builder-card-top">
                      <span
                        className={`pill inline-icon-text ${isHard ? 'pill-accent' : 'pill-warn'}`}
                      >
                        {isHard ? <TerminalIcon /> : <SparklesIcon />}
                        <span>
                          {isHard ? 'Hard rule (deterministic AST)' : 'AI semantic check (Gemini)'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setConstraints((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        Remove
                      </button>
                    </div>

                    <div className="constraint-row">
                      <div className="form-field">
                        <label htmlFor={`c-code-${idx}`}>Code</label>
                        <input
                          id={`c-code-${idx}`}
                          className="input mono-nums"
                          type="text"
                          value={c.code}
                          onChange={(e) =>
                            setConstraints((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, code: e.target.value } : row,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`c-text-${idx}`}>Constraint rule</label>
                        <input
                          id={`c-text-${idx}`}
                          className="input"
                          type="text"
                          placeholder="e.g. Do not use `std::sort` or Implement bottom-up..."
                          value={c.text}
                          onChange={(e) =>
                            setConstraints((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, text: e.target.value } : row,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`c-ded-${idx}`}>Deduction</label>
                        <input
                          id={`c-ded-${idx}`}
                          className="input mono-nums"
                          type="number"
                          min="0"
                          max="10"
                          value={c.deductionText}
                          onChange={(e) =>
                            setConstraints((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, deductionText: e.target.value } : row,
                              ),
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
              <div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setConstraints((prev) => [
                      ...prev,
                      { code: nextConstraintCode(prev), text: '', deductionText: '2' },
                    ])
                  }
                >
                  <PlusIcon />
                  <span>Add constraint</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="form-field">
              <label htmlFor="newConstraints" className="sr-only">
                Public constraints JSON
              </label>
              <textarea
                id="newConstraints"
                className="textarea textarea-mono"
                rows={7}
                value={constraintsJson}
                onChange={(e) => setConstraintsJson(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="toolbar-row builder-submit-row">
          <button id="createLab" type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create lab'}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
